import { parseArgs } from "node:util";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { existsSync, readFileSync, statSync } from "node:fs";
import { openRun } from "./files.mjs";
import { modelFor } from "./provider.mjs";
import { initialize, shift } from "./shift.mjs";

function key() {
  if (process.env.TOKENROUTER_API_KEY) return process.env.TOKENROUTER_API_KEY;
  const path = join(homedir(), ".config/nightshift/token");
  if (!existsSync(path) || statSync(path).mode & 0o077)
    throw new Error(
      "Set TOKENROUTER_API_KEY or use the owner-only Nightshift key file.",
    );
  return readFileSync(path, "utf8").trim();
}

function options() {
  const string = { type: "string" },
    boolean = { type: "boolean" };
  const { values: v } = parseArgs({
    options: {
      demo: boolean,
      night: boolean,
      tick: boolean,
      suite: string,
      id: string,
      resume: string,
      minutes: string,
      hours: string,
    },
  });
  const id = v.resume ?? v.id ?? new Date().toISOString().replaceAll(":", "-");
  if (!/^[a-zA-Z0-9][\w.-]{0,70}$/.test(id)) throw new Error("Invalid run ID.");
  if (v.resume && Object.keys(v).some((k) => !["resume", "tick"].includes(k)))
    throw new Error("Resume uses saved configuration.");
  if (v.demo && (v.night || v.suite || v.hours))
    throw new Error("Demo only runs the bundled example once.");
  const hours = Number(v.hours ?? (v.night ? 8 : 0)),
    minutes = Number(v.minutes ?? 15);
  if (!(hours >= 0 && hours <= 24 && minutes >= 1 && minutes <= 60))
    throw new Error("Use 0–24 hours and 1–60 minutes.");
  const source = resolve(v.suite ?? "examples/unstable");
  const model =
    process.env.TOKENROUTER_MODEL || "deepseek/deepseek-v4.1-flash-1214-free";
  return {
    id,
    resume: v.resume,
    tick: v.tick,
    config: { demo: Boolean(v.demo), source, model, hours, minutes },
  };
}

async function main() {
  process.umask(0o077);
  const { id, resume, tick, config } = options();
  const dir = resolve("runs", id);
  if (resume && !existsSync(join(dir, "state.json")))
    throw new Error("Unknown run ID.");
  const run = openRun(dir);
  try {
    if (!resume) initialize(run, config);
    else if (run.state.status !== "done") {
      run.state.restarts++;
      if (run.state.status === "blocked")
        Object.assign(run.state, { status: "active", attempts: 0 });
      run.commit();
      run.log("shift.resume", {
        next: run.state.checkpoint?.nextNodeIds ?? ["input"],
      });
    }
    const apiKey =
      run.state.demo || run.state.status === "done" ? undefined : key();
    await shift(run, modelFor(run, apiKey), tick);
    console.log("Run folder:", dir);
  } finally {
    run.close();
  }
}
try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
