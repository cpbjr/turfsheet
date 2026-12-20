#!/usr/bin/env bash
#
# Install the notification sender into one Hermes profile and register its cron
# job.
#
#   oldtom/notify/install.sh <profile-name> [--hermes-home <dir>] [--dry-run]
#
# What it does, in order:
#   1. copies send_notifications.py to
#      <hermes-home>/profiles/<profile>/scripts/send_notifications.py, mode 700
#   2. registers  hermes -p <profile> cron create "* * * * *" --no-agent
#      --script send_notifications.py --name notify-outbox --deliver local,
#      unless a job of that name already exists (so a second run is a no-op)
#
# It refuses the profile name 'default'. Old Tom's profile is not this card's
# business, and a job that writes notification rows belongs to exactly one
# named profile.
#
# `--script` takes a bare file name, not a path: Hermes resolves it under
# $HERMES_HOME/scripts/, and with -p <profile> that is the profile's own
# scripts folder. Absolute paths and ~ are refused by hermes itself.
#
# --dry-run prints the two actions and changes nothing.
#
# hermes-home defaults to $HERMES_HOME when that is set, else ~/.hermes.
#
# Exit codes: 0 done or would be done, 1 usage error, 2 nothing to install,
# 3 the cron call failed.

set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="$SELF_DIR/send_notifications.py"
JOB_NAME="notify-outbox"
SCHEDULE="* * * * *"

say() { printf '%s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit "${2:-2}"; }

PROFILE=""
HERMES_HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"
DRY_RUN=0

usage() {
  sed -n '3,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --hermes-home)
      [ "$#" -ge 2 ] || die "--hermes-home needs a directory" 1
      HERMES_HOME_DIR="$2"
      shift 2
      ;;
    --hermes-home=*)
      HERMES_HOME_DIR="${1#--hermes-home=}"
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      die "unknown option $1" 1
      ;;
    *)
      [ -z "$PROFILE" ] || die "only one profile name, got '$PROFILE' and '$1'" 1
      PROFILE="$1"
      shift
      ;;
  esac
done

[ -n "$PROFILE" ] || die "a profile name is required: install.sh <profile-name> [--hermes-home <dir>] [--dry-run]" 1
[ "$PROFILE" != "default" ] || die "refusing the profile 'default': pick the named profile this sender belongs to" 1
case "$PROFILE" in
  */*|.|..) die "the profile name must be a single directory name, got '$PROFILE'" 1 ;;
esac

[ -f "$SOURCE" ] || die "missing $SOURCE"

HERMES_HOME_DIR="${HERMES_HOME_DIR%/}"
PROFILE_DIR="$HERMES_HOME_DIR/profiles/$PROFILE"
TARGET_DIR="$PROFILE_DIR/scripts"
TARGET="$TARGET_DIR/send_notifications.py"

[ -d "$PROFILE_DIR" ] || die "no Hermes profile at $PROFILE_DIR (create the profile first)" 2

if [ "$DRY_RUN" -eq 1 ]; then
  say "dry run, nothing will change"
  say "  1. copy $SOURCE"
  say "     to   $TARGET (mode 700)"
  say "  2. register the job, unless $JOB_NAME already exists:"
  say "     hermes -p $PROFILE cron create \"$SCHEDULE\" --no-agent --script send_notifications.py --name $JOB_NAME --deliver local"
  exit 0
fi

install -d -m 700 "$TARGET_DIR"
install -m 700 "$SOURCE" "$TARGET"
say "installed $TARGET (mode 700)"

if ! command -v hermes >/dev/null 2>&1; then
  die "the hermes command is not on PATH, so the cron job was not registered" 3
fi

if hermes -p "$PROFILE" cron list --all 2>/dev/null | grep -Fq -- "$JOB_NAME"; then
  say "job $JOB_NAME already exists for $PROFILE, not adding a second one"
else
  hermes -p "$PROFILE" cron create "$SCHEDULE" \
    --no-agent \
    --script send_notifications.py \
    --name "$JOB_NAME" \
    --deliver local \
    || die "hermes cron create failed for $PROFILE" 3
  say "registered $JOB_NAME for $PROFILE: $SCHEDULE, no agent, deliver local"
fi

say ""
say "the job runs send_notifications.py once a minute with no agent."
say "the profile's environment needs SUPABASE_URL, SUPABASE_SERVICE_KEY, SMTP_HOST,"
say "SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM and SMTP_SECURITY."
say "set NOTIFY_ALLOWED_RECIPIENTS while testing, so only a named address may receive mail."
