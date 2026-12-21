# Night Shift demo guide

Record only work that actually happened. Keep API keys, account pages, raw agent memory, private test files and terminal history off screen.

| Time | Show |
| --- | --- |
| 0:00–0:20 | Open the calendar fixture. Explain why a developer in a different timezone sees a failure. |
| 0:20–0:50 | Show a real Tirion build session, review its proposed diff, then run the checks. Disclose other coding tools. |
| 0:50–1:15 | Show Scout ranking observed failures, then Doctor receiving new replay data in the Omega workflow. |
| 1:15–1:50 | Run `npm run unplug`. Show the SIGKILL, persisted checkpoint, resumed process and unique-trial assertion. This short example uses scripted responses. |
| 1:50–2:20 | Use the actual overnight log. Compare timestamps, test results and model responses across the full six-hour period. Explain outages or interruptions. |
| 2:20–2:50 | Show the morning report, proposed fix and reproduction command. Show the real main-branch SonarQube Cloud gate. |
| 2:50–3:00 | State what still needs human review. |

## Evidence

The supervised demo can be repeated with `npm run unplug`. For the unattended run, launch a fresh ID and do not intervene. Choose an authorized project or example and leave enough time for slow responses. The event log is a JSON object per line. A completed shift has a start and finish, with real trials, model activity and checkpoints between them.

Inspect a finished log locally from the project root. Replace `tonight` with the actual run ID.

```bash
node --input-type=module - runs/tonight/steps.jsonl <<'JS'
import { readFileSync } from 'node:fs';
const lines = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(JSON.parse);
const events = name => lines.filter(row => row.event === name);
const start = events('shift.start')[0];
const finish = events('shift.done').at(-1);
console.table({
  mode: start.mode,
  started: start.at,
  finished: finish?.at ?? 'incomplete',
  rounds: events('round.done').length,
  trials: events('test.finish').length,
  replies: events('model.reply').length,
  retries: events('round.error').length,
  resumes: events('shift.resume').length
});
JS
```

Review the complete event log for sensitive names before sharing. Keep all other run artifacts private. A successful local check, a short live run or a simulated clock cannot establish six unattended hours or a cloud quality gate.
