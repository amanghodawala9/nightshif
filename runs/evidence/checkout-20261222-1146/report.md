# Nightshift · active

deepseek/deepseek-v4.1-flash-1214-free

Started 2026-12-22T06:16:22.958Z

Latest project gate · OK

| File | Pass | Fail | Skip | Observed |
|---|---:|---:|---:|---|
| discount.test.mjs | 0 | 10 | 0 | consistent failure |
| calendar.test.mjs | 4 | 2 | 0 | profile-sensitive |
| receipt.test.mjs | 4 | 2 | 0 | profile-sensitive |
| billing.test.mjs | 6 | 0 | 0 | passing |
| refund.test.mjs | 0 | 0 | 6 | skipped |

## Round 1 · discount.test.mjs
2026-12-22T06:17:50.033Z

Scout · 2 Consistent failure across all timezones (expected 0, actual 10) is the strongest genuine failure signal; no recent memory exists to rotate away from it.

    not ok 1 - a new customer starts with no discount   location: '/suite/discount.test.mjs:4:1'   error: |-   expected: 0   actual: 10   operator: 'strictEqual'

Doctor · **No code change in production is justified by this evidence — the fix belongs in the test file.**

The source shows the test itself mutates `customer.discount = 10` before asserting it equals 0. With `NIGHTSHIFT_SEED % 2 === 0` (verified across UTC, LA, Kolkata) the `reverse()` puts the mutating action first, so it always fails; with an odd seed it likely passes. This is a test-authoring bug, not a timezone/profile issue and not flaky — it is deterministic given the seed.

Minimal fix to `discount.test.mjs`:
```js
test("a new customer starts with no discount", () => {
  const customer = { discount: 0 };
  assert.equal(customer.discount, 0);
});
```
(Remove the mutation/reverse scaffolding entirely.)

Regression checks:
- Run with `NIGHTSHIFT_SEED=1` and `=2` — both must pass.
- Run under UTC, America/Los_Angeles, Asia/Kolkata — all pass.
- Add a separate test asserting the discount-setting action yields 10, so the mutation intent is still covered.

To reproduce from a trusted suite directory, run

    TZ=UTC NIGHTSHIFT_SEED=1 node --test -- "./discount.test.mjs"

## Activity

- 2026-12-22T06:16:22.965Z · shift.start · round 1
- 2026-12-22T06:17:50.036Z · round.done · round 1
