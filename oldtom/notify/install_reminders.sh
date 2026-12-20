#!/usr/bin/env bash
#
# install_reminders.sh <profile>
#
# Installs the no-agent license-reminder caller into a Hermes profile and
# registers it as cron job 'license-reminders' at 06:30 America/Boise,
# in the pattern of notify-outbox:
#
#   hermes -p <profile> cron create "30 6 * * *" \
#       --no-agent --script call_license_reminders.py \
#       --name license-reminders --timezone America/Boise --deliver local
#
# Refuses 'default'. Idempotent: if a job named license-reminders already
# exists for the profile, nothing is changed. The script file is copied to the
# profile's own scripts folder (mode 700); Hermes resolves --script bare names
# under $HERMES_HOME/scripts/, which with -p <profile> is that profile's
# scripts folder.
#
# Usage: bash oldtom/notify/install_reminders.sh tom-demo

set -euo pipefail

if [ "$#" -ne 1 ]; then
    echo "usage: bash $0 <profile>" >&2
    exit 2
fi

PROFILE="$1"
if [ "$PROFILE" = "default" ]; then
    echo "refusing profile default" >&2
    exit 2
fi

HERMES_HOME="${HERMES_HOME:-$HOME/.hermes}"
SCRIPT_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/call_license_reminders.py"
SCRIPT_DST="$HERMES_HOME/profiles/$PROFILE/scripts/call_license_reminders.py"

mkdir -p "$(dirname "$SCRIPT_DST")"
cp "$SCRIPT_SRC" "$SCRIPT_DST"
chmod 700 "$SCRIPT_DST"

if hermes -p "$PROFILE" cron list 2>/dev/null | grep -q 'license-reminders'; then
    echo "cron job license-reminders already registered for profile $PROFILE"
else
    hermes -p "$PROFILE" cron create "30 6 * * *" \
        --no-agent --script call_license_reminders.py \
        --name license-reminders --timezone America/Boise --deliver local
    echo "cron job license-reminders registered for profile $PROFILE at 06:30 America/Boise"
fi
