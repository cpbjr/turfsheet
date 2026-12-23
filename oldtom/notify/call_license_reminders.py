#!/usr/bin/env python3
"""Call turfsheet.create_license_reminders() on a course database.

No-agent cron job for the demo Tom: at 06:30 America/Boise it queues the
license-expiry reminders that are due (180, 90, 30, 7 days out) to the license
holder and to every Superintendent. The notify-outbox cron, already running
every minute on the demo Tom, delivers what it queues -- email default,
Telegram, in-app -- and the allowlist decides who actually receives mail.

Prints 'queued: N' or 'nothing due'. Exit 0 success, 1 failure, 2 missing
config. Prints no secrets.
"""
import json
import os
import sys
import urllib.error
import urllib.request

ENV_FILES = (
    os.path.expanduser("~/.hermes/profiles/tom-demo/.env"),
    os.path.expanduser("~/.hermes/.env"),
)


def load_config():
    config = {}
    for path in ENV_FILES:
        if not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8") as handle:
                for line in handle:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    key, _, value = line.partition("=")
                    config.setdefault(key.strip(), value.strip().strip('"'))
        except OSError:
            continue
    config["SUPABASE_URL"] = os.environ.get("SUPABASE_URL") or config.get("SUPABASE_URL")
    config["SUPABASE_SERVICE_KEY"] = (
        os.environ.get("SUPABASE_SERVICE_KEY") or config.get("SUPABASE_SERVICE_KEY")
    )
    missing = [key for key in ("SUPABASE_URL", "SUPABASE_SERVICE_KEY") if not config.get(key)]
    if missing:
        print(f"call_license_reminders: missing config: {', '.join(missing)}", file=sys.stderr)
        sys.exit(2)
    return config


def main():
    config = load_config()
    url = config["SUPABASE_URL"].rstrip("/") + "/rest/v1/rpc/create_license_reminders"
    body = b"{}"
    headers = {
        "apikey": config["SUPABASE_SERVICE_KEY"],
        "Authorization": "Bearer " + config["SUPABASE_SERVICE_KEY"],
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read().decode("utf-8").strip()
    except urllib.error.HTTPError as exc:
        print(f"call_license_reminders: HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')[:200]}", file=sys.stderr)
        sys.exit(1)
    except urllib.error.URLError as exc:
        print(f"call_license_reminders: {exc}", file=sys.stderr)
        sys.exit(1)
    try:
        count = int(text)
    except ValueError:
        print(f"call_license_reminders: unexpected response: {text[:120]}", file=sys.stderr)
        sys.exit(1)
    if count:
        print(f"queued: {count}")
    else:
        print("nothing due")


if __name__ == "__main__":
    main()
