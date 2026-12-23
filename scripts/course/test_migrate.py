#!/usr/bin/env python3
"""Unit tests for scripts/course/migrate.py.

No database, no docker, no network. Every test injects a fake psql runner, so
these prove the runner's rules (registry, filename version rule, refusal,
password handling, dry-run rollback, skip, --all failure) without touching a
real course database.

Run: python3 -m unittest scripts/course/test_migrate.py
"""

import io
import json
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path

# `python3 -m unittest scripts/course/test_migrate.py` puts the repo root on
# sys.path, not this folder. Add this folder so `import migrate` finds its
# sibling without any packaging.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import migrate


# The fake registry entry below uses the exact key set of courses/registry.json.
DEMO_COURSE = {
    "slug": "demo",
    "name": "Pinecrest Hills Golf Club (demo)",
    "db_host": "10.0.1.77",
    "db_port": 54332,
    "db_name": "postgres",
    "db_user": "postgres",
    "vault_item": "TurfSheet Demo DB",
    "kind": "demo",
    "runner_enabled": True,
    "password_file": "/home/wpauser/.config/turfsheet-demo/db-password",
}

BANBURY_COURSE = {
    "slug": "banbury",
    "name": "Banbury (live)",
    "db_host": "set in phase 3",
    "db_port": 5432,
    "db_name": "postgres",
    "db_user": "postgres",
    "vault_item": "TurfSheet Banbury DB",
    "kind": "live",
    "runner_enabled": False,
}

CANARY = "canary-password-do-not-print-9f3a2b"


class FakeRunner:
    """Stands in for psql. Records every call and simulates the ledger.

    The ledger model is small but honest: a table-existence flag answered from
    to_regclass, a row lookup, and the INSERT the runner builds. A dry run never
    reaches the INSERT, so nothing is recorded. Each course gets its own ledger,
    because each course is a separate database.
    """

    def __init__(self, ledger=(), fail_sql=None, fail_ledger_read=False):
        self.seeded = {str(version): (str(version), "") for version in ledger}
        self.ledger_by_course = {}
        self.fail_sql = fail_sql
        self.fail_ledger_read = fail_ledger_read
        self.calls = []

    @property
    def ledger(self):
        """Every version recorded on any course the fake was asked about."""
        versions = []
        for rows in self.ledger_by_course.values():
            for version in rows:
                if version not in versions:
                    versions.append(version)
        return versions

    def _rows(self, conn):
        return self.ledger_by_course.setdefault(conn.slug, dict(self.seeded))

    def run(self, conn, sql, tuples_only=False):
        self.calls.append({"conn": conn, "sql": sql, "tuples_only": tuples_only})
        head = sql.lstrip().upper()
        rows = self._rows(conn)

        if "TO_REGCLASS('SUPABASE_MIGRATIONS.SCHEMA_MIGRATIONS')" in head:
            if self.fail_ledger_read:
                return migrate.PsqlResult(1, "", "connection refused")
            return migrate.PsqlResult(0, "t\n" if rows else "f\n", "")

        if head.startswith("SELECT"):
            if self.fail_ledger_read:
                return migrate.PsqlResult(1, "", "connection refused")
            for version, (found, name) in rows.items():
                if version in sql:
                    return migrate.PsqlResult(0, f"{found} {name}".rstrip() + "\n", "")
            return migrate.PsqlResult(0, "", "")

        if self.fail_sql and self.fail_sql in sql:
            return migrate.PsqlResult(3, "", "ERROR:  syntax error at or near \"nope\"")

        if "INSERT INTO SUPABASE_MIGRATIONS.SCHEMA_MIGRATIONS" in head:
            for version, name in _inserted_rows(sql):
                rows[version] = (version, name)
        return migrate.PsqlResult(0, "", "")


def _inserted_rows(sql):
    """Pull (version, name) out of the ledger INSERT the runner builds."""
    match = re.search(r"VALUES \('(\d+)', '([^']*)'", sql)
    if not match:
        return []
    return [(match.group(1), match.group(2))]


def write_registry(tmpdir, courses):
    path = Path(tmpdir) / "registry.json"
    path.write_text(json.dumps(courses, indent=2), encoding="utf-8")
    return str(path)


def write_migration(tmpdir, filename="20261220000100_noop_runner_test.sql", body=None):
    path = Path(tmpdir) / filename
    path.write_text(
        body if body is not None else "COMMENT ON SCHEMA turfsheet IS NULL;\n",
        encoding="utf-8",
    )
    return str(path)


class RegistryTests(unittest.TestCase):
    def test_parses_an_array_of_courses(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            courses = migrate.load_registry(path)
        self.assertEqual([c["slug"] for c in courses], ["demo", "banbury"])
        self.assertEqual(set(courses[0]), set(DEMO_COURSE))
        self.assertEqual(courses[0]["db_port"], 54332)
        self.assertTrue(courses[0]["runner_enabled"])
        self.assertFalse(courses[1]["runner_enabled"])

    def test_find_course_returns_the_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            courses = migrate.load_registry(
                write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE]))
        self.assertEqual(migrate.find_course(courses, "demo")["slug"], "demo")

    def test_find_course_rejects_unknown_slug(self):
        courses = [DEMO_COURSE]
        with self.assertRaises(migrate.MigrationError) as ctx:
            migrate.find_course(courses, "nowhere")
        self.assertIn("nowhere", str(ctx.exception))

    def test_missing_registry_file_is_a_plain_error(self):
        with self.assertRaises(migrate.MigrationError) as ctx:
            migrate.load_registry("/nonexistent/registry.json")
        self.assertIn("registry", str(ctx.exception).lower())


class FilenameRuleTests(unittest.TestCase):
    def test_version_and_name(self):
        version, name = migrate.parse_migration_filename(
            "20261220000100_noop_runner_test.sql")
        self.assertEqual(version, "20261220000100")
        self.assertEqual(name, "noop_runner_test")

    def test_name_keeps_inner_underscores(self):
        version, name = migrate.parse_migration_filename("20260101000000_a_b_c.sql")
        self.assertEqual(version, "20260101000000")
        self.assertEqual(name, "a_b_c")

    def test_full_path_is_accepted(self):
        version, name = migrate.parse_migration_filename(
            "/repo/supabase/migrations/20261220000100_noop_runner_test.sql")
        self.assertEqual((version, name), ("20261220000100", "noop_runner_test"))

    def test_rejects_name_without_version(self):
        with self.assertRaises(migrate.MigrationError) as ctx:
            migrate.parse_migration_filename("noop_runner_test.sql")
        self.assertIn("noop_runner_test.sql", str(ctx.exception))


class RefusalTests(unittest.TestCase):
    def run_main(self, argv, runner, env=None):
        out = []
        rc = migrate.main(argv, runner=runner, out=out.append, err=out.append,
                          env=env if env is not None else {})
        return rc, "\n".join(out)

    def test_refuses_runner_disabled_course_and_never_calls_psql(self):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner()
            rc, text = self.run_main(
                [migration, "--course", "banbury", "--registry", registry], runner)
        self.assertEqual(rc, 2)
        self.assertIn("banbury", text)
        self.assertIn("runner_enabled", text)
        self.assertEqual(runner.calls, [])

    def test_missing_password_message_names_the_env_var_and_vault_item(self):
        with tempfile.TemporaryDirectory() as tmp:
            demo = dict(DEMO_COURSE)
            demo["password_file"] = str(Path(tmp) / "does-not-exist")
            registry = write_registry(tmp, [demo, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner()
            rc, text = self.run_main(
                [migration, "--course", "demo", "--registry", registry],
                runner, env={})
        self.assertEqual(rc, 2)
        self.assertIn("No password for course 'demo'", text)
        self.assertIn("COURSE_DB_PASSWORD_DEMO", text)
        self.assertIn("TurfSheet Demo DB", text)
        self.assertEqual(runner.calls, [])


class PasswordTests(unittest.TestCase):
    def test_env_var_name_is_upper_snake(self):
        self.assertEqual(migrate.password_env_var("demo"), "COURSE_DB_PASSWORD_DEMO")
        self.assertEqual(migrate.password_env_var("pine-hills"), "COURSE_DB_PASSWORD_PINE_HILLS")

    def test_env_var_wins_over_the_password_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            pw_file = Path(tmp) / "pw"
            pw_file.write_text("from-the-file\n", encoding="utf-8")
            course = dict(DEMO_COURSE, password_file=str(pw_file))
            self.assertEqual(
                migrate.resolve_password(course, env={"COURSE_DB_PASSWORD_DEMO": "from-the-env"},
                                         run_bw=_no_bw),
                "from-the-env")

    def test_password_file_is_read_when_env_is_absent(self):
        with tempfile.TemporaryDirectory() as tmp:
            pw_file = Path(tmp) / "pw"
            pw_file.write_text("from-the-file\n", encoding="utf-8")
            course = dict(DEMO_COURSE, password_file=str(pw_file))
            self.assertEqual(
                migrate.resolve_password(course, env={}, run_bw=_no_bw),
                "from-the-file")

    def test_vaultwarden_is_the_last_resort(self):
        course = dict(DEMO_COURSE, password_file=None)
        seen = []

        def fake_bw(item):
            seen.append(item)
            return "from-vaultwarden"

        self.assertEqual(
            migrate.resolve_password(course, env={}, run_bw=fake_bw),
            "from-vaultwarden")
        self.assertEqual(seen, ["TurfSheet Demo DB"])

    def test_no_password_anywhere_raises_plain_error(self):
        course = dict(DEMO_COURSE, password_file=None)
        with self.assertRaises(migrate.MigrationError) as ctx:
            migrate.resolve_password(course, env={}, run_bw=_no_bw)
        self.assertIn("No password for course 'demo'", str(ctx.exception))

    def test_connection_repr_hides_the_password(self):
        conn = migrate.make_conn(DEMO_COURSE, CANARY)
        self.assertNotIn(CANARY, repr(conn))
        self.assertNotIn(CANARY, str(conn))

    def test_psql_command_carries_the_password_in_env_not_argv(self):
        conn = migrate.make_conn(DEMO_COURSE, CANARY)
        argv, env = migrate.DockerPsql().build(conn, "SELECT 1;")
        self.assertNotIn(CANARY, " ".join(argv))
        self.assertEqual(env.get("PGPASSWORD"), CANARY)
        self.assertIn("-h", argv)
        self.assertIn("10.0.1.77", argv)

    def test_canary_never_reaches_printed_output(self):
        """With a canary password set, no stdout/stderr/log line contains it."""
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner()
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry],
                              runner=runner, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 0, text)
        self.assertNotIn(CANARY, text)
        conn = runner.calls[0]["conn"]
        self.assertEqual(conn.password, CANARY)


class DryRunTests(unittest.TestCase):
    def test_dry_run_rolls_back_and_writes_no_ledger_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner()
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry,
                               "--dry-run"], runner=runner, out=out.append,
                              err=out.append, env={"COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 0, text)
        apply_calls = [c for c in runner.calls if not c["sql"].lstrip().upper().startswith("SELECT")]
        self.assertEqual(len(apply_calls), 1)
        sql = apply_calls[0]["sql"].upper()
        self.assertIn("BEGIN", sql)
        self.assertIn("ROLLBACK", sql)
        self.assertNotIn("INSERT INTO SUPABASE_MIGRATIONS.SCHEMA_MIGRATIONS", sql)
        self.assertEqual(runner.ledger, [])
        self.assertIn("dry run", text.lower())


class TransactionControlTests(unittest.TestCase):
    """The runner owns the transaction. A file that carries its own COMMIT would
    commit during a dry run, so the runner refuses it before any SQL is sent."""

    def run_file(self, body, extra=()):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp, body=body)
            runner = FakeRunner()
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry,
                               *extra], runner=runner, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_DEMO": CANARY})
        return rc, runner, "\n".join(out)

    def assert_refused(self, body):
        rc, runner, text = self.run_file(body, extra=("--dry-run",))
        self.assertNotEqual(rc, 0, text)
        self.assertEqual(runner.calls, [], "no SQL may be sent for a refused file")
        self.assertIn("transaction", text.lower())
        self.assertEqual(runner.ledger, [])

    def test_refuses_begin_and_commit_in_the_file(self):
        self.assert_refused("BEGIN;\nCREATE TABLE turfsheet.zz (x int);\nCOMMIT;\n")

    def test_refuses_a_lone_commit(self):
        self.assert_refused("CREATE TABLE turfsheet.zz (x int);\ncommit;\n")

    def test_refuses_start_transaction_rollback_and_end(self):
        self.assert_refused("START TRANSACTION;\nSELECT 1;\n")
        self.assert_refused("SELECT 1;\nROLLBACK;\n")
        self.assert_refused("SELECT 1;\nEND;\n")

    def test_plpgsql_body_strings_and_comments_are_not_transaction_control(self):
        body = (
            "-- COMMIT; in a comment is fine\n"
            "/* BEGIN; also fine */\n"
            "CREATE FUNCTION turfsheet.f() RETURNS int LANGUAGE plpgsql AS $$\n"
            "BEGIN\n  RETURN 1;\nEND;\n$$;\n"
            "COMMENT ON SCHEMA turfsheet IS 'say COMMIT; or BEGIN; here';\n"
            "SELECT CASE WHEN true THEN 1\n  ELSE 2\nEND;\n"
        )
        rc, runner, text = self.run_file(body, extra=("--dry-run",))
        self.assertEqual(rc, 0, text)
        self.assertTrue(runner.calls)


class ApplyTests(unittest.TestCase):
    def test_real_run_inserts_the_row_and_reads_it_back(self):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner()
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry],
                              runner=runner, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 0, text)
        self.assertIn("20261220000100", runner.ledger)
        apply_sql = [c["sql"] for c in runner.calls
                     if not c["sql"].lstrip().upper().startswith("SELECT")][0]
        self.assertIn("COMMIT", apply_sql.upper())
        self.assertIn("INSERT INTO supabase_migrations.schema_migrations", apply_sql)
        self.assertIn("20261220000100", text)
        self.assertIn("noop_runner_test", text)

    def test_second_apply_is_skipped(self):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(tmp)
            runner = FakeRunner(ledger=["20261220000100"])
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry],
                              runner=runner, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 0, text)
        self.assertIn("skipped", text.lower())
        apply_calls = [c for c in runner.calls
                       if not c["sql"].lstrip().upper().startswith("SELECT")]
        self.assertEqual(apply_calls, [])

    def test_sql_error_fails_and_writes_no_ledger_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            registry = write_registry(tmp, [DEMO_COURSE, BANBURY_COURSE])
            migration = write_migration(
                tmp, filename="20261220000200_broken.sql",
                body="CREATE TABLE nope (;\n")
            runner = FakeRunner(fail_sql="CREATE TABLE nope")
            out = []
            rc = migrate.main([migration, "--course", "demo", "--registry", registry],
                              runner=runner, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 1, text)
        self.assertIn("failed", text.lower())
        self.assertEqual(runner.ledger, [])
        self.assertNotIn(CANARY, text)

    def test_all_stops_and_names_the_failing_course(self):
        with tempfile.TemporaryDirectory() as tmp:
            second = dict(DEMO_COURSE, slug="second", name="Second (demo)",
                          vault_item="TurfSheet Second DB", db_port=54399)
            registry = write_registry(tmp, [second, DEMO_COURSE])
            migration = write_migration(tmp)

            class FailingOnDemo(FakeRunner):
                """Fails only when the target is the demo course."""

                def run(self, conn, sql, tuples_only=False):
                    if conn.port == 54332 and not sql.lstrip().upper().startswith("SELECT"):
                        self.calls.append({"conn": conn, "sql": sql,
                                           "tuples_only": tuples_only})
                        return migrate.PsqlResult(3, "", "ERROR: boom")
                    return super().run(conn, sql, tuples_only)

            router = FailingOnDemo()
            out = []
            rc = migrate.main([migration, "--all", "--registry", registry],
                              runner=router, out=out.append, err=out.append,
                              env={"COURSE_DB_PASSWORD_SECOND": CANARY,
                                   "COURSE_DB_PASSWORD_DEMO": CANARY})
            text = "\n".join(out)
        self.assertEqual(rc, 1, text)
        self.assertIn("demo", text)
        self.assertIn("failed", text.lower())


class UsageTests(unittest.TestCase):
    def test_requires_a_course_selector(self):
        out = []
        rc = migrate.main(["m.sql"], runner=FakeRunner(), out=out.append,
                          err=out.append, env={})
        self.assertEqual(rc, 2)
        self.assertIn("--course", "\n".join(out))

    def test_course_and_all_are_mutually_exclusive(self):
        out = []
        rc = migrate.main(["m.sql", "--course", "demo", "--all"], runner=FakeRunner(),
                          out=out.append, err=out.append, env={})
        self.assertEqual(rc, 2)
        self.assertIn("--all", "\n".join(out))


class RealRegistryShapeTests(unittest.TestCase):
    """The committed registry.json must parse and carry the agreed fields."""

    def test_repo_registry_has_demo_and_banbury(self):
        path = Path(__file__).resolve().parents[2] / "courses" / "registry.json"
        if not path.exists():
            self.fail(f"{path} is missing")
        courses = migrate.load_registry(str(path))
        by_slug = {c["slug"]: c for c in courses}
        self.assertIn("demo", by_slug)
        self.assertIn("banbury", by_slug)
        demo = by_slug["demo"]
        self.assertEqual(demo["kind"], "demo")
        self.assertTrue(demo["runner_enabled"])
        self.assertEqual(demo["db_port"], 54332)
        self.assertEqual(demo["db_host"], "10.0.1.77")
        self.assertTrue(demo["password_file"].startswith("/home/wpauser/.config/"))
        banbury = by_slug["banbury"]
        self.assertEqual(banbury["kind"], "live")
        self.assertFalse(banbury["runner_enabled"])
        required = {"slug", "name", "db_host", "db_port", "db_name", "db_user",
                    "vault_item", "kind", "runner_enabled"}
        for course in courses:
            self.assertTrue(required.issubset(course), course["slug"])


def _no_bw(item):
    raise migrate.BwUnavailable("bw not present in the test environment")


if __name__ == "__main__":
    unittest.main()
