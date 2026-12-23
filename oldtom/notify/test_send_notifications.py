"""Tests for the notification sender.

    python3 -m unittest oldtom/notify/test_send_notifications.py -v

Standard library only, and no network of any kind except 127.0.0.1. Three fakes
stand in for the real world:

  * a fake PostgREST on 127.0.0.1 that holds an in-memory outbox. Its claim and
    finish behaviour is copied from the SQL in
    supabase/migrations/20261220200000_notifications_outbox.sql: same status
    rules, same retry delays, same channel ordering, same 200-character error
    cut. That is what lets the sender be tested without a database.
  * a fake SMTP server on 127.0.0.1 that speaks just enough of the protocol for
    smtplib (EHLO, MAIL, RCPT, DATA, QUIT). SMTP_SECURITY=none is used, so there
    is no STARTTLS round trip.
  * a fake `hermes` executable on PATH that records its argv and its stdin.

The canaries: the service key, the SMTP password, the recipient address and the
Telegram id are all distinctive strings, and every scenario asserts that none of
them appears in what the sender printed.
"""

import contextlib
import email
import email.utils
import importlib.util
import io
import json
import os
import socket
import socketserver
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SENDER_PATH = HERE / "send_notifications.py"

# Distinctive, obviously fake values. If any of these reaches stdout or stderr,
# the sender leaked something it must never print.
CANARY_SERVICE_KEY = "canary-service-key-do-not-print"
CANARY_SMTP_PASSWORD = "canary-smtp-password-do-not-print"
CANARY_ADDRESS = "canary.recipient.do.not.print@example.test"
CANARY_TELEGRAM_ID = "canary-telegram-id-do-not-print"
CANARY_SUBJECT_BCC = "canary.bcc.target.do.not.print@example.test"

CHANNEL_ORDER = ["email", "telegram", "in_app"]


def load_sender():
    """Import send_notifications.py fresh, so no state carries between runs."""
    spec = importlib.util.spec_from_file_location("send_notifications_under_test", SENDER_PATH)
    if spec is None or spec.loader is None:  # pragma: no cover - defensive
        raise ImportError(f"cannot load {SENDER_PATH}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def closed_port():
    """A port nothing is listening on, for the unreachable-database case."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


# ---------------------------------------------------------------------------
# Fake PostgREST and its in-memory outbox
# ---------------------------------------------------------------------------


class FakeOutbox:
    """An outbox that behaves the way the SQL does, for the sender's purposes."""

    def __init__(self):
        self.rows = []
        self.preferences = {}
        self.staff = {}
        self.finishes = []
        self.claims = 0
        self.fail_claim = False
        self.lock = threading.Lock()

    # -- setup helpers -----------------------------------------------------

    def add_staff(self, staff_id, email=None, login_email=None, telegram_id=None):
        self.staff[staff_id] = {
            "email": email,
            "login_email": login_email,
            "telegram_id": telegram_id,
        }

    def add_row(self, event_type, staff_id, payload=None, status="pending", attempts=0,
                next_attempt_at=None, claimed_at=None, delivered=None, row_id=None):
        now = time.time()
        row = {
            "id": row_id or f"row-{len(self.rows) + 1:04d}",
            "event_type": event_type,
            "recipient_staff_id": staff_id,
            "payload": payload or {},
            "status": status,
            "attempts": attempts,
            "next_attempt_at": now - 1 if next_attempt_at is None else next_attempt_at,
            "claimed_at": claimed_at,
            "delivered_channels": list(delivered or []),
            "last_error": None,
            "created_at": now + len(self.rows) * 0.001,
            "sent_at": None,
        }
        self.rows.append(row)
        return row

    def add_preference(self, staff_id, event_type, channels):
        self.preferences[(staff_id, event_type)] = list(channels)

    # -- the SQL rules -----------------------------------------------------

    def owed(self, row):
        """notification_channels() minus delivered_channels, in fixed order."""
        wanted = self.preferences.get(
            (row["recipient_staff_id"], row["event_type"]), ["email"]
        )
        seen = []
        for channel in wanted:
            if channel in CHANNEL_ORDER and channel not in seen:
                seen.append(channel)
        owed = [c for c in CHANNEL_ORDER if c in seen]
        return [c for c in owed if c not in row["delivered_channels"]]

    def address(self, staff_id):
        staff = self.staff.get(staff_id, {})
        return staff.get("email") or staff.get("login_email")

    def claim(self, batch):
        with self.lock:
            self.claims += 1
            now = time.time()
            due = [
                row
                for row in self.rows
                if (row["status"] == "pending" and row["next_attempt_at"] <= now)
                or (
                    row["status"] == "sending"
                    and row["claimed_at"] is not None
                    and row["claimed_at"] < now - 600
                )
            ]
            due.sort(key=lambda r: (r["next_attempt_at"], r["created_at"], r["id"]))
            picked = due[:batch]
            claimed = []
            for row in picked:
                row["status"] = "sending"
                row["claimed_at"] = now
                row["attempts"] += 1
                claimed.append(
                    {
                        "id": row["id"],
                        "event_type": row["event_type"],
                        "payload": row["payload"],
                        "attempts": row["attempts"],
                        "recipient_staff_id": row["recipient_staff_id"],
                        "channels_owed": self.owed(row),
                        "email": self.address(row["recipient_staff_id"]),
                        "telegram_id": self.staff.get(
                            row["recipient_staff_id"], {}
                        ).get("telegram_id"),
                    }
                )
            return claimed

    def finish(self, row_id, delivered, error):
        with self.lock:
            self.finishes.append(
                {"id": row_id, "delivered": list(delivered), "error": error}
            )
            row = next((r for r in self.rows if r["id"] == row_id), None)
            if row is None or row["status"] != "sending":
                return None
            for channel in delivered or []:
                if channel and channel not in row["delivered_channels"]:
                    row["delivered_channels"].append(channel)
            now = time.time()
            if not self.owed(row):
                row["status"] = "sent"
                row["sent_at"] = now
                row["last_error"] = None
                return "sent"
            row["last_error"] = (error if error is not None else "")[:200]
            if row["attempts"] >= 5:
                row["status"] = "failed"
                return "failed"
            row["status"] = "pending"
            if row["attempts"] <= 1:
                delay = 60
            elif row["attempts"] == 2:
                delay = 300
            else:
                delay = 900
            row["next_attempt_at"] = now + delay
            return "pending"

    def row(self, row_id):
        return next(r for r in self.rows if r["id"] == row_id)


class _FakeRestHandler(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 - http.server naming
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        server = self.server
        server.seen_paths.append(self.path)
        server.seen_headers.append(dict(self.headers))
        if self.headers.get("Content-Profile") != "turfsheet":
            self._send(400, {"message": "missing Content-Profile"})
            return
        try:
            body = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            self._send(400, {"message": "bad json"})
            return
        outbox = server.outbox
        if self.path.endswith("/rpc/claim_notifications"):
            if outbox.fail_claim:
                self._send(500, {"message": "claim failed"})
                return
            self._send(200, outbox.claim(int(body.get("p_batch", 0))))
            return
        if self.path.endswith("/rpc/finish_notification"):
            outbox.finish(
                body.get("p_id"), body.get("p_delivered") or [], body.get("p_error")
            )
            self._send(200, None)
            return
        self._send(404, {"message": "no such function"})

    def _send(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):  # silence the request log
        pass


class FakeRest(ThreadingHTTPServer):
    """A PostgREST stand-in that serves claim and finish from a FakeOutbox."""

    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, outbox):
        super().__init__(("127.0.0.1", 0), _FakeRestHandler)
        self.outbox = outbox
        self.seen_paths = []
        self.seen_headers = []

    @property
    def port(self):
        return self.server_address[1]



# ---------------------------------------------------------------------------
# Fake SMTP server
# ---------------------------------------------------------------------------


class _FakeSMTPHandler(socketserver.StreamRequestHandler):
    def handle(self):
        self.server.connections += 1
        self.wfile.write(b"220 fake-smtp ready\r\n")
        while True:
            line = self.rfile.readline()
            if not line:
                break
            command = line.decode("utf-8", "replace").strip()
            upper = command.upper()
            if upper.startswith("EHLO") or upper.startswith("HELO"):
                self.wfile.write(b"250-fake-smtp\r\n250 OK\r\n")
            elif upper == "STARTTLS":
                self.wfile.write(b"454 TLS not available\r\n")
            elif upper.startswith("MAIL FROM"):
                self.server.record("mail_from", command)
                self.wfile.write(b"250 OK\r\n")
            elif upper.startswith("RCPT TO"):
                self.server.record("rcpt_to", command)
                self.wfile.write(b"250 OK\r\n")
            elif upper == "DATA":
                self.wfile.write(b"354 end with <CRLF>.<CRLF>\r\n")
                chunks = []
                while True:
                    data_line = self.rfile.readline()
                    if not data_line or data_line in (b".\r\n", b".\n"):
                        break
                    chunks.append(data_line)
                self.server.record("message", b"".join(chunks).decode("utf-8", "replace"))
                self.wfile.write(b"250 OK queued\r\n")
            elif upper == "QUIT":
                self.wfile.write(b"221 bye\r\n")
                break
            elif upper in ("RSET", "NOOP"):
                self.wfile.write(b"250 OK\r\n")
            else:
                self.wfile.write(b"250 OK\r\n")


class FakeSMTP(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), _FakeSMTPHandler)
        self.connections = 0
        self.records = []
        self._lock = threading.Lock()

    @property
    def port(self):
        return self.server_address[1]

    def record(self, kind, value):
        with self._lock:
            self.records.append((kind, value))

    def messages(self):
        return [value for kind, value in self.records if kind == "message"]


# ---------------------------------------------------------------------------
# Test base: the whole fake world, one per test
# ---------------------------------------------------------------------------


class SenderTestCase(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        root = Path(self.tmpdir.name)
        self.home = root / "home"
        self.home.mkdir()
        self.hermes_log = root / "hermes-log"
        self.hermes_log.mkdir()
        self.fake_bin = root / "bin"
        self.fake_bin.mkdir()

        self.smtp = FakeSMTP()
        self.addCleanup(self.smtp.server_close)
        threading.Thread(target=self.smtp.serve_forever, daemon=True).start()
        self.addCleanup(self.smtp.shutdown)

        self.outbox = FakeOutbox()
        self.api = FakeRest(self.outbox)
        self.addCleanup(self.api.server_close)
        threading.Thread(target=self.api.serve_forever, daemon=True).start()
        self.addCleanup(self.api.shutdown)

        hermes = self.fake_bin / "hermes"
        hermes.write_text(
            "#!/bin/sh\n"
            'printf "%s\\n" "$@" >> "$HERMES_LOG_DIR/argv.log"\n'
            'printf "\\n---\\n" >> "$HERMES_LOG_DIR/argv.log"\n'
            'cat >> "$HERMES_LOG_DIR/stdin.log"\n'
            'if [ -f "$HERMES_LOG_DIR/fail" ]; then exit 1; fi\n'
            "exit 0\n"
        )
        hermes.chmod(0o755)

    # -- environment and runs ---------------------------------------------

    def base_env(self, **overrides):
        env = {
            "PATH": f"{self.fake_bin}{os.pathsep}/usr/local/bin{os.pathsep}/usr/bin{os.pathsep}/bin",
            "HOME": str(self.home),
            "HERMES_HOME": str(self.home),
            "TMPDIR": str(self.home),
            "SUPABASE_URL": f"http://127.0.0.1:{self.api.server_address[1]}",
            "SUPABASE_SERVICE_KEY": CANARY_SERVICE_KEY,
            "SMTP_HOST": "127.0.0.1",
            "SMTP_PORT": str(self.smtp.port),
            "SMTP_SECURITY": "none",
            "SMTP_FROM": "notify@example.test",
            "SMTP_PASSWORD": CANARY_SMTP_PASSWORD,
            "HERMES_LOG_DIR": str(self.hermes_log),
        }
        env.update({k: v for k, v in overrides.items() if v is not None})
        for key, value in overrides.items():
            if value is None:
                env.pop(key, None)
        return env

    def run_sender(self, **overrides):
        """Run main() with a clean environment. Returns (exit code, out, err)."""
        env = self.base_env(**overrides)
        sender = load_sender()
        out, err = io.StringIO(), io.StringIO()
        previous = dict(os.environ)
        os.environ.clear()
        os.environ.update(env)
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    code = sender.main([])
                except SystemExit as exc:  # a refuse-to-start path may exit directly
                    code = exc.code if isinstance(exc.code, int) else 1
        finally:
            os.environ.clear()
            os.environ.update(previous)
        return code, out.getvalue(), err.getvalue()

    # -- assertions --------------------------------------------------------

    def assert_no_canary(self, *outputs):
        for output in outputs:
            for canary in (
                CANARY_SERVICE_KEY,
                CANARY_SMTP_PASSWORD,
                CANARY_ADDRESS,
                CANARY_TELEGRAM_ID,
                CANARY_SUBJECT_BCC,
            ):
                self.assertNotIn(canary, output, "the sender printed a canary")

    def sent_lines(self, output):
        return [line for line in output.splitlines() if line.strip()]

    def telegram_calls(self):
        """How many times the fake hermes was asked to send a Telegram message.

        The fake writes one argument per line, so the target flag is its own
        line. Counting lines is exact; counting the substring would also count
        a `-t` inside a value.
        """
        log = self.hermes_log / "argv.log"
        if not log.exists():
            return 0
        return sum(1 for line in log.read_text().splitlines() if line.strip() == "-t")


# ---------------------------------------------------------------------------
# 1. An empty outbox prints nothing
# ---------------------------------------------------------------------------


class TestEmptyOutbox(SenderTestCase):
    def test_empty_claim_prints_nothing_and_exits_zero(self):
        code, out, err = self.run_sender()
        self.assertEqual(0, code)
        self.assertEqual("", out)
        self.assertEqual("", err)
        self.assertEqual(1, self.outbox.claims, "the claim was not called")
        self.assertEqual(0, self.smtp.connections)


# ---------------------------------------------------------------------------
# 2. No preference row means email
# ---------------------------------------------------------------------------


class TestDefaultChannelIsEmail(SenderTestCase):
    def test_row_with_no_preference_rows_is_emailed_once_and_printed_sent(self):
        self.outbox.add_staff(1, email=None, login_email="dale.prenner@example.test")
        self.outbox.add_row("spray.record.due", 1, payload={"subject": "Record due"})

        code, out, err = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out))
        self.assertEqual("", err)
        self.assertEqual(1, len(self.smtp.messages()))
        self.assertEqual(["email"], self.outbox.finishes[0]["delivered"])
        self.assertEqual("sent", self.outbox.row("row-0001")["status"])
        self.assertIn("dale.prenner@example.test", self.smtp.messages()[0])
        self.assert_no_canary(out, err)


# ---------------------------------------------------------------------------
# 3. A retry sends only the channel still owed
# ---------------------------------------------------------------------------


class TestRetryOnlyTheMissingChannel(SenderTestCase):
    def test_telegram_delivered_email_failed_then_only_email_on_the_next_run(self):
        self.outbox.add_staff(
            2, login_email="marisol.vega@example.test", telegram_id=CANARY_TELEGRAM_ID
        )
        self.outbox.add_preference(2, "spray.record.due", ["telegram", "email"])
        self.outbox.add_row("spray.record.due", 2, payload={"subject": "Record due"})

        # First run: SMTP points at a closed port, so only Telegram can succeed.
        dead_smtp = closed_port()
        code, out, err = self.run_sender(SMTP_PORT=str(dead_smtp))

        self.assertEqual(0, code)
        self.assertEqual(1, len(self.sent_lines(out)))
        self.assertTrue(
            self.sent_lines(out)[0].startswith("retry row-0001 spray.record.due"),
            f"want a retry line, got {out!r}",
        )
        self.assertIn("smtp_error", self.sent_lines(out)[0])
        self.assertEqual(["telegram"], self.outbox.finishes[0]["delivered"])
        self.assertIn("smtp_error", self.outbox.finishes[0]["error"])
        self.assertEqual([], self.smtp.messages(), "the dead port is not this fake server")
        # Telegram was attempted exactly once.
        argv_log = (self.hermes_log / "argv.log").read_text()
        self.assertEqual(1, self.telegram_calls())
        self.assertIn(f"telegram:{CANARY_TELEGRAM_ID}", argv_log)

        # Second run: the row owes email only, so Telegram must not be sent again.
        self.outbox.row("row-0001")["next_attempt_at"] = time.time() - 1
        code, out2, err2 = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out2))
        self.assertEqual(1, self.telegram_calls())
        self.assertEqual(2, self.outbox.row("row-0001")["attempts"])
        self.assertEqual("sent", self.outbox.row("row-0001")["status"])
        self.assertEqual(
            sorted(["telegram", "email"]),
            sorted(self.outbox.row("row-0001")["delivered_channels"]),
        )
        self.assert_no_canary(out, err, out2, err2)


# ---------------------------------------------------------------------------
# 4. Five failures end in failed
# ---------------------------------------------------------------------------


class TestFiveFailuresEndFailed(SenderTestCase):
    def test_fifth_attempt_ends_failed(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row("spray.record.due", 1, attempts=4)

        dead_smtp = closed_port()
        code, out, err = self.run_sender(SMTP_PORT=str(dead_smtp))

        self.assertEqual(0, code)
        self.assertEqual(1, len(self.sent_lines(out)))
        self.assertTrue(
            self.sent_lines(out)[0].startswith("failed row-0001 spray.record.due"),
            f"want a failed line, got {out!r}",
        )
        self.assertEqual("failed", self.outbox.row("row-0001")["status"])
        self.assertEqual(5, self.outbox.row("row-0001")["attempts"])
        self.assert_no_canary(out, err)


# ---------------------------------------------------------------------------
# 5. The canary
# ---------------------------------------------------------------------------


class TestNoSecretsInOutput(SenderTestCase):
    def test_no_key_password_address_or_telegram_id_is_printed(self):
        self.outbox.add_staff(
            3,
            email=CANARY_ADDRESS,
            login_email="tobias.alder@example.test",
            telegram_id=CANARY_TELEGRAM_ID,
        )
        self.outbox.add_preference(3, "spray.record.due", ["email", "telegram", "in_app"])
        self.outbox.add_row(
            "spray.record.due", 3, payload={"subject": "Record due", "body": "Body text"}
        )

        code, out, err = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out))
        self.assert_no_canary(out, err)
        # The address and the Telegram id did reach their fakes, so the test
        # proves the values were used, not merely absent.
        self.assertIn(CANARY_ADDRESS, self.smtp.messages()[0])
        self.assertIn(f"telegram:{CANARY_TELEGRAM_ID}", (self.hermes_log / "argv.log").read_text())
        # And the message body is on the wire but never on stdout.
        self.assertIn("Body text", self.smtp.messages()[0])
        self.assertNotIn("Body text", out)


# ---------------------------------------------------------------------------
# 6. The allowed-recipients switch
# ---------------------------------------------------------------------------


class TestAllowedRecipients(SenderTestCase):
    def test_a_recipient_not_on_the_allowed_list_is_refused_without_connecting(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row("spray.record.due", 1)

        code, out, err = self.run_sender(
            NOTIFY_ALLOWED_RECIPIENTS="someone.else@example.test"
        )

        self.assertEqual(0, code)
        self.assertEqual(1, len(self.sent_lines(out)))
        self.assertIn("recipient_not_allowed", self.sent_lines(out)[0])
        self.assertEqual(0, self.smtp.connections, "SMTP was contacted for a refused address")
        self.assertEqual([], self.smtp.messages())
        self.assertIn("recipient_not_allowed", self.outbox.finishes[0]["error"])
        self.assertEqual([], self.outbox.finishes[0]["delivered"])
        self.assert_no_canary(out, err)

    def test_an_address_on_the_allowed_list_is_sent(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row("spray.record.due", 1)

        code, out, err = self.run_sender(
            NOTIFY_ALLOWED_RECIPIENTS="Dale.Prenner@Example.TEST"
        )

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out))
        self.assertEqual(1, len(self.smtp.messages()))


# ---------------------------------------------------------------------------
# 7. The database is unreachable
# ---------------------------------------------------------------------------


class TestDatabaseUnreachable(SenderTestCase):
    def test_one_fixed_line_and_exit_one(self):
        dead_api = closed_port()
        code, out, err = self.run_sender(SUPABASE_URL=f"http://127.0.0.1:{dead_api}")

        self.assertEqual(1, code)
        self.assertEqual("notify: database unreachable\n", out)
        self.assertEqual("", err)
        self.assert_no_canary(out, err)

    def test_an_http_error_from_the_claim_is_the_same_line(self):
        self.outbox.fail_claim = True
        code, out, err = self.run_sender()

        self.assertEqual(1, code)
        self.assertEqual("notify: database unreachable\n", out)
        self.assert_no_canary(out, err)


# ---------------------------------------------------------------------------
# 8. A missing environment value
# ---------------------------------------------------------------------------


class TestMissingConfiguration(SenderTestCase):
    def test_missing_service_key_exits_two_and_names_only_the_variable(self):
        code, out, err = self.run_sender(SUPABASE_SERVICE_KEY=None)

        self.assertEqual(2, code)
        self.assertEqual("", out)
        self.assertIn("SUPABASE_SERVICE_KEY", err)
        self.assertEqual(1, len(err.strip().splitlines()), f"want one line, got {err!r}")
        self.assertEqual(0, self.outbox.claims)


# ---------------------------------------------------------------------------
# 9. SMTP_SECURITY=none is for a local host only
# ---------------------------------------------------------------------------


class TestRefusesInsecureRemoteSMTP(SenderTestCase):
    def test_none_with_a_non_local_host_refuses_to_start(self):
        code, out, err = self.run_sender(SMTP_HOST="smtp.example.com")

        self.assertEqual(2, code)
        self.assertEqual("", out)
        self.assertIn("SMTP_SECURITY", err)
        self.assertEqual(0, self.outbox.claims, "it claimed rows before refusing")
        self.assertEqual(0, self.smtp.connections)


# ---------------------------------------------------------------------------
# 10. in_app is delivered with no transport
# ---------------------------------------------------------------------------


class TestInAppOnly(SenderTestCase):
    def test_in_app_is_delivered_with_no_smtp_and_no_hermes(self):
        self.outbox.add_staff(
            4, login_email="renata.coyle@example.test", telegram_id=CANARY_TELEGRAM_ID
        )
        self.outbox.add_preference(4, "spray.record.due", ["in_app"])
        self.outbox.add_row("spray.record.due", 4)

        code, out, err = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out))
        self.assertEqual(0, self.smtp.connections)
        self.assertFalse((self.hermes_log / "argv.log").exists(), "hermes was called")
        self.assertEqual(["in_app"], self.outbox.finishes[0]["delivered"])
        self.assertEqual("sent", self.outbox.row("row-0001")["status"])


# ---------------------------------------------------------------------------
# 10b. Date and Message-ID headers (wpa-mail requires both)
# ---------------------------------------------------------------------------


class TestRequiredHeaders(SenderTestCase):
    def test_every_message_carries_a_real_date_and_a_message_id(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row("spray.record.due", 1, payload={"subject": "Headers"})

        code, out, err = self.run_sender()
        self.assertEqual(0, code)
        message = email.message_from_string(self.smtp.messages()[0])

        date_header = message["Date"]
        self.assertIsNotNone(date_header, "no Date header")
        parsed = email.utils.parsedate_to_datetime(date_header)
        self.assertGreater(parsed.year, 2000, "Date is the epoch, not a real send time")
        self.assertIsNotNone(parsed.tzinfo, "Date carries no time zone")

        message_id = message["Message-ID"]
        self.assertIsNotNone(message_id, "no Message-ID header")
        self.assertRegex(message_id, r"^<[^<>@\s]+@[^<>@\s]+>$")
        self.assert_no_canary(out, err)


# ---------------------------------------------------------------------------
# 11. Subjects: a newline and a quote survive, a header injection does not
# ---------------------------------------------------------------------------


class TestSubjectHandling(SenderTestCase):
    def test_a_quote_and_a_line_break_in_the_subject_arrive_intact(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row(
            "spray.record.due", 1, payload={"subject": 'The "greens" report\nsecond line'}
        )

        code, out, err = self.run_sender()
        self.assertEqual(0, code)
        raw = self.smtp.messages()[0]
        message = email.message_from_string(raw)
        subject = message["Subject"]
        self.assertIn('The "greens" report', subject)
        self.assertIn("second line", subject)
        self.assertIsNone(message["Bcc"])
        self.assert_no_canary(out, err)

    def test_a_line_break_followed_by_bcc_does_not_add_a_header(self):
        self.outbox.add_staff(1, login_email="dale.prenner@example.test")
        self.outbox.add_row(
            "spray.record.due",
            1,
            payload={"subject": f"Quarterly report\r\nBcc: {CANARY_SUBJECT_BCC}"},
        )

        code, out, err = self.run_sender()
        self.assertEqual(0, code)
        raw = self.smtp.messages()[0]
        message = email.message_from_string(raw)
        self.assertIsNone(message["Bcc"], "a Bcc header was injected")
        self.assertEqual([], message.get_all("Bcc") or [])
        rcpt_lines = [value for kind, value in self.smtp.records if kind == "rcpt_to"]
        self.assertEqual(1, len(rcpt_lines), "want exactly one recipient")
        self.assertNotIn(CANARY_SUBJECT_BCC, rcpt_lines[0])
        self.assertIn("dale.prenner@example.test", rcpt_lines[0])
        self.assertIn("Quarterly report", message["Subject"])
        self.assertEqual(1, len(self.smtp.messages()))
        self.assert_no_canary(out, err)


# ---------------------------------------------------------------------------
# 12. No address on file, and a Telegram failure
# ---------------------------------------------------------------------------


class TestNoAddress(SenderTestCase):
    def test_a_row_with_no_email_address_fails_with_no_address(self):
        self.outbox.add_staff(5, email=None, login_email=None)
        self.outbox.add_row("spray.record.due", 5)

        code, out, err = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(1, len(self.sent_lines(out)))
        self.assertIn("no_address", self.sent_lines(out)[0])
        self.assertEqual(0, self.smtp.connections)
        self.assertEqual([], self.outbox.finishes[0]["delivered"])
        self.assert_no_canary(out, err)

    def test_a_telegram_failure_with_email_delivered_retries_only_telegram(self):
        self.outbox.add_staff(
            6, login_email="priya.ashdown@example.test", telegram_id=CANARY_TELEGRAM_ID
        )
        self.outbox.add_preference(6, "spray.record.due", ["email", "telegram"])
        self.outbox.add_row("spray.record.due", 6)

        (self.hermes_log / "fail").write_text("")

        code, out, err = self.run_sender()

        self.assertEqual(0, code)
        self.assertIn("telegram_error", self.sent_lines(out)[0])
        self.assertEqual(["email"], self.outbox.finishes[0]["delivered"])
        self.assertEqual(1, len(self.smtp.messages()))

        (self.hermes_log / "fail").unlink()
        self.outbox.row("row-0001")["next_attempt_at"] = time.time() - 1
        code, out2, err2 = self.run_sender()

        self.assertEqual(0, code)
        self.assertEqual(["sent row-0001 spray.record.due"], self.sent_lines(out2))
        self.assertEqual(1, len(self.smtp.messages()), "email was sent a second time")
        self.assert_no_canary(out, err, out2, err2)


if __name__ == "__main__":
    unittest.main()
