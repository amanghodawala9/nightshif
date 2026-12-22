// Read-only observer of Nightshift's state and log. Never acquires the worker lock.
import { createHash } from "node:crypto";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { handoff } from "./handoff.mjs";

const [id, flag] = process.argv.slice(2);
if (
  !/^[a-zA-Z0-9][\w.-]{0,70}$/.test(id ?? "") ||
  (flag && flag !== "--follow")
)
  throw new Error("Usage: node scripts/logbook.mjs ID [--follow]");
const dir = join("runs", id);
const statePath = join(dir, "state.json");
const logPath = join(dir, "steps.jsonl");
const digest = (data) => createHash("sha256").update(data).digest("hex");
const ist = (date) =>
  date
    ? new Date(new Date(date).getTime() + 19800000)
        .toISOString()
        .slice(0, 19)
        .replace("T", " ")
    : "pending";
const span = (ms) =>
  [
    Math.floor(ms / 3600000),
    Math.floor(ms / 60000) % 60,
    Math.floor(ms / 1000) % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
const count = (list, name) => list.filter((e) => e.event === name).length;
const tally = (samples) =>
  ["pass", "fail", "skipped"]
    .map((s) => samples.filter((e) => e.status === s).length)
    .join(" / ");

function render(state, log) {
  const events = log
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const start = events.find((e) => e.event === "shift.start");
  const done = events.findLast((e) => e.event === "shift.done");
  const elapsed =
    Date.parse(done?.at ?? events.at(-1).at) - Date.parse(start.at);
  const groups = Map.groupBy(
    events.filter((e) => e.event !== "schedule.wait"),
    (e) => e.round,
  );
  const trials = events.filter((e) => e.event === "test.finish");
  const totals = handoff(events);
  const duplicates = trials.length - new Set(trials.map((e) => e.key)).size;
  const gaps = events
    .slice(1)
    .map((e, i) => Date.parse(e.at) - Date.parse(events[i].at));
  const maxGap = gaps.reduce((a, b) => Math.max(a, b), 0);
  const offline = state.offlineMs ?? 0;
  const due = Date.parse(start.at) + state.hours * 3600000 + offline;
  const latestWait =
    events.at(-1).event === "schedule.wait" ? events.at(-1).until : null;
  const expected = state.tests.length * 6 + 4;
  const lines = [
    "# Nightshift · " + id,
    "",
    "**" +
      state.status.toUpperCase() +
      "** · " +
      start.mode +
      " · " +
      state.model,
    "",
    "Hunt flaky Node.js tests, replay failures under the same conditions and propose a minimal fix. All times here are India Standard Time. The original event stream uses UTC.",
    "",
    "[Dashboard](index.html) · [Agent findings and reproduction commands](report.md) · [Original events](steps.jsonl)",
    "",
    "## Run record",
    "",
    "| Measurement | Observed |",
    "|---|---|",
    "| Start | " + ist(start.at) + " |",
    "| Earliest final round | " + ist(due) + " |",
    "| Last recorded event | " + ist(events.at(-1).at) + " |",
    "| Finish | " + ist(done?.at) + " |",
    "| Recorded span (h:mm:ss) | " + span(elapsed) + " |",
    "| Excluded restart gaps | " + span(offline) + " |",
    "| Largest gap between events | " + span(maxGap) + " |",
    "| Completed rounds | " + totals.rounds + " |",
    "| File executions | " + totals.trials + " |",
    "| Repeated trial IDs | " + duplicates + " |",
    "| Model requests / replies | " +
      count(events, "model.request") +
      " / " +
      totals.replies +
      " |",
    "| HTTP 429 responses | " + totals.throttles + " |",
    "| Persisted checkpoints | " +
      events.filter((e) => e.event === "checkpoint" && e.persisted).length +
      " |",
    "| Round errors / process resumes | " +
      totals.retries +
      " / " +
      totals.resumes +
      " |",
    "| Latest main branch quality gate | " + state.gate + " |",
    "",
    latestWait
      ? "Next eligible wake-up · " + ist(latestWait)
      : "Current event · " + events.at(-1).event,
    "",
    "A round starts every " +
      state.minutes +
      " minutes when the previous round has finished. Each of " +
      state.tests.length +
      " test files runs twice in UTC, Los Angeles and Kolkata at the round seed. Scout selects a suspect using recent memory. Four targeted replays give Doctor fresh evidence for a recommendation. Scheduled waits, HTTP errors and retries are included in elapsed time.",
    "",
    "## Timeline",
    "",
    "| Round | First event | Last event | Trials | HTTP responses | Replies | Replay target and verdict | Gate |",
    "|---:|---|---|---:|---|---:|---|---|",
  ];
  const incomplete = [];
  for (const [round, group] of groups) {
    const finish = group.find((e) => e.event === "round.done");
    const target = finish ? finish.file + " · " + finish.verdict : "pending";
    const codes = group
      .filter((e) => e.event === "model.http")
      .map((e) => e.status)
      .join(", ");
    const gate = group.findLast((e) => e.event === "sonar.project")?.status;
    const runs = count(group, "test.finish");
    const answers = count(group, "model.reply");
    if (!finish || runs !== expected || (start.mode === "live" && answers < 2))
      incomplete.push(round);
    lines.push(
      "| " +
        [
          round,
          ist(group[0].at),
          ist(group.at(-1).at),
          runs,
          codes || "—",
          answers,
          target,
          gate || "—",
        ].join(" | ") +
        " |",
    );
  }
  lines.push(
    "",
    "## Survey results by condition",
    "",
    "Counts are pass / fail / skipped. Targeted replays are separate to avoid overweighting suspects.",
    "",
    "| Test file | UTC | Los Angeles | Kolkata | All replays |",
    "|---|---|---|---|---|",
  );
  for (const file of state.tests) {
    const rows = trials.filter((e) => e.file === file);
    const cells = ["UTC", "America/Los_Angeles", "Asia/Kolkata"].map((tz) =>
      tally(rows.filter((e) => e.tz === tz && e.key.includes("-scan-"))),
    );
    lines.push(
      "| " +
        [
          file,
          ...cells,
          tally(rows.filter((e) => e.key.includes("-replay-"))),
        ].join(" | ") +
        " |",
    );
  }
  lines.push(
    "",
    "## Does execution order matter?",
    "",
    "Compare odd and even survey seeds. The last column counts pairs with both a pass and a failure at the same seed and timezone. A difference between seed groups alone does not establish a cause.",
    "",
    "| Test file | Odd seeds | Even seeds | Mixed pairs |",
    "|---|---|---|---:|",
  );
  for (const file of state.tests) {
    const survey = trials.filter(
      (e) => e.file === file && e.key.includes("-scan-"),
    );
    const pairs = Map.groupBy(survey, (e) => e.seed + "/" + e.tz);
    const mixed = [...pairs.values()].filter(
      (pair) =>
        pair.some((e) => e.status === "pass") &&
        pair.some((e) => e.status === "fail"),
    );
    lines.push(
      "| " +
        [
          file,
          tally(survey.filter((e) => e.seed % 2 === 1)),
          tally(survey.filter((e) => e.seed % 2 === 0)),
          mixed.length,
        ].join(" | ") +
        " |",
    );
  }
  lines.push("", "## Interruptions and recovery", "");
  const incidents = events.filter((e) =>
    ["round.error", "test.error", "shift.resume"].includes(e.event),
  );
  if (!incidents.length) lines.push("No errors or resumes recorded.");
  for (const e of incidents) {
    const retry = e.retrySeconds
      ? " · retry after " + e.retrySeconds + "s"
      : "";
    lines.push(
      "- " +
        ist(e.at) +
        " · round " +
        e.round +
        " · " +
        e.event +
        " · " +
        (e.next?.join(", ") || e.key || "review required") +
        retry,
    );
  }
  const issues = [];
  if (start.mode !== "live") issues.push("Scripted provider");
  if (!done || state.status !== "done") issues.push("No confirmed completion");
  if (elapsed - offline < 21600000)
    issues.push("Recorded span under six hours after restart gaps");
  if (incomplete.length)
    issues.push(
      "Incomplete trial or reply counts in rounds " + incomplete.join(", "),
    );
  if (duplicates) issues.push("Duplicate trial IDs");
  if (gaps.some((g) => g < 0)) issues.push("Log time moved backwards");
  if (maxGap > state.minutes * 120000)
    issues.push("Gap longer than two scheduled intervals");
  if (count(events, "shift.resume"))
    issues.push("Review process resumes against service logs");
  lines.push(
    "",
    "## Evidence review",
    "",
    issues.length
      ? issues.map((issue) => "- " + issue).join("\n")
      : "The live log spans at least six hours with complete rounds and no duplicate trial IDs.",
    "",
    "Elapsed time includes waits. Verify the timeline before claiming unattended operation. SonarQube checks the repository. Doctor's suggestions are unverified until separately tested.",
    "",
    "SHA-256 for this snapshot of steps.jsonl",
    "",
    "    " + digest(log),
    "",
    "### Test snapshot",
    "",
    ...state.tests.map(
      (file) =>
        "    " + digest(readFileSync(join(dir, "suite", file))) + "  " + file,
    ),
    "",
  );
  return lines.join("\n");
}

let last = "";
while (true) {
  const signature = [statSync(statePath).mtimeMs, statSync(logPath).size].join(
    "-",
  );
  if (last !== signature) {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const log = readFileSync(logPath, "utf8");
    if (log.endsWith("\n")) {
      const output = join(dir, "process.md");
      const tmp = output + "." + process.pid + ".tmp";
      writeFileSync(tmp, render(state, log), { mode: 0o600, flush: true });
      renameSync(tmp, output);
      last = signature;
      if (state.status !== "active") break;
    } else if (!flag)
      throw new Error(
        "Incomplete last log record. Retry after the next write.",
      );
  }
  if (!flag) break;
  await sleep(15000);
}
