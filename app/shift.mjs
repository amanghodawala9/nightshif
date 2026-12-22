import { omegaDurableTaskScheduleDueState } from "@future-agi/omega-core";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { snapshot } from "./lab.mjs";
import { investigate } from "./team.mjs";
import { load, save } from "./files.mjs";
import { report } from "./report.mjs";

export function initialize(run, config) {
  if (run.state) throw new Error("Run already exists. Use --resume ID.");
  const tests = snapshot(config.source, join(run.dir, "suite"));
  run.state = {
    ...config,
    tests,
    started: new Date().toISOString(),
    round: 1,
    status: "active",
    restarts: 0,
    attempts: 0,
    results: [],
    gate: "unconfigured",
  };
  run.commit();
  run.log("shift.start", {
    tests: tests.length,
    mode: config.demo ? "scripted" : "live",
    hours: config.hours,
  });
}

export function schedule(state, now) {
  return omegaDurableTaskScheduleDueState(
    {
      scheduleId: "overnight",
      taskId: "flake-hunt",
      cadence: "interval",
      intervalMs: state.minutes * 60000,
      lastRunAt: state.lastRunAt,
    },
    now,
  );
}

export async function qualityGate(env, request = fetch) {
  if (!env.SONAR_PROJECT_KEY) return "unconfigured";
  const url = new URL("https://sonarcloud.io/api/qualitygates/project_status");
  url.searchParams.set("projectKey", env.SONAR_PROJECT_KEY);
  const headers = env.SONAR_TOKEN
    ? { Authorization: "Bearer " + env.SONAR_TOKEN }
    : {};
  try {
    const response = await request(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return "unavailable";
    const result = (await response.json()).projectStatus?.status;
    return ["OK", "ERROR", "WARN", "NONE"].includes(result)
      ? result
      : "unknown";
  } catch {
    return "unavailable";
  }
}

async function finish(run, result) {
  const state = run.state;
  state.gate = await qualityGate(process.env);
  run.log("sonar.project", { status: state.gate });
  const rows = load(join(run.dir, "round-" + state.round + "-samples.json"));
  const { file, replay, verdict, choice } = result.target;
  const end = new Date().toISOString();
  const summary = {
    round: state.round,
    file,
    verdict,
    choice,
    replay,
    note: result.note,
    end,
    rows: rows.map((r) => ({
      file: r.file,
      verdict: r.verdict,
      outcomes: r.samples.map((s) => s.status),
    })),
  };
  save(join(run.dir, "round-" + state.round + ".json"), summary);
  state.results.push(summary);
  state.lastRunAt = state.roundStart;
  const elapsed =
    Date.parse(state.roundStart) -
    Date.parse(state.started) -
    (state.offlineMs ?? 0);
  if (state.hours === 0 || elapsed >= state.hours * 3600000)
    state.status = "done";
  delete state.roundStart;
  delete state.checkpoint;
  state.attempts = 0;
  run.log("round.done", { file, verdict });
  if (state.status === "done")
    run.log("shift.done", {
      elapsedMs: Date.parse(end) - Date.parse(state.started),
    });
  else state.round++;
  run.commit();
  report(run);
}

export function defer(run) {
  const state = run.state;
  state.attempts++;
  const status = state.httpStatus;
  const transient = status === 429 || status === 408 || status >= 500;
  const permanent = status >= 400 && !transient;
  const withinShift =
    Date.now() <
    Date.parse(state.started) + state.hours * 3600000 + (state.offlineMs ?? 0);
  const exhausted = state.attempts >= 8 && !(withinShift && transient);
  const stop = permanent || exhausted || state.demo;
  const seconds = Math.max(
    state.retryAfter ?? 0,
    Math.min(300, 60 * state.attempts),
  );
  run.log("round.error", {
    attempt: state.attempts,
    next: state.checkpoint?.nextNodeIds,
    retrySeconds: stop ? 0 : seconds,
  });
  if (stop) {
    state.status = "blocked";
    run.commit();
    report(run);
    throw new Error(
      "Workflow stopped. Inspect steps.jsonl, fix the cause and use --resume ID.",
    );
  }
  state.retryAt = Date.now() + seconds * 1000;
  run.commit();
  report(run);
}

async function attempt(run, model) {
  const state = run.state;
  state.roundStart ??= new Date().toISOString();
  delete state.retryAt;
  delete state.httpStatus;
  delete state.retryAfter;
  run.commit();
  run.log("round.start", { next: state.checkpoint?.nextNodeIds ?? ["input"] });
  let result;
  try {
    result = await investigate(run, model);
  } catch {
    defer(run);
    return;
  }
  await finish(run, result);
}

export async function shift(run, model, tick = false, wait = sleep) {
  const s = run.state;
  if (s.status === "done") {
    report(run);
    run.log("shift.already_done");
    return;
  }
  while (s.status === "active") {
    const due = schedule(s, new Date().toISOString());
    const next = Math.max(Date.parse(due.nextRunAt), s.retryAt ?? 0);
    if (next > Date.now()) {
      run.log("schedule.wait", { until: new Date(next).toISOString() });
      if (tick) return;
      await wait(next - Date.now());
      continue;
    }
    await attempt(run, model);
    if (tick) return;
  }
}
