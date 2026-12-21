import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { readFileSync, appendFileSync } from "node:fs";
import assert from "node:assert/strict";

const id = "unplug-" + Date.now();
const root = "runs/" + id;
const log = root + "/steps.jsonl";
async function launch(args, interrupt) {
  const proc = spawn(process.execPath, ["app/cli.mjs", ...args], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(proc, "exit");
  for await (const line of createInterface({ input: proc.stdout })) {
    if (!line.startsWith("{")) continue;
    const e = JSON.parse(line);
    if (e.event === "test.finish") console.log(e.at, e.key, e.file, e.status);
    if (e.event === "checkpoint")
      console.log(e.at, "Saved step", e.step, "→", e.next.join(", ") || "end");
    if (interrupt && e.key === "1-replay-1-1" && e.event === "test.start")
      proc.kill("SIGKILL");
  }
  return closed;
}
console.log("Scripted agents, real tests. Starting", id);
assert.deepEqual(await launch(["--demo", "--id", id], true), [null, "SIGKILL"]);
const state = JSON.parse(readFileSync(root + "/state.json"));
assert.deepEqual(state.checkpoint.nextNodeIds, ["replay"]);
const crash = {
  at: new Date().toISOString(),
  event: "demo.kill",
  round: 1,
  signal: "SIGKILL",
};
appendFileSync(log, JSON.stringify(crash) + "\n");
console.log(
  "SIGKILL confirmed. Saved nodes:",
  state.checkpoint.completedNodeIds.join(", "),
);
console.log("Restarting a new process from replay...");
assert.deepEqual(await launch(["--resume", id], false), [0, null]);
const lines = readFileSync(log, "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const done = lines.filter((e) => e.event === "test.finish");
assert.equal(done.length, 16);
assert.equal(new Set(done.map((e) => e.key)).size, 16);
assert.equal(
  lines.filter((e) => e.event === "workflow.step.started" && e.node === "scout")
    .length,
  1,
);
console.log("PASS • 16 unique test executions • Scout ran once");
console.log("Report:", root + "/index.html");
