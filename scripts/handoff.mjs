const COUNTERS = {
  "round.done": "rounds",
  "test.finish": "trials",
  "model.reply": "replies",
  "round.error": "retries",
  "shift.resume": "resumes",
};

export function handoff(events) {
  const summary = {
    rounds: 0,
    trials: 0,
    replies: 0,
    throttles: 0,
    retries: 0,
    resumes: 0,
    finished: false,
  };
  for (const record of events) {
    if (record.event === "model.http") {
      if (record.status === 429) summary.throttles += 1;
    } else if (record.event === "shift.done") {
      summary.finished = true;
    } else if (Object.hasOwn(COUNTERS, record.event)) {
      summary[COUNTERS[record.event]] += 1;
    }
  }
  return summary;
}
