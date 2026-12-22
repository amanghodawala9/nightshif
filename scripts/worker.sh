#!/usr/bin/env bash
set -euo pipefail
id=$1
suite=$2
node=$3
state="runs/$id/state.json"
if [[ -f "$state" ]]; then
  # A blocked job needs attention. Never reset its retry counter unattended.
  "$node" -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1]));if(s.status!=="active")process.exit(1)' "$state" || exit 0
  exec "$node" --env-file-if-exists=.env app/cli.mjs --resume "$id"
fi
if [[ ${5:-} == resume-only && ! -f "runs/$id/launch.request" ]]; then
  exit 0
fi
exec "$node" --env-file-if-exists=.env app/cli.mjs --night --hours "${4:-8}" --suite "$suite" --id "$id"
