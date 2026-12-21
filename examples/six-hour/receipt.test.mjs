import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function sendReceipt(outbox) {
  // Stand in for variable queue latency without using the network.
  await delay(randomInt(2, 40));
  outbox.push("INV-42");
}

test("receipt is in the outbox after checkout", async () => {
  const outbox = [];
  const pending = sendReceipt(outbox);
  await delay(20);
  assert.deepEqual(outbox, ["INV-42"]);
  await pending;
});
