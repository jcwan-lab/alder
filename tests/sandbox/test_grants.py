"""Exercise live grants against synthetic directories without the app or executor."""

from dataclasses import replace
from pathlib import Path

import pytest
from pydantic import ValidationError

from alder.contracts.sandbox import ReadScope, ReadStep
from alder.sandbox.grants import ReadGrant
from alder.sandbox.policy import PathPolicy, SandboxEscapeError


@pytest.fixture
def scope(tmp_path: Path) -> ReadScope:
    root = tmp_path / "selected"
    root.mkdir()
    (root / "note.txt").write_text("local")
    return ReadScope(
        run_id="1" * 32, step=ReadStep.PLANNING, version=2, root=PathPolicy(root).identity
    )


@pytest.mark.parametrize(
    "change",
    [
        {"version": True},
        {"version": 0},
        {"run_id": ""},
        {"step": "approve"},
        {"write": True},
        {"root": {}},
    ],
)
def test_scope_rejects_invalid_fields(scope: ReadScope, change: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ReadScope.model_validate({**scope.model_dump(), **change})


def test_scope_requires_identity_and_cannot_be_rebound(scope: ReadScope, tmp_path: Path) -> None:
    with pytest.raises(ValidationError):
        ReadScope.model_validate(scope.model_dump(exclude={"root"}))
    grant = ReadGrant(scope)
    for other in (
        scope.model_copy(update={"run_id": "2" * 32}),
        scope.model_copy(update={"step": ReadStep.SAMPLE}),
        scope.model_copy(update={"version": 3}),
        scope.model_copy(update={"root": PathPolicy(tmp_path).identity}),
    ):
        with pytest.raises(PermissionError):
            grant.bind(other)
    reader = grant.bind(scope)
    assert {name for name in dir(reader) if not name.startswith("_")} == {
        "check_access",
        "read",
        "scan",
    }
    (entry,) = reader.scan(1).entries
    assert reader.read(entry) == b"local"
    grant.revoke()
    grant.revoke()
    with pytest.raises(PermissionError):
        reader.read(entry)
    with pytest.raises(PermissionError):
        grant.bind(scope)


def test_new_reader_cannot_reuse_previous_entries(scope: ReadScope) -> None:
    first = ReadGrant(scope)
    (old,) = first.bind(scope).scan(1).entries
    first.revoke()
    fresh = ReadGrant(scope).bind(scope)
    with pytest.raises(PermissionError):
        fresh.read(old)
    (new,) = fresh.scan(1).entries
    assert fresh.read(new) == b"local"
    for path in ("../outside", "/outside", ".hidden"):
        with pytest.raises(PermissionError):
            fresh.read(replace(new, relpath=path))


def test_replacement_before_issuance_does_not_reauthorize(scope: ReadScope) -> None:
    root = Path(scope.root.path)
    root.rename(root.with_name("old"))
    root.mkdir()
    with pytest.raises(PermissionError):
        ReadGrant(scope)


def test_read_walk_cannot_create_or_escape(scope: ReadScope) -> None:
    policy = PathPolicy(Path(scope.root.path))
    with pytest.raises(FileNotFoundError), policy.open_directory(policy.root / "missing"):
        pytest.fail("Unexpected creation")
    assert not (policy.root / "missing").exists()
    with pytest.raises(SandboxEscapeError):
        policy.resolve("../outside")
    folder = policy.root / "child"
    folder.mkdir()
    checked = policy.resolve("child")
    folder.rmdir()
    folder.symlink_to(policy.root.parent)
    with pytest.raises(OSError), policy.open_directory(checked):
        pytest.fail("Replaced directory opened")
