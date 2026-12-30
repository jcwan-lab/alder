"""Classify chat failures before the private IPC boundary. Never log exception text."""

import json
import os
import stat
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock

from alder.contracts.tool_calling import Stop
from alder.models.local_chat import ModelRequestFailed, ModelUnavailable
from apps.sidecar.schemas.conversations import ChatError

from .project_chat import ProjectTurnConflict, ProjectTurnUnavailable, TurnFailure

_lock = Lock()


def _provider(error: ModelRequestFailed) -> ChatError:
    if error.timed_out or error.status in (408, 504):
        return ChatError.TIMEOUT
    if error.status is None:
        return ChatError.NETWORK
    if error.status in (401, 403):
        return ChatError.AUTH
    if error.status == 429:
        return ChatError.RATE
    if 400 <= error.status < 500:
        return ChatError.REJECTED
    return ChatError.SERVICE


def _stage(failure: TurnFailure) -> ChatError:
    if not failure.attempts:
        return ChatError.DECISION
    if failure.attempts[-1].request < failure.requests:
        return ChatError.SUMMARY
    return ChatError.TOOL if failure.reason == Stop.INVALID else ChatError.LOOKUP


def _append(line: bytes) -> None:
    # Use only the native host's private data directory. Never follow a file link.
    folder = os.environ.get("ALDER_APP_DATA")
    if not folder or not hasattr(os, "O_NOFOLLOW"):
        return
    root = Path(folder)
    if not root.is_absolute() or root.is_symlink():
        return
    flags = os.O_APPEND | os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with _lock:
        fd = os.open(root / "chat-errors.jsonl", flags, 0o600)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                return
            if info.st_size + len(line) > 64 * 1024:
                os.ftruncate(fd, 0)
            os.write(fd, line)
        finally:
            os.close(fd)


def chat_error(error: ModelUnavailable | ProjectTurnConflict) -> ChatError:
    failure = (
        error.failure if isinstance(error, (ProjectTurnUnavailable, ProjectTurnConflict)) else None
    )
    transport = error.transport if isinstance(error, ProjectTurnUnavailable) else error
    stage = _stage(failure) if failure else ChatError.RESPONSE
    code = stage
    if failure and failure.reason in (Stop.DENIED, Stop.STALE, Stop.CANCELLED):
        code = ChatError.ACCESS
    elif failure and failure.reason == Stop.LIMIT:
        code = ChatError.LIMIT
    elif isinstance(transport, ModelRequestFailed):
        code = _provider(transport)
    record = {
        "time": datetime.now(UTC).isoformat(timespec="seconds"),
        "stage": "project_prepare" if failure and not failure.requests else stage,
        "error": code,
        "http": transport.status if isinstance(transport, ModelRequestFailed) else None,
        "stop": failure.reason if failure else None,
        "requests": failure.requests if failure else None,
        "attempts": len(failure.attempts) if failure else None,
    }
    try:
        _append((json.dumps(record, separators=(",", ":")) + "\n").encode())
    except OSError:
        pass  # A read-only or full app directory must not mask the original problem.
    return code
