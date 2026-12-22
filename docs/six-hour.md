# Six hours on the checkout suite

A developer sees different test failures on a laptop and CI. Can two agents distinguish a queue race from a timezone bug and a scenario-order dependency? The [five small fixtures](../examples/six-hour) are deliberately designed for this experiment. The live run executes real Node processes and makes live TokenRouter requests. The fixtures contain no customer records or production code.

## What to look for

| Fixture | Question | How to check a proposed fix |
|---|---|---|
| receipt | Does the same seed and timezone produce both outcomes? The simulated queue has independently varying latency. | Await queue completion before checking the outbox. Repeat enough times to include slow deliveries. |
| calendar | Does the local date disagree with the UTC billing contract? | Check the first day of the month in all three timezones after switching to the UTC accessor. |
| discount | Does one scenario change the customer object observed by another? | Compare odd and even seeds. Use an independent customer in each scenario and keep both assertions meaningful. |
| billing | Does a simple sum pass under every profile? | Investigate harness problems if the control fails. |
| refund | Does a disabled integration stay skipped? | A skip supplies no evidence that the integration works. |

The table describes the design. Use the observed counters and replay data to judge the agents. A single seed can make an order-dependent test look like a consistent failure. The receipt test can pass on any one replay.

## Launch a fresh run

Follow the [Node, Linux and TokenRouter setup](../README.md#run-live-with-tokenrouter). Keep the machine powered, online, signed in and awake. The host service requests a sleep inhibitor. A reboot, lid close or logout can still interrupt it. The command below starts a live job that can incur charges. Use the free model or set an appropriate provider limit.

```bash
id=checkout-$(date +%Y%m%d-%H%M%S)
npm run persistent -- examples/six-hour "$id" 6
```

The third argument sets whole hours from 1 to 24. Omitting it uses six hours. See [persistent service setup](recovery.md) for boot and sign-in behavior. The service stores the clock and configuration when it snapshots the suite. A reused ID continues that original configuration. Keep the run directory private.

## What the agents do

1. The host launches the worker through systemd. On Fedora Toolbx the worker uses the container's Node and Bubblewrap. A SQLite lock prevents concurrent writers.
2. Omega starts each round with the same read-only snapshot. Five files run twice in each of three timezones. The round number is the seed. Each completed file execution gets a unique trial key.
3. Scout reads the survey and recent memory, then ranks suspects. The replay tool runs four additional trials on one target. If a passing control exists it is replayed twice alongside the failure. Otherwise all four replays may share the same profile.
4. Doctor receives the actual replay results and source excerpt, then proposes a fix and regression checks. No patch is applied. The project quality gate describes the latest scanned default branch.
5. Omega saves the result and memory, then waits until the next scheduled start. A transient provider failure retries from the latest saved workflow step. Missing model responses and delays remain visible in the log.

The nominal cadence is 15 minutes. Round one starts immediately. The last round must **start** at or after six elapsed hours, so completion falls later. With no overruns, 25 rounds give 750 survey executions, 100 replays and 50 model replies. Slow requests can change that total. Execution counts include skipped files.

## Inspect and document

The persistent launcher starts an observer automatically. For a foreground run, after the first event has been written, this command updates the logbook every 15 seconds when the log or state changes. It exits on completion or a blocked run. Omitting `--follow` rebuilds a single snapshot, including after the run has ended.

```bash
node scripts/logbook.mjs "$id" --follow
```

In a separate terminal, inspect progress without changing the run.

```bash
systemctl --user status "nightshift-omega-$id" --no-pager
tail -f "runs/$id/steps.jsonl"
```

| In the run folder | Demonstration use |
|---|---|
| `process.md` | Show India time, elapsed duration, per-round HTTP responses, trial counts, replays, errors, restarts and checksums. |
| `index.html` | Refresh the local dashboard after a round or retry. |
| `report.md` | Compare Scout's hypotheses with Doctor's fixes. Run listed commands from the trusted snapshot directory `runs/<id>/suite`. |
| `steps.jsonl` | Show UTC start, checkpoints, agent steps, retries, waits and final completion in chronological order. |

For the [Night Shift submission](https://www.wemakedevs.org/hackathons/nightshift), check the UTC start and finish, actual activity across the span, both model replies per round and any gaps. Match the final log with `sha256sum "runs/$id/steps.jsonl"`. Compare the last successful round with the [SonarQube project](https://sonarcloud.io/dashboard?id=amanghodawala9_nightshif). Review a copy of the log before sharing. Keep credentials, memory, source snapshots, state and journals private. Run any supervised [restart demo](demo.md) under its own ID.
