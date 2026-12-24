"""One bounded JSON request and response per line. stdout is protocol-only."""

import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import BoundedSemaphore, Lock
from typing import BinaryIO

from pydantic import ValidationError

from apps.sidecar.protocol import (
    MAX_FRAME,
    ConnectRequest,
    Failure,
    Health,
    MessageRequest,
    Reply,
    Request,
    RoutingHeader,
    SimpleRequest,
    TaskRequest,
)
from apps.sidecar.services.conversations import Conversations, ModelUnavailable, SessionExpired
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import Busy, Conflict, PlanConflict

type ValidRequest = TaskRequest | ConnectRequest | MessageRequest | SimpleRequest


def dispatch(
    frame: bytes, chats: Conversations | None = None, tasks: TaskSession | None = None
) -> Reply | Failure:
    request = _parse(frame)
    if isinstance(request, Failure):
        return request
    return _handle(request, chats, tasks)


def _parse(frame: bytes) -> ValidRequest | Failure:
    try:
        return Request.validate_json(frame)
    except ValidationError:
        try:
            request_id = RoutingHeader.model_validate_json(frame).id
        except ValidationError:
            request_id = None
        return Failure(id=request_id, error="invalid_request")


def _handle(
    request: ValidRequest, chats: Conversations | None, tasks: TaskSession | None
) -> Reply | Failure:
    if isinstance(request, TaskRequest):
        if not tasks:
            return Failure(id=request.id, error="unavailable")
        try:
            service = tasks.open()
            if request.command == "inspect_workspace":
                return Reply(
                    id=request.id, result=service.inspect_workspace(Path(request.payload.path))
                )
            if request.command == "discard_workspace":
                return Reply(id=request.id, result=service.discard_workspace(request.payload))
            if request.command == "save_workspace":
                return Reply(id=request.id, result=service.save_workspace(request.payload))
            if request.command == "list_workspaces":
                return Reply(id=request.id, result=service.list_workspaces(request.payload))
            if request.command == "list_preferences":
                return Reply(id=request.id, result=service.list_preferences(request.payload))
            if request.command == "save_preference":
                return Reply(id=request.id, result=service.save_preference(request.payload))
            if request.command == "update_preference":
                return Reply(id=request.id, result=service.update_preference(request.payload))
            if request.command == "forget_preference":
                return Reply(id=request.id, result=service.forget_preference(request.payload))
            if request.command == "set_memory_enabled":
                return Reply(id=request.id, result=service.set_memory_enabled(request.payload))
            if request.command == "authorize_root":
                return Reply(
                    id=request.id, result=service.files.authorize(Path(request.payload.path))
                )
            if request.command == "start_file_run":
                return Reply(id=request.id, result=service.files.start(request.payload))
            if request.command == "get_file_run":
                return Reply(id=request.id, result=service.files.get(request.payload))
            if request.command == "subscribe_file_run":
                return Reply(id=request.id, result=service.files.get(request.payload))
            if request.command == "resolve_decision":
                return Reply(id=request.id, result=service.files.resolve(request.payload))
            if request.command == "revise_plan":
                return Reply(id=request.id, result=service.files.revise(request.payload))
            if request.command == "approve_plan":
                return Reply(id=request.id, result=service.files.approve(request.payload))
            if request.command == "rollback_run":
                return Reply(id=request.id, result=service.files.rollback(request.payload))
            if request.command == "revoke_root":
                return Reply(id=request.id, result=service.files.revoke(request.payload))
            if request.command == "list_conversations":
                return Reply(id=request.id, result=service.list_conversations(request.payload))
            if request.command == "rename_conversation":
                return Reply(id=request.id, result=service.rename_conversation(request.payload))
            if request.command == "get_conversation":
                return Reply(id=request.id, result=service.get_conversation(request.payload))
            if request.command == "start_run":
                return Reply(id=request.id, result=service.start(request.payload))
            if request.command == "get_run":
                return Reply(id=request.id, result=service.get(request.payload))
            if request.command == "list_runs":
                return Reply(id=request.id, result=service.list_runs(request.payload))
            if request.command == "subscribe_run":
                return Reply(id=request.id, result=service.subscribe(request.payload))
            if request.command == "get_artifact_page":
                return Reply(id=request.id, result=service.artifact(request.payload))
            if request.command == "pause_run":
                return Reply(id=request.id, result=service.pause(request.payload))
            if request.command == "resume_run":
                return Reply(id=request.id, result=service.resume(request.payload))
            if request.command == "cancel_run":
                return Reply(id=request.id, result=service.cancel(request.payload))
            return Failure(id=request.id, error="invalid_request")
        except Busy:
            return Failure(id=request.id, error="busy")
        except PlanConflict:
            return Failure(id=request.id, error="plan_conflict")
        except Conflict:
            return Failure(id=request.id, error="run_conflict")
        except (ValueError, OverflowError, OSError, sqlite3.Error):
            return Failure(id=request.id, error="unavailable")

    try:
        if isinstance(request, ConnectRequest):
            return Reply(id=request.id, result=(chats or Conversations()).connect(request.payload))
        if isinstance(request, MessageRequest):
            return Reply(
                id=request.id,
                result=(chats or Conversations()).send(
                    request.payload, tasks.open() if tasks and request.payload.request_id else None
                ),
            )
        if request.command == "disconnect_model":
            return Reply(id=request.id, result=(chats or Conversations()).disconnect())
    except Conflict:
        return Failure(id=request.id, error="run_conflict")
    except (ValueError, OSError, sqlite3.Error):
        return Failure(id=request.id, error="unavailable")
    except ModelUnavailable:
        return Failure(id=request.id, error="model_unavailable")
    except SessionExpired:
        return Failure(id=request.id, error="session_expired")

    if request.command == "inspect_sample":
        from apps.sidecar.services.runs import SampleUnavailable, inspect_sample

        try:
            return Reply(id=request.id, result=inspect_sample())
        except SampleUnavailable:
            return Failure(id=request.id, error="unavailable")

    # Probe the bundled SQLite library without opening or creating a user's database.
    try:
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("SELECT 1").fetchone()
    except sqlite3.Error:
        return Failure(id=request.id, error="unavailable")
    return Reply(id=request.id, result=Health())


def serve(reader: BinaryIO, writer: BinaryIO) -> None:
    tasks = TaskSession()
    chats = Conversations()
    try:
        _serve(reader, writer, tasks, chats)
    finally:
        chats.disconnect()
        tasks.close()


def _serve(reader: BinaryIO, writer: BinaryIO, tasks: TaskSession, chats: Conversations) -> None:
    output = Lock()
    capacity = BoundedSemaphore(8)

    def respond(response: Reply | Failure) -> None:
        data = response.model_dump_json().encode() + b"\n"
        if len(data) > MAX_FRAME:
            data = (
                Failure(id=response.id, error="frame_too_large").model_dump_json().encode() + b"\n"
            )
        with output:
            writer.write(data)
            writer.flush()

    def model_call(request: ValidRequest) -> None:
        try:
            respond(_handle(request, chats, tasks))
        finally:
            capacity.release()

    # Preserve ordering within a model session. A slow model never owns the task lane.
    with (
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-chat") as model,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-approval") as writes,
    ):
        while frame := reader.readline(MAX_FRAME + 1):
            if len(frame) > MAX_FRAME:
                respond(Failure(error="frame_too_large"))
                return
            request = _parse(frame) if frame.endswith(b"\n") else Failure(error="invalid_request")
            if isinstance(request, Failure):
                respond(request)
            elif request.command in (
                "approve_plan",
                "rollback_run",
                "test_connection",
                "send_message",
                "disconnect_model",
                "inspect_sample",
            ):
                if capacity.acquire(blocking=False):
                    lane = writes if request.command in ("approve_plan", "rollback_run") else model
                    lane.submit(model_call, request)
                else:
                    respond(Failure(id=request.id, error="busy"))
            else:
                respond(_handle(request, chats, tasks))


if __name__ == "__main__":
    try:
        serve(sys.stdin.buffer, sys.stdout.buffer)
    except BrokenPipeError:
        pass
