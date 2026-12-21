import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { classify, snapshot, execute } from "../app/lab.mjs";
import { openRun } from "../app/files.mjs";
import { schedule, shift, initialize, qualityGate } from "../app/shift.mjs";
import { modelFor } from "../app/provider.mjs";

function temp(t) {
  const path = mkdtempSync(join(tmpdir(), "omega-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("differentiate nondeterminism, fixed failures, skipped tests and profile dependence", () => {
  const a = { tz: "UTC", seed: 1, status: "pass" },
    b = { ...a, status: "fail" };
  assert.equal(classify([a, b]), "intermittent");
  assert.equal(classify([b, b]), "consistent failure");
  assert.equal(
    classify([a, { ...b, tz: "Asia/Kolkata" }]),
    "profile-sensitive",
  );
  assert.equal(classify([{ ...a, status: "skipped" }]), "skipped");
  assert.equal(classify([a]), "passing");
});

test("scheduler handles early, late and duplicate callbacks", () => {
  const state = { minutes: 15 };
  assert.equal(schedule(state, "2026-12-21T20:00:00Z").due, true);
  state.lastRunAt = "2026-12-21T20:00:00Z";
  assert.equal(schedule(state, "2026-12-21T20:00:01Z").due, false);
  assert.equal(schedule(state, "2026-12-21T20:15:00Z").due, true);
  assert.equal(schedule(state, "2026-12-22T01:17:00Z").due, true);
});

test("Sonar project snapshots fail closed", async () => {
  assert.equal(await qualityGate({}), "unconfigured");
  const env = { SONAR_PROJECT_KEY: "repo", SONAR_TOKEN: "local-test" };
  assert.equal(
    await qualityGate(env, async () => ({ ok: false })),
    "unavailable",
  );
  assert.equal(
    await qualityGate(env, async () => {
      throw new Error("offline");
    }),
    "unavailable",
  );
  for (const status of ["OK", "ERROR", "unknown"]) {
    assert.equal(
      await qualityGate(env, async (url, options) => {
        assert.equal(url.searchParams.get("projectKey"), "repo");
        assert.equal(options.redirect, "error");
        return Response.json({ projectStatus: { status } });
      }),
      status,
    );
  }
});

test("suite snapshots preserve case-sensitive path order for replay", (t) => {
  const source = temp(t);
  // A depth-first walk can visit a/ before a.test.js, but "." sorts before "/".
  mkdirSync(join(source, "a"));
  for (const name of [
    "a.test.js",
    "Z.spec.mjs",
    "A.test.js",
    "a/nested.test.js",
  ]) {
    writeFileSync(join(source, name), "");
  }
  assert.deepEqual(snapshot(source, temp(t)), [
    "A.test.js",
    "Z.spec.mjs",
    "a.test.js",
    "a/nested.test.js",
  ]);
});

test("reject empty input and keep host secrets outside the test environment", (t) => {
  const dir = temp(t),
    source = temp(t);
  const dest = join(dir, "suite");
  assert.throws(() => snapshot(source, dest), /1–40/);
  writeFileSync(join(source, ".env"), "secret");
  writeFileSync(
    join(source, "safe.test.mjs"),
    `
 import {existsSync} from 'node:fs';
 import assert from 'node:assert/strict';
 import test from 'node:test';
 test('isolated',()=>{
   assert.equal(process.env.TOKENROUTER_API_KEY,undefined);
   assert.equal(existsSync('.env'),false);
   assert.equal(existsSync('/home'),false);
 });`,
  );
  assert.deepEqual(snapshot(source, dest), ["safe.test.mjs"]);
  assert.equal(
    execute(dir, "safe.test.mjs", { tz: "UTC", seed: 1 }).status,
    "pass",
  );
});

test("two scheduled rounds remember evidence and one worker owns the lock", async (t) => {
  const dir = temp(t);
  const run = openRun(dir);
  t.after(() => run.close());
  run.log = () => {};
  assert.throws(() => openRun(dir), /Another worker/);
  initialize(run, {
    source: resolve("examples/unstable"),
    demo: true,
    minutes: 15,
    hours: 8,
  });
  const model = modelFor(run);
  await shift(run, model, true);
  assert.equal(run.state.round, 2);
  await shift(run, model, true);
  assert.equal(run.state.round, 2);
  run.state.started = new Date(Date.now() - 9 * 3600000).toISOString();
  run.state.lastRunAt = run.state.started;
  const prompts = [];
  const record = {
    ...model,
    generate(request) {
      prompts.push(request.messages.at(-1).content);
      return model.generate(request);
    },
  };
  await shift(run, record, true);
  assert.equal(run.state.status, "done");
  assert.match(prompts[0], /getUTCDate/);
  assert.ok(readFileSync(join(dir, "history.json"), "utf8").length > 100);
});

test("cross-round summary counts replays once and distinguishes round changes", async () => {
  const { summarize } = await import("../app/summary.mjs");
  const row = (file, outcomes, verdict) => ({ file, outcomes, verdict });
  const a = row("a", ["pass", "skipped"], "passing");
  const b = row("b", ["fail", "fail"], "consistent failure");
  const results = summarize([
    {
      rows: [a, b],
      file: "b",
      replay: [{ status: "pass" }],
      verdict: "intermittent",
    },
    { rows: [row("a", ["fail"], "consistent failure")] },
  ]);
  assert.deepEqual(results, [
    { file: "b", pass: 1, fail: 2, skipped: 0, verdict: "intermittent" },
    { file: "a", pass: 1, fail: 1, skipped: 1, verdict: "varies by round" },
  ]);
});

test("provider throttles preserve the latest checkpoint, permanent errors stop", async (t) => {
  const { defer } = await import("../app/shift.mjs");
  const run = openRun(temp(t));
  t.after(() => run.close());
  run.log = () => {};
  run.state = {
    started: new Date().toISOString(),
    results: [],
    attempts: 7,
    hours: 8,
    httpStatus: 429,
    retryAfter: 360,
    checkpoint: { nextNodeIds: ["doctor"] },
    status: "active",
    restarts: 0,
  };
  const before = Date.now();
  defer(run);
  assert.ok(run.state.retryAt >= before + 360000);
  assert.equal(run.state.status, "active");
  assert.deepEqual(run.state.checkpoint.nextNodeIds, ["doctor"]);
  run.state.httpStatus = 401;
  assert.throws(() => defer(run), /Workflow stopped/);
  assert.equal(run.state.status, "blocked");
});

test("live provider adapter limits requests to TokenRouter and excludes credentials from events", async (t) => {
  const events = [];
  const run = {
    state: { model: "deepseek/example" },
    log: (kind, data) => events.push([kind, data]),
  };
  const token = "fixture-only-value";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(
      String(url),
      "https://api.tokenrouter.com/v1/chat/completions",
    );
    assert.equal(
      new Headers(options.headers).get("authorization"),
      "Bearer " + token,
    );
    assert.equal(JSON.parse(options.body).thinking.type, "disabled");
    return Response.json({
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: "hello" },
        },
      ],
    });
  });
  const response = await modelFor(run, token).generate({
    messages: [{ role: "user", content: "hello" }],
    tools: [],
  });
  assert.equal(response.content, "hello");
  assert.equal(JSON.stringify(events).includes(token), false);
});

test("a rate-limited round reports real samples while awaiting a verdict", async (t) => {
  const { report } = await import("../app/report.mjs");
  const dir = temp(t);
  const run = openRun(dir);
  t.after(() => run.close());
  run.state = {
    status: "active",
    started: new Date().toISOString(),
    round: 1,
    roundStart: "pending",
    results: [],
    httpStatus: 429,
    checkpoint: { nextNodeIds: ["scout"] },
  };
  writeFileSync(
    join(dir, "round-1-samples.json"),
    JSON.stringify([
      {
        file: "example.js",
        verdict: "consistent failure",
        samples: [{ status: "fail" }],
      },
    ]),
  );
  report(run);
  const html = readFileSync(join(dir, "index.html"), "utf8");
  assert.match(html, /1 file to review/);
  assert.match(html, /awaiting scout · HTTP 429/);
  assert.equal(run.state.results.length, 0);
});
