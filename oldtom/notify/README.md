# Notification sender

`send_notifications.py` drains the TurfSheet notification outbox, once per run.
It is standard library only, Python 3.11 or newer, and it never touches a table:
it calls `turfsheet.claim_notifications` and `turfsheet.finish_notification`
over PostgREST, and both are granted to `service_role` only.

## Environment

Names only. Values live in the Tom profile's `.env` and in Vaultwarden, never
here and never in git.

| Name | What it is |
|---|---|
| `SUPABASE_URL` | the project URL |
| `SUPABASE_SERVICE_KEY` | the service role key |
| `SMTP_HOST` | relay host |
| `SMTP_PORT` | relay port, default 587 |
| `SMTP_USERNAME` | relay login, and the default From |
| `SMTP_PASSWORD` | relay password |
| `SMTP_FROM` | From address, default `SMTP_USERNAME` |
| `SMTP_SECURITY` | `starttls` (default) or `none` |
| `NOTIFY_ALLOWED_RECIPIENTS` | optional comma list of addresses that may receive mail |

The script reads the process environment first and then fills gaps from
`$HERMES_HOME/.env`, else `~/.hermes/.env`, without overriding a real value. It
prints no value from any of these names.

`SMTP_SECURITY=none` is refused unless `SMTP_HOST` is `127.0.0.1`, `localhost`
or `::1`. That is the test path only: a fake SMTP server in the tests.

`NOTIFY_ALLOWED_RECIPIENTS` is the safety switch. When it is set, any address
that is not on it is refused for that row with the reason `recipient_not_allowed`
and no SMTP connection is made for it. Use it while proving delivery, so only a
named address can receive mail.

## Install into a profile

```bash
oldtom/notify/install.sh <profile-name> [--hermes-home <dir>] [--dry-run]
```

It copies this script to
`<hermes-home>/profiles/<profile>/scripts/send_notifications.py` with mode 700,
then registers the job, unless one of that name is already there:

```bash
hermes -p <profile> cron create "* * * * *" --no-agent --script send_notifications.py --name notify-outbox --deliver local
```

It refuses the profile name `default`. `--hermes-home` defaults to
`$HERMES_HOME` if set, else `~/.hermes`. `--dry-run` prints both actions and
changes nothing.

What the flags really mean, read from `hermes cron create --help` and the Hermes
source on 2026-12-19:

- `--script` takes a **bare file name**, not a path. Hermes resolves it under
  `$HERMES_HOME/scripts/`, and the file must already exist there. An absolute
  path, `~`, or a traversal is refused.
- With `-p <profile>`, `$HERMES_HOME` is the profile directory, so the job runs
  `<hermes-home>/profiles/<profile>/scripts/send_notifications.py`. That is where
  this installer puts it.
- `--no-agent` makes the script the whole job: no model, no prompt. Its stdout is
  delivered verbatim, and empty stdout is silent.
- `--deliver local` keeps that output in the profile instead of sending it to a
  chat platform.

## Run once by hand

```bash
python3 send_notifications.py
```

There are no arguments. Use the profile's environment, or export the names above
in the shell first.

For Telegram, the script runs `hermes send -t telegram:<id> --file -` with the
message on stdin, so the text never appears in a process list. `--file -` is the
form that forces stdin. The sender needs `hermes` on PATH for that channel only.

## What it prints

Nothing at all when the outbox has no due row. Otherwise one line per row:

| Line | Meaning |
|---|---|
| `sent <id> <event_type>` | every channel owed for that row is delivered |
| `retry <id> <event_type> <reasons>` | something failed, the row is due again later |
| `failed <id> <event_type> <reasons>` | the fifth attempt failed, the row is closed |

`<reasons>` is one or more fixed codes, comma separated: `smtp_error`,
`telegram_error`, `no_address`, `recipient_not_allowed`, `timeout`. Never a raw
exception message.

Exit codes: `0` normally, `1` when the database cannot be reached or the claim
call returns an HTTP error (one line, `notify: database unreachable`), `2` when a
required setting is missing or refused (one line naming the variable).

Never printed: an address, a message body, a key, a password, a URL, a Telegram
id.

## Tests

```bash
python3 -m unittest oldtom/notify/test_send_notifications.py -v
```

Standard library, no network except 127.0.0.1. A fake PostgREST holds an
in-memory outbox whose claim and finish rules are copied from the SQL, a fake
SMTP server speaks enough of the protocol for `smtplib`, and a fake `hermes` on
PATH records its argv and stdin. The canaries in the test file are distinctive
strings for the service key, the SMTP password, a recipient address and a
Telegram id, and every scenario asserts that none of them appears in stdout or
stderr.

## A note on subjects

A subject is text, never a place for a header. Line breaks in a subject are
collapsed to single spaces before the message is built, so a subject containing
a line break followed by `Bcc:` stays one visible line and cannot add a header.
