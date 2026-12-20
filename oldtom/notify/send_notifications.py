#!/usr/bin/env python3
"""Send the TurfSheet notification outbox, once.

    python3 send_notifications.py

The sender never touches a table. It calls two functions over PostgREST:
`turfsheet.claim_notifications` to take a batch, and
`turfsheet.finish_notification` per row to record what was delivered (plan
decision D6). Both are granted to service_role only.

Configuration comes from the process environment, with the same `.env`
fallback spray_lookup.py uses: `$HERMES_HOME/.env`, else `~/.hermes/.env`, and
every value there is only a default (it never overrides the real environment).

    SUPABASE_URL              the project URL
    SUPABASE_SERVICE_KEY      the service role key
    SMTP_HOST                 relay host
    SMTP_PORT                 default 587
    SMTP_USERNAME             optional, used to log in and as the default From
    SMTP_PASSWORD             optional, used to log in
    SMTP_FROM                 default SMTP_USERNAME
    SMTP_SECURITY             'starttls' (default) or 'none'. 'none' is only
                              allowed when SMTP_HOST is 127.0.0.1 or localhost
    NOTIFY_ALLOWED_RECIPIENTS optional comma list. When set, an address that is
                              not on it is refused for that row and no SMTP
                              connection is made for it

Output, and nothing else:

    nothing at all                 the outbox had no due row
    sent <id> <event_type>         every owed channel is delivered
    retry <id> <event_type> <why>  something failed, the row is due again later
    failed <id> <event_type> <why> the fifth attempt failed, the row is closed

`<why>` is one or more fixed reason codes: smtp_error, telegram_error,
no_address, recipient_not_allowed, timeout. Never a raw exception message.

Exit codes: 0 normally, 1 when the database cannot be reached or the claim call
returns an HTTP error, 2 when a required environment value is missing or a
setting is refused.

No address, message body, key, password, URL or Telegram id is ever printed.
"""

from __future__ import annotations

import json
import os
import smtplib
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from email.message import EmailMessage
from email.utils import formatdate, make_msgid, parseaddr
from pathlib import Path

BATCH = 20
HTTP_TIMEOUT = 20
TELEGRAM_TIMEOUT = 60
LOCAL_SMTP_HOSTS = {"127.0.0.1", "localhost", "::1"}
CHANNEL_ORDER = ("email", "telegram", "in_app")
REASON_SMTP = "smtp_error"
REASON_TELEGRAM = "telegram_error"
REASON_NO_ADDRESS = "no_address"
REASON_NOT_ALLOWED = "recipient_not_allowed"
REASON_TIMEOUT = "timeout"


class ConfigError(Exception):
    """A configuration problem. The message names the variable, never a value."""


class DatabaseUnreachable(Exception):
    """The claim call could not be made, or came back with an HTTP error."""


class Config(object):
    """Every setting the sender needs, already validated and typed."""

    def __init__(self, env=None):
        env = os.environ if env is None else env
        self.url = self._required(env, "SUPABASE_URL").rstrip("/")
        self.key = self._required(env, "SUPABASE_SERVICE_KEY")
        self.smtp_host = self._required(env, "SMTP_HOST")

        self.smtp_port = 587
        raw_port = (env.get("SMTP_PORT") or "").strip()
        if raw_port:
            try:
                self.smtp_port = int(raw_port)
            except ValueError:
                raise ConfigError("SMTP_PORT is not a number")

        self.smtp_security = (env.get("SMTP_SECURITY") or "starttls").strip().lower()
        if self.smtp_security not in ("starttls", "none"):
            raise ConfigError("SMTP_SECURITY must be 'starttls' or 'none'")
        if (
            self.smtp_security == "none"
            and self.smtp_host.strip().lower() not in LOCAL_SMTP_HOSTS
        ):
            raise ConfigError(
                "SMTP_SECURITY=none is only allowed when SMTP_HOST is "
                "127.0.0.1 or localhost"
            )

        self.smtp_username = (env.get("SMTP_USERNAME") or "").strip()
        self.smtp_password = env.get("SMTP_PASSWORD") or ""
        self.smtp_from = (
            (env.get("SMTP_FROM") or "").strip() or self.smtp_username
        )
        if not self.smtp_from:
            raise ConfigError("SMTP_FROM is not set")

        allowed = (env.get("NOTIFY_ALLOWED_RECIPIENTS") or "").strip()
        self.allowed_recipients = [
            address.strip().lower() for address in allowed.split(",") if address.strip()
        ] or None

    @staticmethod
    def _required(env, name):
        value = (env.get(name) or "").strip()
        if not value:
            raise ConfigError("%s is not set" % name)
        return value


def env_file_paths():
    """The dotenv fallbacks, most specific first."""
    paths = []
    home = (os.environ.get("HERMES_HOME") or "").strip()
    if home:
        paths.append(Path(home).expanduser() / ".env")
    paths.append(Path.home() / ".hermes" / ".env")
    return paths


def load_dotenv():
    """Fill the environment from a .env file, never overriding a real value.

    Same shape as spray_lookup.py: KEY=value lines, # comments, optional
    `export ` prefix, and os.environ.setdefault so the process environment
    always wins.
    """
    for path in env_file_paths():
        try:
            if not path.is_file():
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[len("export "):].strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = line.split("=", 1)
            os.environ.setdefault(name.strip(), value.strip().strip('"').strip("'"))


def call_function(config, function, body):
    """POST to one PostgREST function and return its decoded JSON body."""
    url = "%s/rest/v1/rpc/%s" % (config.url, function)
    data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "apikey": config.key,
            "Authorization": "Bearer " + config.key,
            "Content-Profile": "turfsheet",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        raise DatabaseUnreachable("HTTP %s" % exc.code)
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise DatabaseUnreachable(str(type(exc).__name__))

    if not raw:
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except ValueError:
        raise DatabaseUnreachable("unreadable response")


def claim(config):
    """Take up to BATCH due rows. Returns a list, empty when nothing is due."""
    rows = call_function(config, "claim_notifications", {"p_batch": BATCH})
    if not rows:
        return []
    if not isinstance(rows, list):
        raise DatabaseUnreachable("unexpected claim shape")
    return rows


def finish(config, row_id, delivered, error):
    """Release one row back to the outbox. Never raises: a lost finish is not fatal."""
    try:
        call_function(
            config,
            "finish_notification",
            {
                "p_id": row_id,
                "p_delivered": list(delivered),
                "p_error": error,
            },
        )
    except DatabaseUnreachable:
        return


def payload_of(row):
    payload = row.get("payload")
    if isinstance(payload, dict):
        return payload
    if isinstance(payload, str) and payload.strip():
        try:
            decoded = json.loads(payload)
        except ValueError:
            return {}
        return decoded if isinstance(decoded, dict) else {}
    return {}


def one_line(text):
    """Collapse line breaks and other control characters to single spaces.

    A subject is text, never a place for a header. This keeps the visible
    characters and makes a line break followed by `Bcc:` harmless.
    """
    flattened = []
    for char in str(text):
        flattened.append(" " if char in "\r\n" else char)
    return " ".join("".join(flattened).split())


def message_text(row):
    payload = payload_of(row)
    subject = one_line(payload.get("subject") or row.get("event_type") or "TurfSheet")
    body = payload.get("body") or ""
    return subject, str(body)


def build_email(config, row, address):
    subject, body = message_text(row)
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = config.smtp_from
    message["To"] = address
    message["Date"] = formatdate(localtime=True)
    domain = parseaddr(config.smtp_from)[1].rpartition("@")[2] or None
    message["Message-ID"] = make_msgid(domain=domain)
    message.set_content(body)
    return message


def send_email(config, row, address):
    """Return (delivered, reason code)."""
    message = build_email(config, row, address)
    try:
        with smtplib.SMTP(config.smtp_host, config.smtp_port, timeout=HTTP_TIMEOUT) as server:
            server.ehlo()
            if config.smtp_security == "starttls":
                server.starttls(context=ssl.create_default_context())
                server.ehlo()
            if config.smtp_username and config.smtp_password:
                server.login(config.smtp_username, config.smtp_password)
            server.send_message(message)
    except TimeoutError:
        return False, REASON_TIMEOUT
    except (smtplib.SMTPException, OSError):
        return False, REASON_SMTP
    return True, None


def send_telegram(chat_id, row):
    """Return (delivered, reason code). The text goes on stdin, never in argv."""
    subject, body = message_text(row)
    text = subject if not body else "%s\n\n%s" % (subject, body)
    argv = ["hermes", "send", "-t", "telegram:%s" % chat_id, "--file", "-"]
    try:
        completed = subprocess.run(
            argv,
            input=text,
            text=True,
            capture_output=True,
            timeout=TELEGRAM_TIMEOUT,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return False, REASON_TIMEOUT
    except OSError:
        return False, REASON_TELEGRAM
    if completed.returncode != 0:
        return False, REASON_TELEGRAM
    return True, None


def deliver(config, row, channel):
    """Deliver one channel of one row. Returns (delivered, reason code)."""
    if channel == "email":
        address = (row.get("email") or "").strip()
        if not address:
            return False, REASON_NO_ADDRESS
        if config.allowed_recipients is not None:
            if address.lower() not in config.allowed_recipients:
                return False, REASON_NOT_ALLOWED
        return send_email(config, row, address)

    if channel == "telegram":
        chat_id = str(row.get("telegram_id") or "").strip()
        if not chat_id:
            return False, REASON_NO_ADDRESS
        return send_telegram(chat_id, row)

    if channel == "in_app":
        return True, None

    return False, REASON_SMTP


def process_row(config, row):
    """Deliver every owed channel, release the row, and return its output line."""
    row_id = row.get("id")
    event_type = row.get("event_type")
    owed = [c for c in (row.get("channels_owed") or []) if c in CHANNEL_ORDER]
    attempts = int(row.get("attempts") or 0)

    delivered = []
    reasons = []

    def note(reason):
        if reason and reason not in reasons:
            reasons.append(reason)

    for channel in owed:
        try:
            ok, reason = deliver(config, row, channel)
        except Exception:  # noqa: BLE001 - one channel must not stop the rest
            ok, reason = False, (
                REASON_TELEGRAM if channel == "telegram" else REASON_SMTP
            )
        if ok:
            delivered.append(channel)
        else:
            note(reason)

    error = ",".join(reasons) if reasons else None
    finish(config, row_id, delivered, error)

    if not reasons:
        return "sent %s %s" % (row_id, event_type)
    verb = "failed" if attempts >= 5 else "retry"
    return "%s %s %s %s" % (verb, row_id, event_type, error)


def main(argv=None):
    try:
        load_dotenv()
        config = Config()
    except ConfigError as exc:
        sys.stderr.write("notify: %s\n" % exc)
        return 2

    try:
        rows = claim(config)
    except DatabaseUnreachable:
        sys.stdout.write("notify: database unreachable\n")
        return 1

    lines = []
    for row in rows:
        try:
            line = process_row(config, row)
        except Exception:  # noqa: BLE001 - one row must not stop the others
            finish(config, row.get("id"), [], REASON_SMTP)
            verb = "failed" if int(row.get("attempts") or 0) >= 5 else "retry"
            line = "%s %s %s %s" % (
                verb,
                row.get("id"),
                row.get("event_type"),
                REASON_SMTP,
            )
        lines.append(line)

    for line in lines:
        sys.stdout.write(line + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
