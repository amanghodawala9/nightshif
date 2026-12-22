# Nightshift · Flake Hunter

**Which test only fails sometimes, and how do I reproduce it?** Nightshift runs a snapshot of a Node.js test suite throughout the night. In the morning you get failure counts, the conditions that reproduced each issue, and a suggested fix to review. Your original files stay unchanged.

In the included example, a UTC invoice test passes in Kolkata and fails in Los Angeles. The input is just after midnight UTC. A local calendar lookup returns November 30 instead of December 1. Nightshift distinguishes a repeatable timezone difference from a failure that comes and goes under the same conditions.

[Run evidence and morning report](runs/README.md) · [Agent handoff and feedback](docs/submission.md) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=amanghodawala9_nightshif&branch=main)

## Try it in under a minute

Use Linux with Node.js 22.18 or later, npm, Bubblewrap (`/usr/bin/bwrap`), util-linux (`/usr/bin/prlimit`) and enabled unprivileged user namespaces. On Debian or Ubuntu install the `bubblewrap` and `util-linux` packages. Use a Linux host that permits Bubblewrap. A disabled sandbox stops the job.

```bash
npm ci --ignore-scripts
npm run demo
npm run unplug
npm run check
```

The first two demos run real Node tests with scripted model replies and need no API key. The second kills its own child with SIGKILL during a replay. It starts a new process from disk, then checks that all 16 completed trials are unique and Scout ran once. Open the printed `runs/<id>/index.html` in a browser.

[Preview the morning report](docs/morning-report.png) · [Record the restart demo](docs/demo.md) · [Tirion build notes](docs/tirion.md)

## Run live with TokenRouter

[Run the six-hour checkout investigation and document each round](docs/six-hour.md)

Copy [.env.example](.env.example) to `.env`, restrict its permissions with `chmod 600 .env`, and set `TOKENROUTER_API_KEY` and a compatible `TOKENROUTER_MODEL`. An existing owner-only `~/.config/nightshift/token` also works. No key is stored in this repository. Rotate any credential previously shared in a chat before running unattended.

```bash
# One live round on the included sample
npm start -- --suite examples/unstable --id first-live

# Six-hour investigation with persistent Linux user services.
# Enable this on the host for automatic startup before login.
loginctl enable-linger "$USER"
npm run persistent -- examples/six-hour tonight 6

# Follow the timestamped event stream
tail -f runs/tonight/steps.jsonl
```

Replace `examples/unstable` with a folder you have permission to process. Use a **new ID** for each shift. A matching existing ID in the background launcher reuses the saved job and snapshot. An already completed or blocked ID exits without starting more work.

The persistent launcher creates boot-enabled worker and logbook services. Lingering starts your user services before login and applies to your whole user account. The worker resumes saved progress after a reboot and excludes restart gaps. Keep the computer powered and online. See [recovery checks and cleanup](docs/recovery.md). The older `npm run overnight` command uses a temporary service for one login session.

To deliberately stop and later resume the same persistent job, run these separately.

```bash
systemctl --user disable --now nightshift-omega-tonight nightshift-logbook-tonight
npm run persistent -- examples/six-hour tonight 6
```

For a foreground run with explicit timing, use `npm start -- --id watch --suite examples/unstable --hours 8 --minutes 15`. The first round begins immediately. The last starts at or after the requested duration, then finishes normally. An uninterrupted eight-hour shift at the default cadence normally has 33 rounds and 66 model turns before retries. Paid models can incur charges. Set your provider quota accordingly. A clock gap alone does not prove continuous work.

To schedule a new shift each evening, run `npm run overnight -- /absolute/path/to/suite` from the project directory at the desired time with your user scheduler. The default background ID includes the local date. No timer is installed automatically. For external polling, add `--tick` to a foreground launch, then invoke `npm start -- --resume watch --tick` periodically. Each invocation processes at most one due round or retry.

## Input and data boundaries

* Select a self-contained directory with 1–40 files matching `*.test.js`, `*.spec.js`, or the equivalent `.mjs` and `.cjs` names. Include any local helpers it imports. Nightshift copies JS modules and package.json files up to 8 MB total. Hidden files, symlinks, dependencies, coverage and run folders are skipped. Use Node's built-in test runner. External packages, TypeScript builds, arbitrary project commands and network services are outside this version's scope.
* Each test runs in a fresh network-isolated process with a read-only suite, temporary storage, a minimal environment, a 25-second timeout and a bounded output buffer. Test scripts receive `TZ` and `NIGHTSHIFT_SEED`. The seed only affects tests that read it. Select trusted code and inspect suggestions before applying them.
* Live mode sends file names, diagnostic excerpts, up to 5,000 characters of the selected file and recent findings to TokenRouter. Remove sensitive content first. Keep `.env` and `runs/` private. The latter contains source snapshots, model text, Omega memory and its local key. Share only a reviewed copy of the event log.
* Counts describe **test file executions**, not individual assertions. An all-skipped file is recorded separately. A consistent failure might be a missing dependency. A passing sample cannot prove a test is deterministic.

## How the agents cooperate

1. Omega runs every test file twice in UTC, Los Angeles and Kolkata using the same seed per round. Repeated outcomes under identical conditions provide the baseline.
2. **Scout** compares the results and recent Omega memory, ranks suspects and names a file ID and hypothesis. The runner restricts its choice to observed failures if any exist. Otherwise it selects a control.
3. The replay tool repeats the failing profile twice and runs two controls. **Doctor** receives the hypothesis, recorded outcomes and actual source excerpt. It proposes a small code change and a regression check. The measured verdict comes from test results. Neither model receives shell access.
4. The report combines all rounds. Within-profile variation is marked intermittent, changes between profiles are marked profile-sensitive, and changes observed only across rounds are reported separately. No code is merged or pushed.

The team uses the three published Future AGI npm packages. The SDK defines the agents. Core supplies the workflow, model provider, durable tool journal, checkpoint events and schedule calculations. The file-backed memory store shares findings across rounds. See [Omega cookbook 39](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow) and [cookbook 41](https://github.com/future-agi/omega/tree/main/examples/cookbook/41-nightly-scheduled-agent).

The runner atomically replaces its last successful checkpoint after each step. A restarted worker resumes the graph with that checkpoint. Individual trial receipts also survive a crash inside a tool. An interrupted model request or incomplete test can repeat. A SQLite lock prevents concurrent workers. Keep the same code and dependency versions while a shift is in progress. Only completed rounds advance the schedule.

HTTP throttling and temporary server failures trigger backoff during the shift. Permanent API errors block the run. Repeated failures outside the shift or without a transient status stop after eight attempts. Inspect the log and use `--resume` after correcting the cause.

## Morning handoff

| File inside runs/&lt;id&gt;/ | Contents |
| --- | --- |
| `index.html` | Local dashboard with totals, latest investigation and recovery events |
| `report.md` | All agent findings and reproduction commands |
| `steps.jsonl` | UTC timestamps for tests, workflow steps, model calls, retries and checkpoints |
| `round-*.json`, `trials/` | Raw observations and replay evidence |
| `state.json`, `journal-*.jsonl`, `history.json` | Private recovery data and shared memory |

## Quality and competition evidence

`npm run check` runs SonarJS recommended rules and Node tests with LCOV. [GitHub Actions](.github/workflows/quality.yml) runs these checks on pushes to main and pull requests, then [waits for the SonarQube Cloud gate](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/analysis-parameters/parameters-not-settable-in-ui). Import the GitHub project into SonarQube Cloud EU, choose CI analysis, disable automatic analysis for that project, and configure GitHub repository variables `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY` and secret `SONAR_TOKEN`. Missing settings fail CI. Require this job in branch protection before merging.

Locally, `SONAR_PROJECT_KEY` enables the latest default-branch gate snapshot, with an optional read token. A failed snapshot is supplied to Scout on the next round. A status of unconfigured or unavailable provides no gate evidence. Proposed fixes have not been applied or scanned.

## AI tools and contributions

The live agents and Tirion used DeepSeek via TokenRouter. Piper generated the demo narration. Tirion also generated the [morning report counters](scripts/handoff.mjs).

Tirion CLI 0.5.0.983 generated the [Omega team](app/team.mjs), including the agent instructions, workflow, memory and replay tools, and the [cross-round summary](app/summary.mjs). See the [team prompt](docs/tirion-crew.txt) and [summary prompt](docs/tirion-prompt.txt). Codex designed and prototyped the project, wrote the harness, provider, scheduling, reports, tests and CI, and integrated Tirion's modules. Integration included correcting the nested Omega checkpoint fields and converting the summary to ES modules. The demo guide is [here](docs/demo.md). See [the hackathon requirements](https://www.wemakedevs.org/hackathons/nightshift) before submitting. They require Tirion as the primary coding tool. Keep a truthful development record and record the Tirion session. A public GitHub project, passing main-branch gate, genuine six-hour unattended log, short demo including the interruption and feedback form are separate submission evidence. A scripted demo does not qualify as the overnight log.

The original Python project remains available separately. See [its instructions](docs/python-runner.md).
