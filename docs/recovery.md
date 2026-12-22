# Boot recovery and evidence

## What failed on December 21

The first job started at 17:04:46 IST. It recorded 340 unique file executions and 19 model replies. Nine rounds finished. In round ten the provider returned HTTP 429 while Doctor was working. The last entry at 19:33:02 scheduled another attempt for 19:37:02. The host stopped both temporary services at 19:35:38 during shutdown. The checkpoint still pointed to Doctor, but no service was registered for the next boot. The log covered 2 h 28 min 16 s. That attempt stays separate from the new run.

## Start a persistent job

Use the [Linux and TokenRouter setup](../README.md#run-live-with-tokenrouter) and choose a fresh ID. Run from the repository root. Linux with a user systemd manager and a persistent home directory is required. Inside Fedora Toolbx, the named container must remain available.

```bash
# Run on the host to let this user's services start before login.
loginctl enable-linger "$USER"
loginctl show-user "$USER" -p Linger

# In the project environment
id=checkout-$(date +%Y%m%d-%H%M%S)
npm run persistent -- examples/six-hour "$id" 6
systemctl --user is-enabled "nightshift-omega-$id" "nightshift-logbook-$id"
systemctl --user status "nightshift-omega-$id" --no-pager
tail -f "runs/$id/steps.jsonl"
```

Enabling lingering affects the user's other enabled services too. Without it, recovery can wait for sign-in. If home storage needs unlocking at boot, unlock it first. Keep the machine plugged in and connected. The inhibitor requests protection against automatic sleep while the worker is active. A forced shutdown, lid policy or power outage can still interrupt a job.

## What restarts

The installer writes three run-specific services in the user's systemd configuration. The worker and observer are enabled for the user manager's default target. An auxiliary sleep inhibitor follows the worker's lifetime. If inhibition is unavailable before sign-in, the worker can still run. Service failures retry after 45 seconds. The background worker leaves a blocked or completed state alone. A deliberate restart with the same ID reuses the original snapshot and timing.

The worker holds an exclusive SQLite transaction. After a crash the operating system releases it. A replacement reads state.json, preserves an incomplete final log line in steps.partial if present, and resumes the last good Omega checkpoint. A saved trial receipt prevents repeating a completed execution. For a full worker restart, the gap since the last event is conservatively excluded from the requested duration. The raw timeline retains the real timestamps and each resume. Scheduled waits count toward the run. Powered-off time cannot establish unattended work.

The observer updates process.md separately. It reads the UTC event log, summarizes model requests and retries, and lists gaps, counts, duplicate trial IDs and file digests. Inspect the actual service status if an old dashboard still says active.

## December 22 launch record

A fresh job, `checkout-20261222-1146`, began at 11:46:22 IST. It used the existing Node.js team and five example files at revision d5962d6. Host boot units and lingering were enabled for this job. The units were subsequently reconciled with the versioned installer without restarting the live worker. The observer alone was refreshed to pick up the new Tirion report helper. The recovery code loads on the next process start.

Three independent checks cover different failures.

1. **SIGKILL during replay.** The recorded `npm run unplug` session killed a separate scripted worker just as its second replay started. A new process resumed at replay. All sixteen completed IDs were unique and Scout ran once.
2. **Service restart.** A separate saved demo run was started by an enabled service. It restored its state, completed and released the sleep inhibitor. Starting that completed job again left the event file unchanged. The test units were retired. The live boot units passed `systemd-analyze --user verify`. We did not reboot the host during the live run.
3. **Downtime.** An automated test sets up ten hours of wall time including eight hours without activity. Before the fix, the worker marked the shift done. After the fix it still owes the remaining time. A second test exercises a partially written log record. The one-round demo also caught a regression where a restart could trigger an extra round. The zero-hour path now ends after one round.

## Stop and retire a job

Use the original ID. Disabling a live worker interrupts it. Retire the units after collecting the report, or when you intend to stop the job.

```bash
systemctl --user disable --now "nightshift-omega-$id.service" "nightshift-logbook-$id.service"
```

The unit files remain available for later re-enabling. If no other service needs lingering, the account owner can undo it with `loginctl disable-linger "$USER"`. Preserve the private run directory to resume or audit the job.
