# Nightshift

Nightshift runs a goal as a sequence of small, recoverable tasks. It can read project files, write code and documents, run Python checks, fix failures and produce a morning report. Each job gets its own directory. The original files stay where you left them.

## Launch from this directory

This installation already has a Python environment and TokenRouter key. Give each run a unique ID. For example, this command starts a job immediately and gives it up to eight hours.

```bash
uv run nightshift run "Build a Python CLI for tracking tasks. Support add, complete, list and export. Write a README and a test script covering valid and invalid inputs. Use only the standard library and temporary storage for tests." \
  --id tracker --require tasks.py --require README.md --test check.py \
  --hours 8 --background --keep-awake
```

The terminal can close once the service starts. Keep the machine plugged in, online and signed in. Locking the screen is fine. The optional sleep inhibitor is released when the job exits. Lid closure, explicit suspend, shutdown or system policy can still interrupt work. No nightly schedule is installed.

Use `--input path/to/folder` for existing files. Give it a dedicated folder of shareable UTF-8 text, source files and data. Nightshift copies supported files into the job before starting. File names, excerpts, goals and tool results can go to TokenRouter. Exclude secrets and private material yourself. Hidden files, common build directories and unsupported formats are skipped. The workspace allows up to 500 files, 256,000 bytes per file and 8 MB total.

### Require a known result

For a reproducible small job, the included input folder contains five assertions. Nightshift protects a pre-existing `--test` file from edits and reruns it before final review. If the file is absent at startup the model must create it. A supplied check gives you stronger evidence.

```bash
uv run nightshift run 'Write duration.py with duration(seconds) for non-negative integers. Convert 3661 to "1h 1m 1s". Omit zero units except for 0, which returns "0s".' \
  --id duration --input examples/acceptance --require duration.py --test check.py \
  --background --keep-awake
```

## Monitor and resume

```bash
uv run nightshift list
uv run nightshift status tracker --watch
uv run nightshift pause tracker
uv run nightshift resume tracker --background --keep-awake
```

Ctrl+C exits the status viewer. A requested pause waits for the current operation, potentially up to 180 seconds. Check status before resuming. After a deadline or request limit, explicitly renew the budget as needed.

```bash
uv run nightshift resume tracker --hours 4 --add-calls 240 --background --keep-awake
```

* `.nightshift/tracker/index.html` is a local dashboard. Open it in a browser. Active jobs refresh every 20 seconds. If updates stop, use `status` to check the worker lock.
* `.nightshift/tracker/report.md` records the plan, latest checks, results and remaining work.
* `.nightshift/tracker/work/` contains the deliverables. Review them before using or executing them outside the sandbox.
* `.nightshift/tracker/state.db` stores the latest checkpoint and an event history, including usage counts. Keep it private. `status tracker --json` provides a machine-readable snapshot.
* `journalctl --user -u nightshift-tracker` shows service diagnostics. Unexpected failures trigger a restart after 15 seconds, limited to four starts per five minutes. After logout or reboot, use `resume`. Time offline counts toward the deadline.

## Operating limits

The defaults are eight wall-clock hours, 480 API attempts including retries, and at least 60 seconds between request starts. Set `--hours`, `--max-calls` and `--interval` at launch. A finished job stops immediately. For a hard monetary limit, use a provider quota. Reported token totals can omit interrupted calls. The runner never silently switches models.

Nightshift uses LangChain's ChatOpenAI client with [TokenRouter Chat Completions](https://www.tokenrouter.com/blog/is-there-an-openai-compatible-api-gateway/). A [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) graph routes each turn through planning, work, verification and review. SQLite commits the request count before sending and the action before execution. An interrupted request may have to be sent again. File writes use atomic replacement. Model context carries recent actions, milestone summaries, working notes and a file inventory.

Temporary network errors, rate limits and server errors trigger backoff. Repeated unproductive actions trigger replanning. Persistent stalls, six consecutive invalid outputs, eight failed verification or review rounds, missing capabilities and permanent API errors can stop a job early. Inspect the report, fix the cause and resume. Avoid editing a running workspace.

Python scripts run through Linux Bubblewrap with a read-only workspace, temporary storage, a clean environment, no network and a 30-second timeout. Use the standard library. The agent has no general host shell, browser, package installation, source-control publishing or external messaging tools. It checks required files, Python syntax and JSON and runs the specified acceptance script. The same model performs a separate review using bounded file excerpts. Review can miss errors, especially in large projects.

## Installation and key rotation

On another Linux machine, install uv, Python 3.12, system Python 3, Bubblewrap and util-linux. Background mode uses systemd user services. Omit both background flags to run in the terminal.

```bash
uv sync --locked
uv run nightshift configure
uv run nightshift models
```

The hidden prompt saves the key in `~/.config/nightshift/token` with owner-only permissions. To rotate a key shared in chat, issue a replacement in TokenRouter, run `configure`, verify with `models` and revoke the old one. Foreground execution also accepts `TOKENROUTER_API_KEY`. The default model is `deepseek/deepseek-v4.1-flash-1214-free`. If availability changes, pass a compatible ID using `--model` on run or resume.

## Offline validation

```bash
uv run pytest -q
uv run ruff check src tests
```

The tests use scripted model replies and a simulated clock, including 480 turns in 7 hours 59 minutes, an eight-hour outage, interruption after a file write, pause during inference, repeated edits, failed verification, protected tests and sandbox isolation. They use no API quota.
