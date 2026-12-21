import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, mkdirSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";

const cli = resolve("app/cli.mjs");

async function worker(cwd, args, killDuringReplay = false) {
  const child = spawn(process.execPath, [cli, ...args], {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const finish = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  for await (const line of lines) {
    if (!line.startsWith("{")) continue;
    const event = JSON.parse(line);
    if (
      killDuringReplay &&
      event.event === "test.start" &&
      event.key === "1-replay-1-1"
    ) {
      child.kill("SIGKILL");
    }
  }
  return finish;
}

test(
  "pull the plug after one replay, resume in a fresh process, then refuse duplicate work",
  { timeout: 60000 },
  async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "nightshift-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(join(cwd, "examples"));
    cpSync("examples/unstable", join(cwd, "examples/unstable"), {
      recursive: true,
    });
    const dir = join(cwd, "runs", "crash");
    const read = (name) => readFileSync(join(dir, name), "utf8");
    assert.deepEqual(await worker(cwd, ["--demo", "--id", "crash"], true), [
      null,
      "SIGKILL",
    ]);
    const state = JSON.parse(read("state.json"));
    assert.deepEqual(state.checkpoint.nextNodeIds, ["replay"]);
    assert.ok(state.checkpoint.completedNodeIds.includes("scout"));
    assert.deepEqual(await worker(cwd, ["--resume", "crash"]), [0, null]);
    assert.deepEqual(await worker(cwd, ["--resume", "crash"]), [0, null]);
    const events = read("steps.jsonl")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.ok(events.every((e) => Number.isFinite(Date.parse(e.at))));
    assert.equal(
      events.filter(
        (e) => e.node === "scout" && e.event === "workflow.step.started",
      ).length,
      1,
    );
    assert.equal(
      events.filter((e) => e.key === "1-replay-1-0" && e.event === "test.start")
        .length,
      1,
    );
    assert.equal(events.filter((e) => e.event === "test.finish").length, 16);
    assert.equal(events.filter((e) => e.event === "shift.done").length, 1);
    assert.equal(JSON.parse(read("round-1.json")).verdict, "profile-sensitive");
    assert.match(read("report.md"), /getUTCDate/);
  },
);
