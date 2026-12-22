# Night Shift submission notes

[Public repository](https://github.com/amanghodawala9/nightshif) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=amanghodawala9_nightshif&branch=main) · [Run evidence](../runs/README.md) · [Build record](tirion.md)

## What chore do the agents handle?

We investigate Node.js tests that fail on one machine and pass on another. Scout samples a read-only checkout suite twice in each of three timezones. It uses recent Omega memory to rotate suspects. Its hypothesis and file ID go to a replay tool that runs four more trials. Doctor gets those outcomes, a source excerpt and the observed verdict. It proposes a small fix and regression checks for a developer to review. The team never silently rewrites a test to make it green.

Tirion generated the workflow, the per-file summary and the handoff counters during development. At runtime, Omega coordinates two agents using live TokenRouter requests. GitHub Actions runs lint, tests and SonarQube on main. The worker records the latest main-branch gate after each round. A failed gate prompts human review in the next Scout handoff. That gate does not certify uncommitted suggestions.

Omega journals the workflow and stores successful checkpoints. When we killed the separate demo worker during replay, a new process reopened its checkpoint and reused the first replay receipt. Scout ran once and all sixteen completed trials were unique. Persistent user services now relaunch unfinished jobs after a reboot and exclude restart gaps from the required duration.

## Morning report

Open the [run folder](../runs/README.md). The report separates inconsistent outcomes under identical conditions from timezone differences, seed-dependent behavior and skips. It includes the selected evidence and reproduction commands. The first live diagnosis correctly identified shared state but reversed the failing seed. A separate check caught that mistake. No production change was applied.

## Tirion feedback draft

The most useful part was giving Tirion a specific interface and getting back a small module we could review and test. Its workflow connected the survey, Scout, replay and Doctor. The headless CLI made it possible to capture the prompt and output for the handoff helper. We had to switch the custom provider to Chat Completions, correct checkpoint field access during integration and strip Markdown fences from a code-only reply. I would like an early provider compatibility check, a source-only output mode that enforces the requested format and a quick validation step against the installed Omega types.

## Omega feedback draft

Omega made the handoff explicit. We could see the saved next node after the kill, resume at replay and count exactly which trials ran. Recent memory also gave Scout a reason to investigate a different suspect. The tricky part was knowing which checkpoint was safe to restore after a provider error. We had to retain the last good checkpoint and add separate receipts for tool side effects. An example combining rate limits, a crash halfway through a tool and a host reboot would help. A built-in view of retry history and uncommitted side effects would make the morning report easier to audit.

## Tool disclosure

Tirion wrote the team and reporting modules listed in the [build record](tirion.md). Codex prototyped and integrated the project, wrote the harness, scheduling, boot recovery, tests and CI, and prepared the documentation and demo. DeepSeek through TokenRouter powered Tirion and the live agents. Piper synthesized the narration. The video uses edited recordings of terminal output and the local dashboard. The interrupt demonstration uses scripted replies and real Node processes. The six-hour investigation has its own log.
