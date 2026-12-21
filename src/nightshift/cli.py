"""Command-line lifecycle and user-service launcher."""

import argparse
import asyncio
import fcntl
import json
import math
import os
import re
import secrets
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from . import DEFAULT_MODEL
from . import workspace as fs
from .storage import Store, new_job, stamp

BASE = Path.cwd() / ".nightshift"


def positive(value):
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError("must be positive and finite")
    return number


def count(value):
    if int(value) <= 0:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return int(value)


def name(value):
    if not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_-]{0,48}", value):
        raise argparse.ArgumentTypeError("use letters, digits, hyphens and underscores")
    return value


def options():
    p = argparse.ArgumentParser(
        prog="nightshift", description="Run resumable local tasks on TokenRouter."
    )
    sub = p.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="start a job")
    run.add_argument("goal")
    run.add_argument(
        "--id",
        type=name,
        default=time.strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(2),
    )
    run.add_argument("--model", default=DEFAULT_MODEL)
    run.add_argument(
        "--input", type=Path, help="copy a dedicated directory of shareable text files"
    )
    run.add_argument("--require", action="append", default=[], metavar="FILE")
    run.add_argument(
        "--test", default="", help="Python script required to pass before completion"
    )
    run.add_argument("--hours", type=positive, default=8)
    run.add_argument(
        "--max-calls", type=count, default=480, help="includes failures and retries"
    )
    run.add_argument(
        "--interval",
        type=positive,
        default=60,
        help="minimum seconds between API starts",
    )
    resume = sub.add_parser("resume", help="continue a paused or interrupted job")
    resume.add_argument("--hours", type=positive, help="set a fresh deadline from now")
    resume.add_argument("--model", help="switch to a different model ID")
    resume.add_argument("--add-calls", type=count, default=0)
    pause = sub.add_parser("pause", help="request a pause after the current operation")
    status = sub.add_parser("status", help="show progress and recent activity")
    status.add_argument("--watch", action="store_true")
    status.add_argument("--json", action="store_true")
    worker = sub.add_parser("worker", help="recover an already scheduled job")
    sub.add_parser(
        "configure", help="save or replace a TokenRouter key using a hidden prompt"
    )
    sub.add_parser("models", help="list available TokenRouter model IDs")
    sub.add_parser("list", help="show job IDs")
    for parser in (resume, pause, status, worker):
        parser.add_argument("id", type=name)
    for parser in (run, resume):
        parser.add_argument(
            "--background", action="store_true", help="launch a systemd user service"
        )
        parser.add_argument(
            "--keep-awake",
            action="store_true",
            help="inhibit idle sleep during the service",
        )
    return p.parse_args()


@contextmanager
def exclusive(store):
    with (store.path / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("A worker already holds this job.") from None
        yield


def locked(store):
    try:
        with exclusive(store):
            return False
    except ValueError:
        return True


def background(store, keep_awake):
    unit = "nightshift-" + store.path.name
    cmd = [
        "systemd-run",
        "--user",
        "--collect",
        "--unit=" + unit,
        "--working-directory=" + str(Path.cwd()),
        "--property=UnsetEnvironment=TOKENROUTER_API_KEY",
        "--property=Restart=on-failure",
        "--property=RestartSec=15s",
        "--property=StartLimitBurst=4",
        "--property=StartLimitIntervalSec=300",
        "--property=UMask=0077",
        "--property=MemoryMax=1G",
        "--property=TasksMax=96",
        "--property=Type=exec",
    ]
    if keep_awake:
        cmd += [
            "systemd-inhibit",
            "--what=idle:sleep",
            "--why=Nightshift job",
            "--mode=block",
        ]
    cmd += [sys.executable, "-m", "nightshift.cli", "worker", store.path.name]
    subprocess.run(cmd, check=True)
    print(f"Follow with uv run nightshift status {store.path.name} --watch")


def show(store, raw=False):
    j = store.load()
    state = j["status"]
    if state == "running" and not locked(store):
        state = "interrupted"
    if raw:
        print(
            json.dumps(
                {**j, "status": state, "history": None, "pending": bool(j["pending"])}
            )
        )
    else:
        print(f"{store.path.name}  {state.upper()}  ·  {j['phase']}  ·  {j['reason']}")
        print(
            f"{len(j['completed'])} milestones complete, {len(j['plan'])} remaining  |  "
            f"{j['calls']}/{j['limit']} requests  |  {j['input'] + j['output']:,} reported tokens"
        )
        print("Deadline", stamp(j["deadline"]))
        if j["plan"]:
            print("Current", j["plan"][0])
        for t, kind, msg in store.events(7):
            line = msg.splitlines()[0] if msg else ""
            print(
                f"  {time.strftime('%H:%M:%S', time.localtime(t))}  {kind:11} {line[:150]}"
            )
        print("Files ", store.root)
        print("Report", store.path / "report.md")
        print("Monitor", store.path / "index.html")
    return state


def create(args):
    path = BASE / args.id
    if not args.goal.strip() or len(args.goal) > 12000:
        raise ValueError("Give a goal of 1–12000 characters.")
    if args.test and not args.test.endswith(".py"):
        raise ValueError("--test must identify a Python file.")
    for file in args.require + ([args.test] if args.test else []):
        fs.resolve(path / "work", file)
    path.mkdir(parents=True, exist_ok=False)
    store = Store(path)
    store.root.mkdir()
    try:
        if args.input:
            fs.copy_input(args.input, store.root)
        j = new_job(
            args.goal,
            args.model,
            args.hours,
            args.max_calls,
            args.interval,
            args.require,
            args.test,
        )
        if args.test and fs.resolve(store.root, args.test).exists():
            j["protected"] = args.test
        store.save(j, "created", args.goal)
    except Exception:
        import shutil

        shutil.rmtree(path)
        raise
    print(f"Job {args.id}  ·  {path}", flush=True)
    return store


def main():
    os.umask(0o077)
    args = options()
    try:
        if args.cmd == "configure":
            from .provider import configure

            configure()
            return 0
        if args.cmd == "models":
            from .provider import models

            print("\n".join(models()))
            return 0
        if args.cmd == "list":
            for db in sorted(BASE.glob("*/state.db")):
                store = Store(db.parent)
                j = store.load()
                state = (
                    "interrupted"
                    if j["status"] == "running" and not locked(store)
                    else j["status"]
                )
                print(
                    f"{db.parent.name:25} {state:12} {j['goal'].splitlines()[0][:85]}"
                )
            return 0
        if args.cmd != "run":
            if not (BASE / args.id / "state.db").is_file():
                raise ValueError("Unknown job. Run nightshift list.")
            store = Store(BASE / args.id)
        if args.cmd == "status":
            while True:
                status = show(store, args.json)
                if not args.watch or status not in ("ready", "running"):
                    return 0
                time.sleep(5)
                if not args.json and sys.stdout.isatty():
                    print("\033[2J\033[H", end="")
        if args.cmd == "pause":
            (store.path / "stop").touch()
            print("Pause requested. The current API call may take up to 180 seconds.")
            return 0
        from .provider import TOKEN_FILE, TokenRouter, token

        if args.cmd != "worker":
            token()
            if args.keep_awake and not args.background:
                raise ValueError("--keep-awake requires --background.")
            if args.background and (
                not TOKEN_FILE.exists()
                or TOKEN_FILE.stat().st_mode & 0o077
                or TOKEN_FILE.read_text().strip() != token()
            ):
                raise ValueError(
                    "Background jobs use ~/.config/nightshift/token (mode 600)."
                )
        if args.cmd == "run":
            store = create(args)
        if args.cmd == "resume":
            with exclusive(store):
                j = store.load()
                if j["status"] == "done":
                    raise ValueError("Job already finished.")
                if args.model:
                    j["model"] = args.model
                if args.hours:
                    j["deadline"] = time.time() + args.hours * 3600
                j["limit"] += args.add_calls
                if j["deadline"] <= time.time():
                    raise ValueError("Deadline expired. Use --hours to renew it.")
                if (
                    j["calls"] >= j["limit"]
                    and not j["pending"]
                    and j["phase"] != "verify"
                ):
                    raise ValueError("Use --add-calls to raise the request limit.")
                if j["status"] == "blocked":
                    j.update(
                        invalid=0, reviews=0, replans=0, stale=0, feedback=j["reason"]
                    )
                j.update(status="ready", reason="")
                (store.path / "stop").unlink(missing_ok=True)
                store.save(j, "resumed", stamp(j["deadline"]))
        if getattr(args, "background", False):
            background(store, args.keep_awake)
            return 0
        from .engine import Runner

        with exclusive(store):
            j = store.load()
            if args.cmd == "worker" and j["status"] not in ("ready", "running"):
                return 0
            try:
                result = asyncio.run(Runner(store, TokenRouter(j["model"])).run())
            except KeyboardInterrupt:
                result = store.load()
                result.update(status="paused", reason="Interrupted by keyboard")
                store.save(result, "paused", result["reason"])
        show(store)
        return 0 if args.cmd == "worker" or result["status"] == "done" else 2
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        print(f"nightshift: {e}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
