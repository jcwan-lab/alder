import hashlib
from pathlib import Path

import pytest

from packages.executor.errors import ProtectedPathError, SandboxEscapeError, SymlinkEscapeError
from packages.executor.sandbox import SandboxPolicy


@pytest.mark.parametrize(
    "name", ["", "../outside", "/private/a", "C:/a", "a//b", "a/../b", "./a", "a\\b", "a\0b"]
)
def test_path_syntax(box: SandboxPolicy, name: str) -> None:
    with pytest.raises(SandboxEscapeError):
        box.resolve(name)


@pytest.mark.parametrize("name", [".DS_Store", ".git/config", "archive/.env"])
def test_protected(box: SandboxPolicy, name: str) -> None:
    with pytest.raises(ProtectedPathError):
        box.resolve(name)


def test_outside_and_dangling_links(box: SandboxPolicy, tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    private = outside / "private.txt"
    private.write_bytes(b"secret")
    invoice = box.root / "invoice.txt"
    invoice.write_bytes(b"invoice")
    (box.root / "link").symlink_to(outside)
    (box.root / "dangling").symlink_to(outside / "missing")
    assert box.resolve("invoice.txt") == invoice
    for name in ("link/private.txt", "dangling", "link/new.txt"):
        with pytest.raises(SymlinkEscapeError):
            box.move("invoice.txt", name, hashlib.sha256(b"invoice").hexdigest(), create=True)
        with pytest.raises(SymlinkEscapeError):
            box.check_hash(name, "0" * 64)
    assert private.read_bytes() == b"secret" and invoice.read_bytes() == b"invoice"
    assert list(outside.iterdir()) == [private]


def test_root_replaced(box: SandboxPolicy) -> None:
    box.root.rename(box.root.with_name("other"))
    box.root.mkdir()
    with pytest.raises(SandboxEscapeError):
        box.resolve("a")
