import assert from "node:assert/strict";
import test from "node:test";

test("a new customer starts with no discount", () => {
  const customer = { discount: 0 };
  const actions = [
    () => { customer.discount = 10; },
    () => assert.equal(customer.discount, 0),
  ];
  // Run two scenarios in a reproducible order that changes between rounds.
  if (Number(process.env.NIGHTSHIFT_SEED) % 2 === 0) actions.reverse();
  for (const action of actions) action();
});
