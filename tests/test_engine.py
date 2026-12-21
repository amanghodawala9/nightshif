import asyncio
import json
import time

import pytest

from nightshift import workspace as fs
from nightshift.cli import exclusive
from nightshift.engine import Runner
from nightshift.provider import Unavailable
from nightshift.storage import Store, new_job

PLAN = {"steps": ["Produce file"]}
WRITE = {
    "action": "write",
    "path": "answer.txt",
    "content": "hello",
    "note": "First draft",
}
DONE = {"action": "complete", "note": "Written"}
OK = {"approved": True, "feedback": "Confirmed content"}


class Clock:
    def __init__(self):
        self.now = time.time()

    async def sleep(self, seconds):
        self.now += seconds


@pytest.fixture
def job(tmp_path):
    store = Store(tmp_path)
    store.root.mkdir()
    clock = Clock()
    state = new_job("Produce a file", "fake", 8, 480, 60, ["answer.txt"], "")
    state["deadline"] = clock.now + 8 * 3600
    store.save(state, "created")
    return store, clock


def run(job, responses):
    store, clock = job
    responses = iter(responses)

    async def model(system, data, timeout):
        assert "JSON" in system
        assert json.loads(data)["goal"]
        assert 0 < timeout <= 180
        item = next(responses)
        if isinstance(item, Exception):
            raise item
        return (item if isinstance(item, str) else json.dumps(item)), {
            "input_tokens": 3,
            "output_tokens": 2,
        }

    return asyncio.run(Runner(store, model, lambda: clock.now, clock.sleep).run())


def test_overnight_480_turns(job):
    store, clock = job
    before = clock.now
    result = run(
        job,
        [PLAN]
        + [{**WRITE, "content": f"Revision {i}"} for i in range(477)]
        + [DONE, OK],
    )
    assert result["status"] == "done" and result["calls"] == 480
    assert clock.now - before == 479 * 60
    assert store.load()["input"] == 1440
    assert (store.root / "answer.txt").read_text() == "Revision 476"
    assert "Confirmed content" in (store.path / "report.md").read_text()


def test_deadline_and_outage(job):
    store, clock = job
    deadline = store.load()["deadline"]
    state = run(job, [Unavailable("429", delay=600)] * 50)
    assert clock.now == deadline
    assert state["status"] == "paused" and state["calls"] == 48
    assert "Deadline" in state["reason"]


def test_malformed_rate_limit_then_repair(job):
    result = run(
        job,
        [
            Unavailable("429"),
            "malformed",
            PLAN,
            DONE,
            WRITE,
            DONE,
            {"approved": False, "feedback": "Capitalize"},
            {
                "action": "replace",
                "path": "answer.txt",
                "old": "hello",
                "content": "Hello",
                "note": "Fixed",
            },
            DONE,
            OK,
        ],
    )
    assert result["reviews"] == 2
    assert result["status"] == "done"
    assert (job[0].root / "answer.txt").read_text() == "Hello"


def test_crash_after_file_write(job, monkeypatch):
    store, clock = job
    write = fs.write

    def crash(*args):
        write(*args)
        raise RuntimeError("simulated power loss")

    with monkeypatch.context() as patch:
        patch.setattr(fs, "write", crash)
        with pytest.raises(RuntimeError, match="power loss"):
            run(job, [PLAN, WRITE])
    assert store.load()["pending"]["action"] == "write"
    result = run((Store(store.path), clock), [DONE, OK])
    assert result["status"] == "done" and result["calls"] == 4


def test_stop_during_request_preserves_decision(job):
    store, _clock = job

    def pause():
        (store.path / "stop").touch()
        yield PLAN

    assert run(job, pause())["status"] == "paused"
    j = store.load()
    assert j["pending"] == PLAN
    (store.path / "stop").unlink()
    j["status"] = "ready"
    store.save(j, "resumed")
    assert run(job, [WRITE, DONE, OK])["calls"] == 4


def test_no_duplicate_worker(job):
    with (
        exclusive(job[0]),
        pytest.raises(ValueError, match="already"),
        exclusive(job[0]),
    ):
        pytest.fail("Lock acquired twice")


def test_non_transient_failure_and_attempt_limit(job):
    store, _ = job
    assert run(job, [Unavailable("401", False)])["status"] == "blocked"
    state = store.load()
    state.update(status="ready", limit=2)
    store.save(state, "resumed")
    result = run(job, [PLAN])
    assert result["status"] == "paused" and result["calls"] == 2
    assert result["phase"] == "work"


def test_stall_replanning(job):
    read = {"action": "read", "path": "missing.md", "note": "Looking for input"}
    state = run(job, ([PLAN] + [read] * 12) * 3)
    assert state["status"] == "blocked"
    assert "replans" in state["reason"]


def test_protect_user_check_and_require_pass(job):
    store, _ = job
    j = store.load()
    j.update(test="check.py", protected="check.py")
    store.save(j, "created")
    fs.write(store.root, "check.py", "assert open('answer.txt').read() == 'hello'")
    result = run(
        job,
        [
            PLAN,
            {**WRITE, "path": "check.py"},
            {**WRITE, "content": "bad"},
            DONE,
            WRITE,
            DONE,
            OK,
        ],
    )
    assert result["reviews"] == 1
    assert result["status"] == "done"
    assert (store.root / "check.py").read_text().startswith("assert")


def test_long_reading_task_carries_notes_across_context_windows(job):
    store, _ = job
    actions = []
    for n in range(20):
        filename = f"chapter-{n}.txt"
        fs.write(store.root, filename, f"Chapter {n}")
        actions.append({"action": "read", "path": filename, "note": "Collect evidence"})
    actions[0]["memory"] = "Keep the original chapter numbers."
    result = run(job, [PLAN, *actions, WRITE, DONE, OK])
    assert len(result["history"]) == 8
    assert result["memory"] == actions[0]["memory"]
    assert result["status"] == "done"


def test_looping_edits_trigger_replanning(job):
    actions = [{**WRITE, "content": str(i % 2)} for i in range(14)]
    result = run(job, [PLAN, *actions, PLAN, WRITE, DONE, OK])
    assert result["status"] == "done"
    assert sum(kind == "plan" for _, kind, _ in job[0].events(100)) == 2


def test_dashboard_escapes_model_output(job):
    store, _ = job
    state = run(
        job,
        [PLAN, WRITE, DONE, {"approved": True, "feedback": "<script>bad()</script>"}],
    )
    assert state["status"] == "done"
    page = (store.path / "index.html").read_text()
    assert "<script>" not in page and "&lt;script&gt;" in page
    assert 'http-equiv="refresh"' not in page
