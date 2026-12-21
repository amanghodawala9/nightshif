#!/usr/bin/env bash
set -euo pipefail
suite=${1:?Usage: npm run overnight -- SUITE [ID] [HOURS]}
id=${2:-night-$(date +%Y%m%d)}
hours=${3:-8}
[[ "$hours" =~ ^([1-9]|1[0-9]|2[0-4])$ ]] || { echo 'Use 1–24 whole hours' >&2; exit 2; }
[[ "$id" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$ ]] || { echo 'Invalid ID' >&2; exit 2; }
[[ -d "$suite" ]] || { echo 'Missing suite' >&2; exit 2; }
if [[ ! -f .env && ! -s "$HOME/.config/nightshift/token" ]]; then
  echo 'Background mode needs a key in .env or ~/.config/nightshift/token.' >&2
  exit 2
fi
runner=(/bin/bash scripts/worker.sh "$id" "$(realpath "$suite")" "$(command -v node)" "$hours")
if [[ -f /run/.toolboxenv && -f /run/.containerenv ]]; then
  container=$(sed -n 's/^name="\([^"]*\)"$/\1/p' /run/.containerenv)
  runner=(/usr/bin/toolbox run --container "$container" "${runner[@]}")
fi
systemd-run --user --collect --unit="nightshift-omega-$id" --working-directory="$PWD" \
  --property=Restart=on-failure --property=RestartSec=20s --property=StartLimitBurst=4 \
  --property=StartLimitIntervalSec=300 --property=UMask=0077 --property=MemoryMax=2G \
  --property=UnsetEnvironment=TOKENROUTER_API_KEY \
  /usr/bin/systemd-inhibit --what=idle:sleep --why="Nightshift Omega" --mode=block "${runner[@]}"
echo "Log: $PWD/runs/$id/steps.jsonl"
