import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function save(path, data) {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  writeFileSync(path + ".tmp", text + "\n", { flush: true, mode: 0o600 });
  renameSync(path + ".tmp", path);
}

export function load(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

export function openRun(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The OS releases this transaction lock even after SIGKILL.
  const lock = new DatabaseSync(join(dir, "worker.sqlite"));
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw new Error("Another worker owns this shift.");
  }
  const path = join(dir, "state.json");
  let state;
  try {
    state = load(path);
  } catch (error) {
    lock.close();
    throw error;
  }
  return {
    dir,
    state,
    commit() {
      save(path, this.state);
    },
    close() {
      lock.close();
    },
    log(event, fields = {}) {
      const record = {
        at: new Date().toISOString(),
        round: this.state?.round,
        event,
        ...fields,
      };
      const line = JSON.stringify(record);
      appendFileSync(join(dir, "steps.jsonl"), line + "\n", { flush: true });
      console.log(line);
    },
  };
}
