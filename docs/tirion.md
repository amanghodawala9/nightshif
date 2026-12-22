# Tirion development record

Tirion CLI 0.5.0.983 ran two headless builds using the configured TokenRouter model. The completed sessions produced JavaScript source on stdout. No private transcript or credentials are required to inspect the resulting modules.

| Session | Input | Integrated source |
| --- | --- | --- |
| `sess_c6ed97c6b94ada1e` | [Crew specification](tirion-crew.txt) | [Agents, workflow, tools and memory](../app/team.mjs) |
| `sess_8917822e9965156e` | [Aggregation specification](tirion-prompt.txt) | [File verdicts and counts](../app/summary.mjs) |

The first provider attempt used an incompatible Responses option. Pinning the custom OpenAI-compatible profile to Chat Completions with `wire_api = "chat"` resolved it. Rate limits still occurred. See [Tirion's provider reference](https://www.tirioncode.com/reference/models/local-and-offline/).

## Repeat a build

Use a configured Tirion CLI from the project root. Capture the output outside the source tree and inspect it before adopting any changes.

```bash
mkdir -p runs/rebuild
tirion --access manual --prompt-permission-mode fail-on-ask \
  --prompt "$(cat docs/tirion-crew.txt)" > runs/rebuild/team.mjs
diff -u app/team.mjs runs/rebuild/team.mjs
```

Generated output may differ. The workflow event carries the checkpoint phase and next node IDs inside `event.checkpoint`. Check that failed checkpoints never replace a good one. Keep the trial receipt cache and idempotent tool annotations together. Run `npm run check` and `npm run unplug` after integrating changes.

Codex wrote the first prototype and supporting code and reviewed and integrated both generated modules. This record describes tool contributions. It cannot establish hackathon eligibility or replace a recorded demonstration.

For this workspace, a verified CLI installation and its sessions live under the ignored `.tirion/home` directory. To inspect the installed version, run `HOME="$PWD/.tirion/home" .tirion/home/.local/bin/tirion --version`. It uses a custom provider profile with an environment variable reference. Avoid displaying your environment or key when recording a demo. On other machines install and configure Tirion separately.

## Recorded handoff build · December 22

Tirion session `sess_2158fcae0e50dc3d` generated [the handoff counters](../scripts/handoff.mjs) from [this prompt](tirion-handoff.txt). The recorded CLI output included Markdown fences. Integration removed the fences, guarded the event map with Object.hasOwn, formatted the module and tested that a throttled request cannot inflate the reply count. The logbook uses those counters for the morning handoff. The video condenses the wait and shows excerpts of this build, a separate test run and the live dashboard.
