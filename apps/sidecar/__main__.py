"""One bounded JSON request and response per line. stdout is protocol-only."""

import sqlite3
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import BoundedSemaphore, Lock
from typing import BinaryIO

from pydantic import ValidationError

from alder.contracts.coordinator import Inspect
from apps.sidecar.protocol import (
    MAX_FRAME,
    CatalogRequest,
    ConnectRequest,
    Failure,
    Health,
    MessageRequest,
    Reply,
    Request,
    RoutingHeader,
    SimpleRequest,
    StreamChunk,
    StreamStep,
    StreamThinking,
    TaskRequest,
)
from apps.sidecar.services.chat_errors import chat_error
from apps.sidecar.services.conversations import (
    CatalogDenied,
    CatalogLimited,
    Conversations,
    ModelUnavailable,
    SelectionInvalid,
    SessionExpired,
)
from apps.sidecar.services.model_sessions import ModelSessions
from apps.sidecar.services.project_chat import ProjectTurnConflict
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import Busy, Conflict, PlanConflict
from apps.sidecar.services.work_context import ReferenceConflict

type ValidRequest = TaskRequest | CatalogRequest | ConnectRequest | MessageRequest | SimpleRequest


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
    request: ValidRequest,
    chats: Conversations | None,
    tasks: TaskSession | None,
    on_delta: Callable[[str], None] | None = None,
    on_thinking: Callable[[str], None] | None = None,
    on_step: Callable[[str], None] | None = None,
) -> Reply | Failure:
    if isinstance(request, TaskRequest):
        if not tasks:
            return Failure(id=request.id, error="unavailable")
        try:
            service = tasks.open()
            if request.command == "feishu":
                return Reply(id=request.id, result=service.feishu_action(request.payload))
            if request.command == "desk_action":
                desk = request.payload
                if desk.op in ("restore_search", "allow_search") and chats:
                    destination = chats.destination(desk.session)
                    return Reply(id=request.id, result=service.desk.action(desk, destination))
                if desk.op == "agent" and chats:
                    return Reply(id=request.id, result=chats.lookup(desk, service))
                if desk.op == "cancel" and chats and desk.session and desk.conversation:
                    chats.cancel(desk.session, desk.conversation)
                return Reply(id=request.id, result=service.desk.action(desk))
            if request.command == "read_profile":
                return Reply(id=request.id, result=service.read_profile())
            if request.command == "write_profile":
                return Reply(id=request.id, result=service.write_profile(request.payload))
            if request.command == "inspect_workspace":
                return Reply(
                    id=request.id, result=service.inspect_workspace(Path(request.payload.path))
                )
            if request.command == "discard_workspace":
                return Reply(id=request.id, result=service.discard_workspace(request.payload))
            if request.command == "delete_workspace":
                return Reply(id=request.id, result=service.delete_workspace(request.payload))
            if request.command == "save_workspace":
                return Reply(id=request.id, result=service.save_workspace(request.payload))
            if request.command == "list_workspaces":
                return Reply(id=request.id, result=service.list_workspaces(request.payload))
            if request.command == "save_project":
                return Reply(id=request.id, result=service.save_project(request.payload))
            if request.command == "delete_project":
                return Reply(id=request.id, result=service.delete_project(request.payload))
            if request.command == "list_projects":
                return Reply(id=request.id, result=service.list_projects(request.payload))
            if request.command == "suggest_memory" and chats:
                return Reply(id=request.id, result=chats.suggest(request.payload, service))
            if request.command == "preview_memory":
                return Reply(id=request.id, result=service.preview_memory(request.payload))
            if request.command == "resolve_memory":
                return Reply(id=request.id, result=service.resolve_memory(request.payload))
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
            if request.command == "delete_conversation":
                return Reply(id=request.id, result=service.delete_conversation(request.payload))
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
        if isinstance(request, ConnectRequest) and request.command == "test_connection":
            return Reply(id=request.id, result=(chats or Conversations()).connect(request.payload))
        if isinstance(request, CatalogRequest):
            if request.command == "disconnect_provider":
                return Failure(id=request.id, error="invalid_request")
            return Reply(
                id=request.id,
                result=(chats or Conversations()).discover(
                    request.payload.session, renew=request.payload.renew
                ),
            )
        if isinstance(request, MessageRequest):
            try:
                answer = (chats or Conversations()).send(
                    request.payload,
                    tasks.open()
                    if tasks
                    and (
                        request.payload.chat_revision
                        or request.payload.request_id
                        or request.payload.memory
                        or request.payload.review
                    )
                    else None,
                    on_delta=None if request.payload.one_shot else on_delta,
                    on_thinking=None if request.payload.one_shot else on_thinking,
                    on_step=None if request.payload.one_shot else on_step,
                )
            except (ModelUnavailable, ProjectTurnConflict) as exc:
                return Failure(id=request.id, error=chat_error(exc))
            return Reply(id=request.id, result=answer)
        if request.command == "disconnect_model":
            return Reply(id=request.id, result=(chats or Conversations()).disconnect())
    except ReferenceConflict as exc:
        return Failure(id=request.id, error=exc.code)
    except PlanConflict:
        return Failure(id=request.id, error="plan_conflict")
    except Conflict:
        return Failure(id=request.id, error="run_conflict")
    except (ValueError, OSError, sqlite3.Error):
        return Failure(id=request.id, error="unavailable")
    except SelectionInvalid:
        return Failure(id=request.id, error="selection_invalid")
    except CatalogDenied:
        return Failure(id=request.id, error="catalog_denied")
    except CatalogLimited:
        return Failure(id=request.id, error="catalog_limited")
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
    chats = ModelSessions()
    try:
        _serve(reader, writer, tasks, chats)
    finally:
        chats.disconnect()
        tasks.close()


def _route(
    request: ValidRequest,
    pool: ModelSessions,
    tasks: TaskSession,
    on_delta: Callable[[str], None] | None = None,
    on_thinking: Callable[[str], None] | None = None,
    on_step: Callable[[str], None] | None = None,
) -> Reply | Failure:
    try:
        if request.command == "feishu":
            return Reply(id=request.id, result=tasks.open().feishu_action(request.payload, pool))
        if request.command == "work_sessions":
            return Reply(id=request.id, result=tasks.open().work.handle(pool, request.payload))
        if request.command == "coordinate":
            result = tasks.open().coordinator.handle(pool, request.payload)
            return Reply(id=request.id, result=result)
        if isinstance(request, ConnectRequest):
            if request.command == "restore_connection":
                settings = tasks.open().coordinator.handle(pool, Inspect(op="read"))
                mode, resume = settings.background, settings.resume
                config = request.payload
                if (
                    settings.status != "off"
                    or not mode
                    or not resume
                    or (config.provider, config.endpoint, config.model)
                    != (mode.provider, mode.endpoint, resume.profile)
                ):
                    raise PlanConflict
                return Reply(id=request.id, result=pool.connect(config, restore=True))
            return Reply(id=request.id, result=pool.connect(request.payload))
        if request.command == "disconnect_model":
            return Reply(id=request.id, result=pool.disconnect())
        if isinstance(request, CatalogRequest) and request.command == "disconnect_provider":
            return Reply(id=request.id, result=pool.disconnect(request.payload.session))
        session = None
        if isinstance(request, (CatalogRequest, MessageRequest)) or request.command in (
            "suggest_memory",
            "desk_action",
        ):
            session = request.payload.session
        client = pool.get(session) if session else None
        if request.command == "suggest_memory" and not session:
            client = Conversations()  # offline rule matching
        reply = _handle(
            request,
            client,
            tasks,
            on_delta=on_delta,
            on_thinking=on_thinking,
            on_step=on_step,
        )
        if request.command == "delete_conversation" and isinstance(reply, Reply):
            pool.forget(request.payload.conversation_id)
        return reply
    except SessionExpired:
        return Failure(id=request.id, error="session_expired")
    except ModelUnavailable:
        return Failure(id=request.id, error="model_unavailable")
    except SelectionInvalid:
        return Failure(id=request.id, error="selection_invalid")
    except Busy:
        return Failure(id=request.id, error="busy")
    except ReferenceConflict as exc:
        return Failure(id=request.id, error=exc.code)
    except (PlanConflict, Conflict):
        return Failure(id=request.id, error="plan_conflict")
    except (OSError, ValueError, sqlite3.Error):
        return Failure(id=request.id, error="unavailable")


def _serve(reader: BinaryIO, writer: BinaryIO, tasks: TaskSession, chats: ModelSessions) -> None:
    output = Lock()
    capacity = BoundedSemaphore(8)
    extraction = BoundedSemaphore(1)
    background = BoundedSemaphore(1)

    def respond(response: Reply | Failure) -> None:
        data = response.model_dump_json().encode() + b"\n"
        if len(data) > MAX_FRAME:
            data = (
                Failure(id=response.id, error="frame_too_large").model_dump_json().encode() + b"\n"
            )
        with output:
            writer.write(data)
            writer.flush()

    def emit_chunk(request_id: int, delta: str) -> None:
        if not delta:
            return
        for start in range(0, len(delta), 8192):
            piece = delta[start : start + 8192]
            data = StreamChunk(id=request_id, delta=piece).model_dump_json().encode() + b"\n"
            if len(data) <= MAX_FRAME:
                with output:
                    writer.write(data)
                    writer.flush()

    def emit_thinking(request_id: int, delta: str) -> None:
        if not delta:
            return
        for start in range(0, len(delta), 8192):
            piece = delta[start : start + 8192]
            data = StreamThinking(id=request_id, delta=piece).model_dump_json().encode() + b"\n"
            if len(data) <= MAX_FRAME:
                with output:
                    writer.write(data)
                    writer.flush()

    def emit_step(request_id: int, step: str) -> None:
        if step not in ("workspace_search", "thinking", "answering", "reset"):
            return
        data = StreamStep(id=request_id, step=step).model_dump_json().encode() + b"\n"
        if len(data) <= MAX_FRAME:
            with output:
                writer.write(data)
                writer.flush()

    def model_call(request: ValidRequest) -> None:
        try:
            streaming = isinstance(request, MessageRequest) and not request.payload.one_shot
            on_delta = (lambda delta: emit_chunk(request.id, delta)) if streaming else None
            on_thinking = (lambda delta: emit_thinking(request.id, delta)) if streaming else None
            on_step = (lambda step: emit_step(request.id, step)) if streaming else None
            respond(
                _route(
                    request,
                    chats,
                    tasks,
                    on_delta=on_delta,
                    on_thinking=on_thinking,
                    on_step=on_step,
                )
            )
        finally:
            if request.command == "suggest_memory":
                extraction.release()
            elif request.command == "coordinate":
                background.release()
            else:
                capacity.release()

    # The conversation service serializes each chat. Keep connection changes in order.
    with (
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-background") as events,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-memory") as memory,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-control") as control,
        ThreadPoolExecutor(max_workers=2, thread_name_prefix="alder-chat") as model,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="alder-approval") as writes,
    ):
        while frame := reader.readline(MAX_FRAME + 1):
            if len(frame) > MAX_FRAME:
                respond(Failure(error="frame_too_large"))
                return
            request = _parse(frame) if frame.endswith(b"\n") else Failure(error="invalid_request")
            if isinstance(request, Failure):
                respond(request)
            elif request.command == "coordinate" and request.payload.op == "classify":
                if background.acquire(blocking=False):
                    events.submit(model_call, request)
                else:
                    respond(Failure(id=request.id, error="busy"))
            elif request.command == "suggest_memory":
                # No delayed model dispatch after a user revokes consent or switches project.
                if extraction.acquire(blocking=False):
                    memory.submit(model_call, request)
                else:
                    respond(Failure(id=request.id, error="busy"))
            elif (
                request.command == "desk_action" and request.payload.op == "agent"
            ) or request.command in (
                "approve_plan",
                "rollback_run",
                "test_connection",
                "restore_connection",
                "list_models",
                "send_message",
                "disconnect_model",
                "disconnect_provider",
                "inspect_sample",
            ):
                if capacity.acquire(blocking=False):
                    lane = writes if request.command in ("approve_plan", "rollback_run") else model
                    if request.command in (
                        "test_connection",
                        "restore_connection",
                        "disconnect_model",
                        "disconnect_provider",
                        "list_models",
                    ):
                        lane = control
                    lane.submit(model_call, request)
                else:
                    respond(Failure(id=request.id, error="busy"))
            else:
                respond(_route(request, chats, tasks))


if __name__ == "__main__":
    try:
        serve(sys.stdin.buffer, sys.stdout.buffer)
    except BrokenPipeError:
        pass
