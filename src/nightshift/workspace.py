"""File tools for an isolated copy of the task, plus read-only Python checks."""

import json
import os
import shutil
import signal
import subprocess
import tempfile
from pathlib import Path

MAX_FILE = 256_000
MAX_TOTAL = 8_000_000
MAX_FILES = 500
TEXT = {
    ".py",
    ".txt",
    ".md",
    ".rst",
    ".csv",
    ".json",
    ".toml",
    ".yaml",
    ".yml",
    ".css",
    ".html",
    ".js",
    ".ts",
    ".tsx",
    ".jsx",
    ".sql",
    ".xml",
    ".go",
    ".rs",
    ".sh",
}
SKIP = {"node_modules", "venv", "dist", "build", "__pycache__", "target"}
PRIVATE = {"credentials", "secrets", "id_rsa", "token", "private_key"}


def resolve(root: Path, name: str) -> Path:
    parts = name.split("/")
    if (
        len(name) > 240
        or not name.isprintable()
        or "\\" in name
        or any(
            not p or p.startswith(".") or p in SKIP or Path(p).stem.lower() in PRIVATE
            for p in parts
        )
    ):
        raise ValueError("Use a relative, non-hidden file path inside the workspace.")
    path = root
    for part in parts:
        path = path / part
        if path.is_symlink():
            raise ValueError("Symbolic links are not allowed.")
    if path.exists() and (not path.is_file() or path.stat().st_nlink != 1):
        raise ValueError("Expected a regular file.")
    return path


def inventory(root: Path) -> dict[str, int]:
    result = {}
    for directory, dirs, files in root.walk():
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SKIP]
        for name in sorted(files):
            if name.startswith(".pending-"):
                continue
            rel = (directory / name).relative_to(root).as_posix()
            path = resolve(root, rel)
            result[rel] = path.stat().st_size
    return dict(sorted(result.items()))


def copy_input(source: Path, root: Path):
    if not source.is_dir() or source.resolve().is_relative_to(root.resolve()):
        raise ValueError("Input must be an existing task directory.")
    count = total = 0
    for directory, dirs, files in source.walk():
        dirs[:] = [
            d
            for d in dirs
            if not d.startswith(".")
            and d not in SKIP
            and (directory / d).resolve() != root.resolve()
        ]
        for name in files:
            if name.startswith(".") or Path(name).suffix.lower() not in TEXT:
                continue
            rel = (directory / name).relative_to(source).as_posix()
            path = resolve(source, rel)
            size = path.stat().st_size
            count += 1
            total += size
            if size > MAX_FILE or total > MAX_TOTAL or count > MAX_FILES:
                raise ValueError("Input too large. Select a smaller task directory.")
            dest = resolve(root, rel)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(path.read_text(encoding="utf-8").encode())


def read(path: Path) -> str:
    if path.stat().st_size > MAX_FILE:
        raise ValueError("File exceeds size limit.")
    return path.read_text(encoding="utf-8")


def write(root: Path, name: str, content: str) -> str:
    dest = resolve(root, name)
    data = content.encode()
    sizes = inventory(root)
    sizes[name] = len(data)
    if (
        len(data) > MAX_FILE
        or sum(sizes.values()) > MAX_TOTAL
        or len(sizes) > MAX_FILES
    ):
        raise ValueError("Workspace or file size limit reached.")
    if not content.strip() or "\0" in content:
        raise ValueError("Provide non-empty text.")
    if dest.exists() and dest.read_bytes() == data:
        return "Unchanged"
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        dir=dest.parent, prefix=".pending-", delete=False
    ) as tmp:
        tmp.write(data)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, dest)
    return f"Saved {len(data)} bytes"


def run_python(root: Path, name: str, timeout: float = 30) -> tuple[bool, str]:
    """No shell, no inherited keys, no host home, no network, no writable task mount."""
    if not name.endswith(".py") or not resolve(root, name).is_file():
        return False, "Expected an existing .py script."
    if not shutil.which("bwrap") or not shutil.which("prlimit"):
        return False, "Checks need Linux bubblewrap and prlimit."
    runner = (
        "import sys, runpy; sys.path.insert(0,'/work'); "
        "sys.argv=sys.argv[1:]; runpy.run_path(sys.argv[0],run_name='__main__')"
    )
    cmd = [
        "bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--cap-drop",
        "ALL",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--tmpfs",
        "/tmp",
        "--ro-bind",
        str(root.resolve()),
        "/work",
        "--chdir",
        "/work",
        "/usr/bin/prlimit",
        "--cpu=15",
        "--as=536870912",
        "--fsize=1048576",
        "--nproc=64",
        "--nofile=64",
        "--",
        "/usr/bin/python3",
        "-I",
        "-B",
        "-S",
        "-c",
        runner,
        "/work/" + name,
    ]
    with tempfile.TemporaryFile() as out:
        proc = subprocess.Popen(
            cmd,
            env={"PATH": "/usr/bin:/bin", "HOME": "/tmp"},
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=out,
            start_new_session=True,
        )
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            return False, "Check timed out."
        out.seek(0)
        return proc.returncode == 0, f"Exit {proc.returncode}: " + out.read(
            4000
        ).decode(errors="replace")


def verify(
    root: Path, required: list[str], test: str, changed: list[str], timeout: float
):
    """Deterministic gates run before the reviewer gets a vote."""
    if not changed:
        return False, "Write the deliverable into the workspace first."
    for name in set(required + changed):
        content = read(resolve(root, name))
        if not content.strip():
            return False, f"{name} is empty."
        if name.endswith(".py"):
            compile(content, name, "exec")
        if name.endswith(".json"):
            json.loads(content)
    if test:
        return run_python(root, test, timeout)
    return (
        True,
        "Files present and nonempty. Python syntax and JSON checked where applicable.",
    )
