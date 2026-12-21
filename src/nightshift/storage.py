import json
import os
import sqlite3
import time
from datetime import datetime
from pathlib import Path

from .dashboard import render


def stamp(timestamp):
    return datetime.fromtimestamp(timestamp).astimezone().isoformat(timespec="seconds")


class Store:
    """One SQLite transaction couples every state transition with its audit record."""

    def __init__(self, path: Path):
        self.path = path
        self.root = path / "work"
        self.db = sqlite3.connect(path / "state.db", timeout=10)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS checkpoint(id INTEGER PRIMARY KEY, data TEXT);
            CREATE TABLE IF NOT EXISTS events(
                id INTEGER PRIMARY KEY, at REAL, kind TEXT, detail TEXT,
                calls INTEGER, input_tokens INTEGER, output_tokens INTEGER);
        """)

    def load(self):
        return json.loads(
            self.db.execute("SELECT data FROM checkpoint WHERE id=1").fetchone()[0]
        )

    def save(self, job, kind, detail=""):
        with self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO checkpoint VALUES(1,?)", (json.dumps(job),)
            )
            self.db.execute(
                "INSERT INTO events(at,kind,detail,calls,input_tokens,output_tokens) VALUES(?,?,?,?,?,?)",
                (
                    time.time(),
                    kind,
                    detail[:1500],
                    job["calls"],
                    job["input"],
                    job["output"],
                ),
            )
        if kind not in ("decision", "prepared"):
            self.report(job)

    def events(self, limit):
        return reversed(
            self.db.execute(
                "SELECT at,kind,detail FROM events ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        )

    def report(self, j):
        lines = [
            "# Nightshift · " + self.path.name,
            "",
            j["goal"],
            "",
            f"**{j['status'].upper()}** · {j['reason']}",
            "",
            (
                f"Model `{j['model']}` · {j['calls']} API attempts · "
                f"{j['input']:,} input / {j['output']:,} output tokens reported"
            ),
            "",
            f"Started {stamp(j['created'])} · Deadline {stamp(j['deadline'])}",
            "",
            "## Milestones",
            "",
        ]
        lines += [f"- [x] {item}" for item in j["completed"]]
        lines += [f"- [ ] {item}" for item in j["plan"]]
        lines += ["", "## Deliverables", ""] + [
            f"- `work/{name}`" for name in j["changed"]
        ]
        lines += [
            "",
            "## Last verification",
            "",
            "    " + j["checks"].replace("\n", "\n    "),
            "",
            "## Recent activity",
            "",
        ]
        lines += [
            f"- {stamp(t)} **{kind}** {msg.splitlines()[0][:240] if msg else ''}"
            for t, kind, msg in self.events(12)
        ]
        tmp = self.path / ".report.tmp"
        tmp.write_text("\n".join(lines) + "\n")
        os.replace(tmp, self.path / "report.md")
        retries = self.db.execute(
            "SELECT COUNT(*) FROM events WHERE kind='retry'"
        ).fetchone()[0]
        tmp.write_text(render(j, self.path.name, list(self.events(12)), retries))
        os.replace(tmp, self.path / "index.html")


def new_job(goal, model, hours, calls, interval, required, test):
    now = time.time()
    return {
        "goal": goal,
        "model": model,
        "created": now,
        "deadline": now + 3600 * hours,
        "limit": calls,
        "interval": interval,
        "required": required,
        "test": test,
        "calls": 0,
        "input": 0,
        "output": 0,
        "status": "ready",
        "reason": "",
        "phase": "plan",
        "plan": [],
        "completed": [],
        "changed": [],
        "history": [],
        "checks": "No checks yet.",
        "pending": None,
        "next_call": 0,
        "failures": 0,
        "invalid": 0,
        "stale": 0,
        "replans": 0,
        "reviews": 0,
        "feedback": "",
    }
