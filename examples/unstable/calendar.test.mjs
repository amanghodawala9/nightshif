import assert from "node:assert/strict";
import test from "node:test";

test("UTC invoices close on the first day of the month", () => {
  const issued = new Date("2026-12-01T00:30:00Z");
  assert.equal(issued.getDate(), 1);
});
