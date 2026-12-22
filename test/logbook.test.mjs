import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("logbook reports partial runs and verifies final counts without modifying the log", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "logbook-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = join(cwd, "runs", "unit");
  mkdirSync(join(path, "suite"), { recursive: true });
  const file = "control.test.js";
  writeFileSync(join(path, "suite", file), "");
  const state = {
    status: "active",
    model: "unit",
    hours: 6,
    minutes: 15,
    tests: [file],
    gate: "OK",
  };
  let round = 1;
  const events = [];
  function record(event, extra = {}) {
    const at = new Date(
      Date.UTC(2026, 0, 1, 0, (round - 1) * 15),
    ).toISOString();
    events.push({ at, round, event, ...extra });
  }
  function render() {
    const log = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
    writeFileSync(join(path, "steps.jsonl"), log);
    writeFileSync(join(path, "state.json"), JSON.stringify(state));
    execFileSync(process.execPath, [resolve("scripts/logbook.mjs"), "unit"], {
      cwd,
    });
    assert.equal(readFileSync(join(path, "steps.jsonl"), "utf8"), log);
    return readFileSync(join(path, "process.md"), "utf8");
  }
  record("shift.start", { mode: "live" });
  record("round.error", { next: ["scout"], retrySeconds: 60 });
  assert.match(render(), /No confirmed completion/);
  assert.match(render(), /HTTP 429 responses \| 0/);
  for (round = 1; round <= 25; round++) {
    for (let i = 0; i < 10; i++)
      record("test.finish", {
        file,
        key: round + (i < 6 ? "-scan-" : "-replay-") + i,
        tz: "UTC",
        status: "pass",
      });
    record("model.reply");
    record("model.reply");
    record("round.done", { file, verdict: "passing" });
  }
  round = 25;
  state.status = "done";
  record("shift.done");
  const report = render();
  assert.match(report, /06:00:00/);
  assert.match(report, /at least six hours with complete rounds/);
  assert.match(report, /150 \/ 0 \/ 0.*100 \/ 0 \/ 0/);
  assert.match(report, /retry after 60s/);
  record("test.finish", { file, key: "1-scan-0", tz: "UTC", status: "pass" });
  assert.match(render(), /Duplicate trial IDs/);
});
