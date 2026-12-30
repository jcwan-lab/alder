"""Read retained task references from the desktop archive for project progress."""

import json
import os
import stat
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from alder.contracts.tasks import RunRef
from alder.storage.history import Conflict

_LIMIT = 64 * 1024 * 1024


def _archive(path: Path) -> dict[str, Any]:
    descriptor = os.open(
        path.with_name("desktop.json"), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    )
    with os.fdopen(descriptor, "rb") as stream:
        meta = os.fstat(stream.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_size > _LIMIT:
            raise ValueError("Unexpected archive")
        archive = json.loads(stream.read(_LIMIT + 1))
    if not isinstance(archive, dict) or archive.get("version") != 1:
        raise ValueError("Unknown local archive")
    return archive


@dataclass(frozen=True)
class LinkedRun:
    ref: RunRef
    started: int | None


def project_runs(path: Path | None, project: str) -> tuple[LinkedRun, ...]:
    """Join retained task references only. Never return chat text or titles."""
    if path is None:
        return ()
    try:
        data = _archive(path)["data"]
        reports = {
            (r["id"], r["chatId"]): r.get("projectId")
            for r in data["reports"]
            if r.get("retained") is True
            and (r.get("projectId") or r.get("linkedProjectId")) == project
        }
        runs: dict[str, LinkedRun] = {}
        for chat in data["chats"]:
            for turn in chat["turns"]:
                key = (turn.get("runId"), chat["id"])
                if (
                    turn.get("retained") is not True
                    or key not in reports
                    or reports[key] != chat.get("projectId")
                ):
                    continue
                try:
                    ref = RunRef(run_id=key[0], conversation_id=key[1])
                except ValueError:
                    continue
                stamp = turn.get("startedAt")
                runs[ref.run_id] = LinkedRun(
                    ref, stamp if type(stamp) is int and 0 < stamp <= 2**53 - 1 else None
                )
        return tuple(runs.values())
    except FileNotFoundError:
        return ()
    except (OSError, KeyError, TypeError, ValueError, AttributeError, RecursionError):
        raise Conflict from None
