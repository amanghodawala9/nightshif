from pathlib import Path

import pytest

from nightshift import workspace as fs


@pytest.mark.parametrize(
    "name",
    [
        "../outside",
        "/tmp/evil",
        ".env",
        "a/../../a",
        "a\\b",
        "token",
        ".git/config",
        "foo\nbar",
    ],
)
def test_reject_unsafe_paths(tmp_path, name):
    with pytest.raises(ValueError):
        fs.write(tmp_path, name, "oops")


def test_reject_links(tmp_path):
    target = tmp_path / "secret"
    target.write_text("hidden")
    (tmp_path / "link").symlink_to(target)
    with pytest.raises(ValueError):
        fs.resolve(tmp_path, "link")
    (tmp_path / "hard").hardlink_to(target)
    with pytest.raises(ValueError):
        fs.resolve(tmp_path, "hard")


def test_python_isolation(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENROUTER_API_KEY", "sentinel")
    root = tmp_path / "work"
    root.mkdir()
    (tmp_path / "private.txt").write_text("hidden")
    fs.write(
        root,
        "check.py",
        """import os, socket
assert 'TOKENROUTER_API_KEY' not in os.environ
assert not os.path.exists('../private.txt')
assert not os.path.exists('/home')
assert not os.path.exists('/var/home')
assert len(socket.if_nameindex()) <= 1
try:
    open('output', 'w')
except OSError:
    print("read only")
else:
    raise AssertionError
""",
    )
    ok, msg = fs.run_python(root, "check.py")
    assert ok and "read only" in msg
    fs.write(root, "check.py", "while True: pass")
    assert fs.run_python(root, "check.py", 0.1) == (False, "Check timed out.")


def test_copy_does_not_modify_source(tmp_path):
    source = tmp_path / "input"
    dest = tmp_path / "work"
    source.mkdir()
    dest.mkdir()
    for file in ("a.txt", ".env", "archive.zip"):
        (source / file).write_text("first")
    fs.copy_input(source, dest)
    fs.write(dest, "a.txt", "second")
    assert (source / "a.txt").read_text() == "first"
    assert list(dest.iterdir()) == [Path(dest / "a.txt")]
