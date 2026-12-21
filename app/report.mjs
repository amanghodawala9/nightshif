import { join, basename } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { load, save } from "./files.mjs";
import { summarize } from "./summary.mjs";

function escape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function trail(dir) {
  const log = join(dir, "steps.jsonl");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    })
    .filter((e) =>
      [
        "round.error",
        "shift.resume",
        "demo.kill",
        "round.done",
        "shift.start",
        "shift.done",
      ].includes(e.event),
    );
}

function details(round) {
  const profile =
    round.replay.find((r) => r.status === "fail") ?? round.replay[0];
  const command =
    "TZ=" +
    profile.tz +
    " NIGHTSHIFT_SEED=" +
    profile.seed +
    ' node --test -- "./' +
    round.file +
    '"';
  return {
    command,
    diagnostic: profile.message || "No repeated failure in this replay.",
  };
}

function markdown(s, rows, events) {
  const lines = [
    "# Nightshift · " + s.status,
    "",
    s.demo ? "Scripted demo with real tests" : s.model,
    "",
    "Started " + s.started,
    pending(s),
    "Latest project gate · " + s.gate,
    "",
    "| File | Pass | Fail | Skip | Observed |",
    "|---|---:|---:|---:|---|",
  ];
  for (const r of rows)
    lines.push(
      "| " + [r.file, r.pass, r.fail, r.skipped, r.verdict].join(" | ") + " |",
    );
  for (const round of s.results) {
    const { command, diagnostic } = details(round);
    lines.push(
      "",
      "## Round " + round.round + " · " + round.file,
      round.end,
      "",
      "Scout · " + round.choice,
      "",
      "    " + diagnostic,
      "",
      "Doctor · " + round.note,
      "",
      "To reproduce from a trusted suite directory, run",
      "",
      "    " + command,
    );
  }
  lines.push(
    "",
    "## Activity",
    "",
    ...events.map((e) => "- " + e.at + " · " + e.event + " · round " + e.round),
  );
  return lines.join("\n");
}

function tableRow(row) {
  const { pass, fail, skipped } = row;
  const width = Math.round((100 * fail) / (pass + fail + skipped));
  return `<tr><td><code>${escape(row.file)}</code></td><td>${escape(row.verdict)}</td><td>${pass}</td><td>${fail}</td><td>${skipped}</td>
    <td><div class="bar"><div style="width:${width}%"></div></div></td></tr>`;
}

function plural(count, noun) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

function finding(round) {
  if (!round)
    return "<p>No round completed. Check steps.jsonl before restarting.</p>";
  const { diagnostic, command } = details(round);
  const replay = round.replay
    .map(
      (r) => `<span class="${r.status}">${escape(r.tz)} · ${r.status}</span>`,
    )
    .join(" ");
  return `<h2>${escape(round.file)}</h2><h3>Scout · hypothesis</h3><p>${escape(round.choice.replace(/^\d+\s+/, ""))}</p>
    <h3>Fresh replays</h3><div class="chips">${replay}</div><pre>${escape(diagnostic)}</pre>
    <h3>Doctor · suggested fix</h3><p>${escape(round.note)}</p>
    <h3>Reproduce in a trusted suite</h3><pre>${escape(command)}</pre>`;
}

function observations(run) {
  const s = run.state;
  if (!s.roundStart) return s.results;
  const base = join(run.dir, "round-" + s.round);
  const samples = load(base + "-samples.json");
  if (!samples) return s.results;
  const target = load(base + "-replay.json");
  return [
    ...s.results,
    {
      rows: samples.map((row) => ({
        file: row.file,
        verdict: row.verdict,
        outcomes: row.samples.map((o) => o.status),
      })),
      file: target?.file,
      verdict: target?.verdict,
      replay: target?.replay,
    },
  ];
}

function pending(s) {
  if (!s.roundStart) return "";
  const next = s.checkpoint?.nextNodeIds?.join(", ") || "input";
  const http = s.httpStatus ? " · HTTP " + s.httpStatus : "";
  const retry = s.retryAt
    ? " · next eligible " + new Date(s.retryAt).toISOString()
    : "";
  return (
    "Partial results · round " + s.round + " awaiting " + next + http + retry
  );
}

export function report(run) {
  const s = run.state;
  const rows = summarize(observations(run));
  const events = trail(run.dir);
  const count = rows.reduce((n, r) => n + r.pass + r.fail + r.skipped, 0);
  const failures = rows.filter((r) => r.fail).length;
  const latest = s.results.at(-1);
  const noun = failures === 1 ? "file" : "files";
  const heading = failures
    ? failures + " " + noun + " to review"
    : "No failures recorded";
  const log = events
    .slice(-12)
    .reverse()
    .map(
      (e) =>
        `<li><time>${escape(e.at.slice(11, 19))}</time> ${escape(e.event)} · ${e.round}</li>`,
    )
    .join("");
  const css = readFileSync(new URL("./report.css", import.meta.url), "utf8");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>Nightshift · ${escape(basename(run.dir))}</title><style>${css}</style>
  <main><header><b>NIGHTSHIFT</b><small>${s.demo ? "SCRIPTED DEMO" : "TOKENROUTER"} &nbsp; / &nbsp; ${escape(s.status.toUpperCase())}</small></header>
  <section class="hero"><small>MORNING REPORT &nbsp; / &nbsp; ${escape(basename(run.dir))}</small>
  <h1>${count ? heading : "Waiting for results"}</h1><div>${count} test executions · ${plural(s.results.length, "round")} · ${plural(s.restarts, "restart")}</div>
  <p>${escape(s.started)} → ${escape(latest?.end ?? "pending")}</p><div>${escape(pending(s))}</div></section>
  <section class="wide"><h2>Results by file</h2><table><thead><tr><th>File</th><th>Observed</th><th>Pass</th><th>Fail</th><th>Skip</th><th>Failure share</th></tr></thead>
  <tbody>${rows.map(tableRow).join("")}</tbody></table></section>
  <div class="grid"><section><small>LATEST INVESTIGATION</small>${finding(latest)}</section>
  <aside><section><small>SONARQUBE · PROJECT</small><h2>${escape(s.gate)}</h2><p>Latest default branch status. Proposed fixes require review.</p></section>
  <section><small>SHIFT LOG · UTC</small><ul>${log}</ul><a href="steps.jsonl">Full event log ↗</a></section></aside></div>
  <footer><a href="report.md">All rounds and reproduction steps ↗</a> · No source files changed</footer></main></html>`;
  save(join(run.dir, "report.md"), markdown(s, rows, events));
  save(join(run.dir, "index.html"), html);
}
