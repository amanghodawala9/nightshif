import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { load, save } from "./files.mjs";

const zones = ["UTC", "America/Los_Angeles", "Asia/Kolkata"];

export function snapshot(source, dest) {
  const tests = [];
  let total = 0;
  function copy(folder) {
    for (const item of readdirSync(join(source, folder), {
      withFileTypes: true,
    })) {
      if (
        item.name.startsWith(".") ||
        ["node_modules", "runs", "coverage"].includes(item.name)
      )
        continue;
      const file = join(folder, item.name);
      if (item.isDirectory()) copy(file);
      if (
        !item.isFile() ||
        (!/\.[cm]?js$/.test(file) && item.name !== "package.json")
      )
        continue;
      if (!/^[\w./ -]+$/.test(file))
        throw new Error("Unsupported filename in suite.");
      total += statSync(join(source, file)).size;
      if (total > 8000000) throw new Error("Select a suite below 8 MB.");
      mkdirSync(dirname(join(dest, file)), { recursive: true });
      copyFileSync(join(source, file), join(dest, file));
      if (/\.(test|spec)\.[cm]?js$/.test(file)) tests.push(file);
    }
  }
  copy("");
  if (!tests.length || tests.length > 40)
    throw new Error(
      "Select a suite with 1–40 *.test.js or *.spec.js files (mjs/cjs supported).",
    );
  // Keep replay order independent of the machine's locale.
  return tests.sort((left, right) => {
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
}

export function execute(dir, file, profile) {
  const cmd = [
    "--unshare-all",
    "--new-session",
    "--die-with-parent",
    "--cap-drop",
    "ALL",
    "--ro-bind",
    "/usr",
    "/usr",
    "--symlink",
    "usr/bin",
    "/bin",
    "--symlink",
    "usr/lib64",
    "/lib64",
    "--symlink",
    "usr/lib",
    "/lib",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--ro-bind",
    process.execPath,
    "/node",
    "--ro-bind",
    join(dir, "suite"),
    "/suite",
    "--chdir",
    "/suite",
    "/usr/bin/prlimit",
    "--cpu=15",
    "--nproc=96",
    "--fsize=1048576",
    "--nofile=128",
    "--",
    "/node",
    "--max-old-space-size=192",
    "--test",
    "--test-reporter=tap",
    "--",
    "./" + file,
  ];
  const result = spawnSync("/usr/bin/bwrap", cmd, {
    env: {
      PATH: "/usr/bin:/bin",
      HOME: "/tmp",
      TZ: profile.tz,
      NIGHTSHIFT_SEED: String(profile.seed),
    },
    timeout: 25000,
    killSignal: "SIGKILL",
    maxBuffer: 150000,
    encoding: "utf8",
  });
  if (result.error || !result.stdout.includes("# tests ")) {
    throw new Error(
      "Test harness failed for " +
        file +
        " (" +
        (result.error?.code ?? "missing TAP summary") +
        "). Check Bubblewrap, prlimit and Node.",
    );
  }
  const tap = result.stdout.split("\n");
  const message = tap
    .filter((line) =>
      /^(not ok|\s+(error:|expected:|actual:|location:|operator:))/.test(line),
    )
    .join(" ")
    .slice(0, 450);
  const skipped = tap.some((line) => line === "# pass 0");
  let status = skipped ? "skipped" : "pass";
  if (result.status !== 0) status = "fail";
  return { file, ...profile, status, message };
}

function trial(run, key, file, profile) {
  const path = join(run.dir, "trials", key + ".json");
  const saved = load(path);
  if (saved) return saved;
  run.log("test.start", { key, file, ...profile });
  let result;
  try {
    result = execute(run.dir, file, profile);
  } catch (error) {
    run.log("test.error", { key, file, reason: error.message });
    throw error;
  }
  save(path, result);
  run.log("test.finish", { key, file, ...profile, status: result.status });
  return result;
}

export function collect(run) {
  mkdirSync(join(run.dir, "trials"), { recursive: true });
  const { round, tests } = run.state;
  const profiles = [0, 0, 1, 1, 2, 2].map((i) => ({
    tz: zones[i],
    seed: round,
  }));
  return tests.map((file, id) => {
    const samples = profiles.map((p, n) =>
      trial(run, round + "-scan-" + id + "-" + n, file, p),
    );
    return { id, file, samples, verdict: classify(samples) };
  });
}

export function classify(samples) {
  const outcomes = new Map();
  for (const { tz, seed, status } of samples) {
    if (status === "skipped") continue;
    const key = tz + "/" + seed;
    if (outcomes.has(key) && outcomes.get(key) !== status)
      return "intermittent";
    outcomes.set(key, status);
  }
  const states = new Set(outcomes.values());
  if (states.size > 1) return "profile-sensitive";
  if (states.has("fail")) return "consistent failure";
  return states.has("pass") ? "passing" : "skipped";
}

export function compact(row) {
  const { id, file, samples, verdict } = row;
  return {
    id,
    file,
    verdict,
    observations: samples.map((s) => s.tz + "=" + s.status),
    error: samples.find((s) => s.status === "fail")?.message ?? "",
  };
}

export function reproduce(run, rows, decision) {
  const suspects = rows.filter((r) =>
    r.samples.some((s) => s.status === "fail"),
  );
  const id = Number(/^\s*(\d+)\b/.exec(decision)?.[1]);
  const target =
    suspects.find((r) => r.id === id) ??
    suspects[0] ??
    rows[(run.state.round - 1) % rows.length];
  const failed =
    target.samples.find((s) => s.status === "fail") ?? target.samples[0];
  const control = target.samples.find((s) => s.status === "pass") ?? failed;
  const replay = [failed, failed, control, control].map(({ tz, seed }, i) =>
    trial(
      run,
      run.state.round + "-replay-" + target.id + "-" + i,
      target.file,
      { tz, seed },
    ),
  );
  return {
    ...target,
    verdict: classify([...target.samples, ...replay]),
    replay,
  };
}
