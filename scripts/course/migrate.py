#!/usr/bin/env python3
"""Apply one SQL migration file to one course database.

Usage
    migrate.py <migration.sql> [--course <slug> | --all] [--dry-run]
                             [--registry <path>]

Rules
- A course whose registry entry has "runner_enabled": false is refused with a
  plain message that names the course. Nothing is connected.
- A dry run applies the file inside a transaction and rolls it back. No ledger
  row is written.
- A real run applies the file in one transaction, inserts the
  supabase_migrations.schema_migrations row, commits, then reads the row back.
- A version already in the ledger is skipped and reported.
- With --all, a failure on one course stops the run and names that course.
- The password travels to psql in the PGPASSWORD environment variable only. It
  never appears in argv, in printed output, or in a log line.

Python standard library only. psql comes from the postgres:17 image, the same
recipe as the live read-only checks.

Exit codes: 0 success, 1 a migration failed or its file was refused (own
BEGIN/COMMIT), 2 usage or a refused course (no database work done).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PSQL_IMAGE = "postgres:17"
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_REGISTRY = REPO_ROOT / "courses" / "registry.json"

REQUIRED_COURSE_FIELDS = (
    "slug",
    "name",
    "db_host",
    "db_port",
    "db_name",
    "db_user",
    "vault_item",
    "kind",
    "runner_enabled",
)

ENSURE_LEDGER_SQL = """CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
    version text PRIMARY KEY,
    statements text[],
    name text
);"""

LEDGER_EXISTS_SQL = (
    "SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL;"
)


class MigrationError(Exception):
    """A problem the operator can fix. The message is safe to print."""


class UsageError(MigrationError):
    """Bad command line."""


class BwUnavailable(MigrationError):
    """Vaultwarden could not supply a password."""


class PsqlResult:
    """What psql returned."""

    __slots__ = ("returncode", "stdout", "stderr")

    def __init__(self, returncode, stdout, stderr):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr

    def __repr__(self):
        return f"PsqlResult({self.returncode})"


# --------------------------------------------------------------------------
# Registry
# --------------------------------------------------------------------------


def password_env_var(slug):
    """Course slug to env var name: pine-hills -> COURSE_DB_PASSWORD_PINE_HILLS."""
    cleaned = re.sub(r"[^A-Z0-9]+", "_", str(slug).upper()).strip("_")
    return f"COURSE_DB_PASSWORD_{cleaned}"


def load_registry(path=None):
    """Read the course registry. Returns a list of course dicts."""
    registry_path = Path(path) if path else DEFAULT_REGISTRY
    if not registry_path.is_file():
        raise MigrationError(f"Registry file not found: {registry_path}")

    try:
        raw = json.loads(registry_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise MigrationError(
            f"Registry file is not valid JSON: {registry_path}: {exc.msg} at line {exc.lineno}"
        ) from None

    # The committed file is a plain array of courses. A {"courses": [...]}
    # wrapper is accepted too, so a future header cannot break the runner.
    entries = raw.get("courses") if isinstance(raw, dict) else raw
    if not isinstance(entries, list):
        raise MigrationError(
            f"Registry file must hold an array of courses: {registry_path}"
        )

    courses = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            raise MigrationError(f"Registry entry {index} is not an object: {registry_path}")
        missing = [field for field in REQUIRED_COURSE_FIELDS if field not in entry]
        if missing:
            slug = entry.get("slug", f"entry {index}")
            raise MigrationError(
                f"Registry course '{slug}' is missing: {', '.join(missing)}"
            )
        course = dict(entry)
        try:
            course["db_port"] = int(course["db_port"])
        except (TypeError, ValueError):
            raise MigrationError(
                f"Registry course '{course['slug']}' has a non-numeric db_port"
            ) from None
        course["runner_enabled"] = bool(course["runner_enabled"])
        courses.append(course)

    if not courses:
        raise MigrationError(f"Registry file lists no courses: {registry_path}")
    return courses


def find_course(courses, slug):
    """Return the course dict for a slug, or raise naming the known slugs."""
    for course in courses:
        if course["slug"] == slug:
            return course
    known = ", ".join(course["slug"] for course in courses) or "none"
    raise MigrationError(f"No course '{slug}' in the registry. Known slugs: {known}")


# --------------------------------------------------------------------------
# Migration files and connections
# --------------------------------------------------------------------------


def parse_migration_filename(name):
    """20261220000100_noop_runner_test.sql -> ('20261220000100', 'noop_runner_test')."""
    base = Path(str(name)).name
    match = re.fullmatch(r"(\d+)_([A-Za-z0-9_.-]+)\.sql", base)
    if not match:
        raise MigrationError(
            f"Migration filename has no version: {base}. Expected <version>_<name>.sql"
        )
    return match.group(1), match.group(2)


class Conn:
    """One connection target. The password is never in its repr or str."""

    def __init__(self, slug, host, port, dbname, user, password):
        self.slug = slug
        self.host = host
        self.port = port
        self.dbname = dbname
        self.user = user
        self.password = password

    def __repr__(self):
        return (
            f"Conn(slug={self.slug!r}, user={self.user!r}, host={self.host!r}, "
            f"port={self.port!r}, dbname={self.dbname!r}, password=<redacted>)"
        )

    __str__ = __repr__


def make_conn(course, password):
    return Conn(
        slug=course["slug"],
        host=str(course["db_host"]),
        port=int(course["db_port"]),
        dbname=str(course["db_name"]),
        user=str(course["db_user"]),
        password=password,
    )


def resolve_password(course, env=None, run_bw=None):
    """Find the password: environment, then password_file, then Vaultwarden.

    Raises MigrationError with a plain message when none exists. The value is
    returned only to be handed to psql. It is never printed.
    """
    env = os.environ if env is None else env
    slug = course["slug"]
    var = password_env_var(slug)

    value = env.get(var)
    if value:
        return value

    pw_file = course.get("password_file")
    if pw_file:
        candidate = Path(str(pw_file))
        if candidate.is_file():
            text = candidate.read_text(encoding="utf-8").strip()
            if text:
                return text

    bw = run_bw or bw_get
    try:
        value = bw(course["vault_item"])
    except BwUnavailable:
        value = None
    if value and value.strip():
        return value.strip()

    raise MigrationError(
        f"No password for course '{slug}'. Set {var} in the environment, "
        f'or store the password in Vaultwarden as "{course["vault_item"]}" '
        f"so `bw get password` can read it."
    )


def bw_get(item):
    """Read a password from Vaultwarden. Never echoes what it read."""
    exe = shutil.which("bw")
    if not exe:
        raise BwUnavailable("bw is not installed")
    proc = subprocess.run(
        [exe, "get", "password", item],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise BwUnavailable(f'Vaultwarden could not read "{item}"')
    return proc.stdout.strip()


# --------------------------------------------------------------------------
# psql
# --------------------------------------------------------------------------


class DockerPsql:
    """Runs psql from the postgres:17 image, like the live read-only checks."""

    def build(self, conn, sql, tuples_only=False):
        argv = [
            "docker",
            "run",
            "--rm",
            "-i",
            "--network",
            "host",
            "-e",
            "PGPASSWORD",
            PSQL_IMAGE,
            "psql",
            "-h",
            conn.host,
            "-p",
            str(conn.port),
            "-U",
            conn.user,
            "-d",
            conn.dbname,
            "-v",
            "ON_ERROR_STOP=1",
            "-X",
            "-q",
            "-f",
            "-",
        ]
        if tuples_only:
            argv.extend(["-A", "-t"])
        env = dict(os.environ)
        # The password rides in the environment, which docker forwards to the
        # container via -e PGPASSWORD. It is never in argv.
        env["PGPASSWORD"] = conn.password
        return argv, env

    def run(self, conn, sql, tuples_only=False):
        argv, env = self.build(conn, sql, tuples_only)
        proc = subprocess.run(
            argv, input=sql, capture_output=True, text=True, env=env, check=False
        )
        return PsqlResult(proc.returncode, proc.stdout, proc.stderr)


def ledger_has_version(runner, conn, version):
    """True when the ledger table exists and already holds this version.

    The existence check is a separate statement using to_regclass, so it works
    on a database where the CLI has not created the ledger yet. The ledger
    table itself is created inside the transaction the apply script opens, so a
    dry run rolls that creation back and changes nothing.
    """
    exists = runner.run(conn, LEDGER_EXISTS_SQL, tuples_only=True)
    if exists.returncode != 0:
        raise MigrationError(
            f"Could not read the migration ledger on course '{conn.slug}': "
            f"{_one_line(exists.stderr)}"
        )
    if exists.stdout.strip().lower() not in ("t", "true"):
        return False

    sql = (
        "SELECT 1 FROM supabase_migrations.schema_migrations "
        f"WHERE version = '{version}' LIMIT 1;"
    )
    result = runner.run(conn, sql, tuples_only=True)
    if result.returncode != 0:
        raise MigrationError(
            f"Could not read the migration ledger on course '{conn.slug}': "
            f"{_one_line(result.stderr)}"
        )
    return bool(result.stdout.strip())


def _one_line(text, limit=300):
    collapsed = " ".join((text or "").split())
    return collapsed[:limit]


# --------------------------------------------------------------------------
# Applying
# --------------------------------------------------------------------------


def _dollar_tag(body):
    tag = "$wpa_migration$"
    while tag in body:
        tag = tag[:-1] + "_$"
    return tag


_QUOTED_OR_COMMENT = re.compile(
    r"--[^\n]*"                      # line comment
    r"|/\*.*?\*/"                    # block comment
    r"|\$\$.*?\$\$"                  # anonymous dollar-quoted body (function bodies)
    r"|\$([A-Za-z_][A-Za-z0-9_]*)\$.*?\$\1\$"  # tagged dollar-quoted body
    r"|'(?:[^']|'')*'",              # string literal
    re.DOTALL,
)
_TRANSACTION_CONTROL = re.compile(
    r"(?:begin|start\s+transaction|commit|rollback|abort)\b.*|end(?:\s+(?:work|transaction))?",
    re.IGNORECASE | re.DOTALL,
)


def find_transaction_control(body):
    """Return the first top-level BEGIN, COMMIT, ROLLBACK, ABORT, START TRANSACTION
    or END statement in a migration file, or None.

    Comments, string literals and dollar-quoted bodies are blanked first, so a
    plpgsql BEGIN ... END; inside a function body is not a match. A top-level
    COMMIT would end the runner's transaction early: a dry run would then keep
    the change and a later failure would leave it half applied.
    """
    blanked = _QUOTED_OR_COMMENT.sub(" ", body)
    for statement in blanked.split(";"):
        text = " ".join(statement.split())
        if text and _TRANSACTION_CONTROL.fullmatch(text):
            return text.split()[0].upper()
    return None


def build_apply_sql(version, name, body, dry_run):
    """One psql script: the file inside a transaction, then commit or roll back.

    The file's text goes in twice: once as the statements to run, and once as the
    dollar-quoted literal the ledger row stores. The file must not carry its own
    BEGIN or COMMIT, because this script owns the transaction.
    """
    tag = _dollar_tag(body)
    file_literal = f"{tag}{body}{tag}"
    parts = [
        "SET client_min_messages = warning;\n",
        "BEGIN;\n",
        ENSURE_LEDGER_SQL,
        "\n\n",
        body,
        "\n\n",
    ]
    if dry_run:
        parts.append(
            f"SELECT 'dry run: file applied, rolling back migration {version}'::text;\n"
            "ROLLBACK;\n"
        )
    else:
        parts.append(
            "INSERT INTO supabase_migrations.schema_migrations "
            "(version, name, statements)\n"
            f"VALUES ('{version}', '{name}', ARRAY[{file_literal}]);\n"
            "COMMIT;\n"
        )
    return "".join(parts)


def apply_migration(runner, conn, migration_path, dry_run=False, out=print):
    """Apply one file to one course. Returns a dict describing what happened."""
    path = Path(migration_path)
    if not path.is_file():
        raise MigrationError(f"Migration file not found: {path}")

    version, name = parse_migration_filename(path.name)
    body = path.read_text(encoding="utf-8")

    control = find_transaction_control(body)
    if control:
        raise MigrationError(
            f"Refusing {path.name}: it has its own {control} statement. The runner owns the "
            f"transaction (a COMMIT inside the file would keep the change during a dry run). "
            f"Remove the BEGIN and COMMIT lines and run it again."
        )

    if ledger_has_version(runner, conn, version):
        out(f"Skipped version {version} on course '{conn.slug}': already in the ledger ({name}).")
        return {"course": conn.slug, "version": version, "name": name,
                "status": "skipped"}

    sql = build_apply_sql(version, name, body, dry_run)
    result = runner.run(conn, sql)

    if result.returncode != 0:
        out(
            f"Failed on course '{conn.slug}': version {version} ({name}) was not applied. "
            f"The transaction rolled back and no ledger row was written."
        )
        detail = _one_line(result.stderr)
        if detail:
            out(f"  psql: {detail}")
        return {"course": conn.slug, "version": version, "name": name,
                "status": "failed", "stderr": _one_line(result.stderr, 2000)}

    if dry_run:
        out(
            f"Dry run on course '{conn.slug}': version {version} ({name}) applied "
            f"inside a transaction and rolled back. No ledger row was written."
        )
        return {"course": conn.slug, "version": version, "name": name,
                "status": "dry-run"}

    readback = runner.run(
        conn,
        "SELECT version || ' ' || coalesce(name, '') "
        "FROM supabase_migrations.schema_migrations "
        f"WHERE version = '{version}';",
        tuples_only=True,
    )
    row = " ".join(readback.stdout.split())
    if readback.returncode != 0 or not row:
        raise MigrationError(
            f"Applied version {version} on course '{conn.slug}' but the ledger row "
            f"did not read back."
        )
    out(f"Applied on course '{conn.slug}': ledger row {row}")
    return {"course": conn.slug, "version": version, "name": name,
            "status": "applied", "ledger_row": row}


# --------------------------------------------------------------------------
# Command line
# --------------------------------------------------------------------------


def parse_args(argv):
    path = None
    course = None
    all_courses = False
    dry_run = False
    registry = None

    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("-h", "--help"):
            return {"help": True}
        if arg == "--course":
            if index + 1 >= len(argv):
                raise UsageError("--course needs a slug.")
            course = argv[index + 1]
            index += 2
            continue
        if arg == "--all":
            all_courses = True
            index += 1
            continue
        if arg == "--dry-run":
            dry_run = True
            index += 1
            continue
        if arg == "--registry":
            if index + 1 >= len(argv):
                raise UsageError("--registry needs a path.")
            registry = argv[index + 1]
            index += 2
            continue
        if arg.startswith("-"):
            raise UsageError(f"Unknown option: {arg}")
        if path is not None:
            raise UsageError(f"Only one migration file at a time. Saw: {path} and {arg}")
        path = arg
        index += 1

    if path is None:
        raise UsageError("Name a migration file: migrate.py <migration.sql> --course <slug>")
    if course and all_courses:
        raise UsageError("Use either --course <slug> or --all, not both.")
    if not course and not all_courses:
        raise UsageError("Choose a target with --course <slug> or --all.")

    return {
        "path": path,
        "course": course,
        "all": all_courses,
        "dry_run": dry_run,
        "registry": registry,
    }


USAGE = """Usage: migrate.py <migration.sql> [--course <slug> | --all] [--dry-run]
                  [--registry <path>]"""


def main(argv=None, runner=None, out=print, err=print, env=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    runner = runner or DockerPsql()
    env = os.environ if env is None else env

    try:
        args = parse_args(argv)
    except UsageError as exc:
        err(str(exc))
        err(USAGE)
        return 2

    if args.get("help"):
        out(USAGE)
        return 0

    try:
        courses = load_registry(args["registry"])
    except MigrationError as exc:
        err(str(exc))
        return 2

    if args["all"]:
        targets = [course for course in courses if course["runner_enabled"]]
        disabled = [course["slug"] for course in courses if not course["runner_enabled"]]
        if disabled:
            out(f"Not run (runner_enabled is false): {', '.join(disabled)}.")
        if not targets:
            err("No course in the registry has runner_enabled true.")
            return 2
    else:
        try:
            targets = [find_course(courses, args["course"])]
        except MigrationError as exc:
            err(str(exc))
            return 2

    for course in targets:
        slug = course["slug"]
        if not course["runner_enabled"]:
            err(
                f"Refusing course '{slug}': its registry entry has runner_enabled false, "
                f"so this runner will not touch it. Turn it on in courses/registry.json "
                f"when that course is ready."
            )
            return 2
        try:
            password = resolve_password(course, env=env)
        except MigrationError as exc:
            err(str(exc))
            return 2

        conn = make_conn(course, password)
        try:
            outcome = apply_migration(runner, conn, args["path"],
                                      dry_run=args["dry_run"], out=out)
        except MigrationError as exc:
            err(str(exc))
            return 1
        if outcome["status"] == "failed":
            if len(targets) > 1:
                err(f"Stopping --all at course '{slug}'.")
            return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
