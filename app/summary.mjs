const VERDICTS_BY_SEVERITY = [
  "intermittent",
  "profile-sensitive",
  "consistent failure",
  "passing",
  "skipped",
];

const VERDICT_FOR_STATUS = {
  pass: "passing",
  fail: "consistent failure",
  skipped: "skipped",
};

const COUNTED_STATUSES = ["pass", "fail", "skipped"];

const VARIABLE_VERDICT = "varies by round";

export function summarize(rounds) {
  const entriesByFile = new Map();
  for (const round of rounds || []) {
    if (!round) continue;
    collectRoundRows(entriesByFile, round);
    collectRoundReplay(entriesByFile, round);
  }
  return Array.from(entriesByFile.values(), finalizeEntry).sort(compareEntries);
}

function collectRoundRows(entriesByFile, round) {
  for (const row of round.rows || []) {
    if (!row || !row.file) continue;
    const entry = getEntry(entriesByFile, row.file);
    addCounts(entry, row.outcomes);
    retainVerdict(entry, row.verdict);
  }
}

function collectRoundReplay(entriesByFile, round) {
  const file = round.file;
  if (!file) return;
  const replayStatuses = readableStatuses(round.replay);
  const hasRoundVerdict = isKnownVerdict(round.verdict);
  if (
    !entriesByFile.has(file) &&
    replayStatuses.length === 0 &&
    !hasRoundVerdict
  )
    return;
  const entry = getEntry(entriesByFile, file);
  addCounts(entry, replayStatuses);
  for (const status of replayStatuses) {
    retainVerdict(entry, VERDICT_FOR_STATUS[status]);
  }
  retainVerdict(entry, round.verdict);
}

function readableStatuses(replay) {
  const statuses = [];
  for (const item of replay || []) {
    if (item && COUNTED_STATUSES.includes(item.status))
      statuses.push(item.status);
  }
  return statuses;
}

function addCounts(entry, statuses) {
  for (const status of statuses || []) {
    if (COUNTED_STATUSES.includes(status)) entry[status] += 1;
  }
}

function retainVerdict(entry, verdict) {
  if (!isKnownVerdict(verdict)) return;
  const current = entry.verdict;
  if (
    !isKnownVerdict(current) ||
    severityIndex(verdict) < severityIndex(current)
  ) {
    entry.verdict = verdict;
  }
}

function getEntry(entriesByFile, file) {
  if (!entriesByFile.has(file)) {
    entriesByFile.set(file, {
      file,
      pass: 0,
      fail: 0,
      skipped: 0,
      verdict: null,
    });
  }
  return entriesByFile.get(file);
}

function finalizeEntry(entry) {
  return {
    file: entry.file,
    pass: entry.pass,
    fail: entry.fail,
    skipped: entry.skipped,
    verdict: finalVerdict(entry),
  };
}

function finalVerdict(entry) {
  const retained = isKnownVerdict(entry.verdict)
    ? entry.verdict
    : inferVerdict(entry);
  if (variesAcrossRounds(entry, retained)) return VARIABLE_VERDICT;
  return retained;
}

function inferVerdict(entry) {
  if (entry.fail > 0) return "consistent failure";
  if (entry.pass > 0) return "passing";
  return "skipped";
}

function variesAcrossRounds(entry, retainedVerdict) {
  const passesAndFails = entry.pass > 0 && entry.fail > 0;
  const alreadySevere =
    retainedVerdict === "intermittent" ||
    retainedVerdict === "profile-sensitive";
  return passesAndFails && !alreadySevere;
}

function compareEntries(a, b) {
  if (b.fail !== a.fail) return b.fail - a.fail;
  if (a.file < b.file) return -1;
  if (a.file > b.file) return 1;
  return 0;
}

function severityIndex(verdict) {
  return VERDICTS_BY_SEVERITY.indexOf(verdict);
}

function isKnownVerdict(verdict) {
  return severityIndex(verdict) !== -1;
}
