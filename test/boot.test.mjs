import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { openRun } from "../app/files.mjs";
import { initialize } from "../app/shift.mjs";

test("restart after a night without power still owes the remaining hours", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "nightshift-boot-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const dir = join(cwd, "runs", "resume");
  const run = openRun(dir);
  initialize(run, {
    source: resolve("examples/unstable"),
    demo: true,
    hours: 6,
    minutes: 15,
  });
  const now = Date.now();
  run.state.started = new Date(now - 10 * 3600000).toISOString();
  run.state.lastRunAt = new Date(now - 8 * 3600000).toISOString();
  run.commit();
  run.close();
  writeFileSync(
    join(dir, "steps.jsonl"),
    JSON.stringify({
      event: "schedule.wait",
      round: 1,
      at: new Date(now - 8 * 3600000).toISOString(),
    }) + "\n",
  );
  const proc = spawnSync(
    process.execPath,
    [resolve("app/cli.mjs"), "--resume", "resume", "--tick"],
    { cwd, encoding: "utf8", timeout: 60000 },
  );
  assert.equal(proc.status, 0, proc.stderr);
  const state = JSON.parse(readFileSync(join(dir, "state.json")));
  assert.equal(state.status, "active");
  assert.equal(state.round, 2);
  assert.ok(state.offlineMs >= 8 * 3600000);
});

test("a retired boot service cannot recreate a deleted job", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "nightshift-retired-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, "runs"));
  const proc = spawnSync(
    "bash",
    [
      resolve("scripts/worker.sh"),
      "retired",
      resolve("examples/six-hour"),
      process.execPath,
      "6",
      "resume-only",
    ],
    { cwd, encoding: "utf8", timeout: 5000 },
  );
  assert.equal(proc.status, 0, proc.stderr);
});

test("a torn log tail is preserved separately and cannot prevent checkpoint recovery", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "nightshift-torn-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const dir = join(cwd, "runs", "torn");
  const run = openRun(dir);
  initialize(run, {
    source: resolve("examples/unstable"),
    demo: true,
    hours: 6,
    minutes: 15,
  });
  run.state.lastRunAt = run.state.started;
  run.commit();
  run.close();
  const path = join(dir, "steps.jsonl");
  writeFileSync(path, '{"at":"interrupted', { flag: "a" });
  const proc = spawnSync(
    process.execPath,
    [resolve("app/cli.mjs"), "--resume", "torn", "--tick"],
    { cwd, encoding: "utf8", timeout: 20000 },
  );
  assert.equal(proc.status, 0, proc.stderr);
  assert.equal(
    readFileSync(join(dir, "steps.partial"), "utf8"),
    '{"at":"interrupted',
  );
  const events = readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(
    events.map((e) => e.event),
    ["shift.start", "shift.resume", "schedule.wait"],
  );
  assert.equal(events[1].gapMs, 0);
});
