import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
test("handoff counts provider retries separately from completed agent replies", async () => {
  assert.ok(
    existsSync("scripts/handoff.mjs"),
    "Missing the Tirion handoff helper",
  );
  const { handoff } = await import("../scripts/handoff.mjs");
  const rows = [
    { event: "model.http", status: 429 },
    { event: "round.error" },
    { event: "model.http", status: 200 },
    { event: "model.reply" },
    { event: "test.finish", status: "pass" },
    { event: "shift.resume" },
    { event: "round.done" },
  ];
  assert.deepEqual(handoff(rows), {
    rounds: 1,
    trials: 1,
    replies: 1,
    throttles: 1,
    retries: 1,
    resumes: 1,
    finished: false,
  });
  assert.deepEqual(handoff([{ event: "shift.done" }]), {
    rounds: 0,
    trials: 0,
    replies: 0,
    throttles: 0,
    retries: 0,
    resumes: 0,
    finished: true,
  });
});
