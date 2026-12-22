#!/usr/bin/env bash
# A boot job owns one run ID. Only an explicit fresh launch can create a snapshot.
set -euo pipefail
umask 077
suite=${1:?Usage: npm run persistent -- SUITE ID [HOURS]}
id=${2:?Specify a unique run ID}
hours=${3:-6}
[[ "$id" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$ ]] || exit 2
[[ "$hours" =~ ^([1-9]|1[0-9]|2[0-4])$ ]] || exit 2
node=$(command -v node)
suite=$(realpath "$suite")
units="$HOME/.config/systemd/user"
root="$PWD"
prefix=""
if [[ -f /run/.toolboxenv && -f /run/.containerenv ]]; then
  box=$(sed -n 's/^name="\([^"]*\)"$/\1/p' /run/.containerenv)
  [[ "$box" =~ ^[a-zA-Z0-9_.-]+$ ]] || exit 2
  prefix="/usr/bin/toolbox run --container $box "
fi
for path in "$suite" "$root" "$node"; do
  [[ "$path" =~ ^/[a-zA-Z0-9./_\ -]+$ ]] || { echo "Unsupported systemd path" >&2; exit 2; }
done
[[ -d "$suite" && -f scripts/worker.sh ]] || exit 2
if [[ ! -f "runs/$id/state.json" ]]; then
  [[ -s "$HOME/.config/nightshift/token" || -n "$(grep -E '^TOKENROUTER_API_KEY=.+' .env 2>/dev/null || true)" ]] || { echo "Configure a persistent TokenRouter key first." >&2; exit 2; }
  mkdir -p runs
  mkdir "runs/$id"
  touch "runs/$id/launch.request"
fi
mkdir -p "$units"
for role in omega logbook; do
  if [[ $role == omega ]]; then
    command="/bin/bash scripts/worker.sh $id \"$suite\" \"$node\" $hours resume-only"
    dependency="Wants=nightshift-awake-$id.service"
  else
    command="\"$node\" scripts/logbook.mjs $id --follow"
    dependency="After=nightshift-omega-$id.service"
  fi
  cat > "$units/nightshift-$role-$id.service" <<UNIT
[Unit]
Description=Nightshift $role $id
$dependency
ConditionPathExists=$root/runs/$id
StartLimitIntervalSec=0
[Service]
WorkingDirectory=$root
UMask=0077
MemoryMax=2G
UnsetEnvironment=TOKENROUTER_API_KEY
Restart=on-failure
RestartSec=45s
ExecStart=$prefix$command
[Install]
WantedBy=default.target
UNIT
done
cat > "$units/nightshift-awake-$id.service" <<UNIT
[Unit]
Description=Keep Nightshift awake during $id
BindsTo=nightshift-omega-$id.service
After=nightshift-omega-$id.service
StartLimitIntervalSec=0
[Service]
Restart=on-failure
RestartSec=60s
ExecStart=/usr/bin/systemd-inhibit --what=idle:sleep --why=Nightshift-$id --mode=block /usr/bin/sleep infinity
UNIT
systemctl --user daemon-reload
systemctl --user enable --now "nightshift-omega-$id.service"
# Wait for the worker to create the initial state before starting the observer.
for ((i=0; i<30; i++)); do
  [[ -s "runs/$id/steps.jsonl" ]] && break
  sleep 1
done
systemctl --user enable --now "nightshift-logbook-$id.service"
loginctl show-user "$USER" -p Linger
echo "See runs/$id/process.md. To start before sign-in, enable user lingering on the host."
