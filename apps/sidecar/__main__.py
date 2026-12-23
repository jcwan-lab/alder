"""One bounded JSON request and response per line. stdout is protocol-only."""

import sqlite3
import sys
from contextlib import closing
from typing import BinaryIO

from pydantic import ValidationError

from apps.sidecar.protocol import MAX_FRAME, Failure, Health, Reply, Request


def dispatch(frame: bytes) -> Reply | Failure:
    try:
        request = Request.model_validate_json(frame)
    except ValidationError:
        return Failure(error="invalid_request")

    # Probe the bundled SQLite library without opening or creating a user's database.
    try:
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("SELECT 1").fetchone()
    except sqlite3.Error:
        return Failure(id=request.id, error="unavailable")
    return Reply(id=request.id, result=Health())


def serve(reader: BinaryIO, writer: BinaryIO) -> None:
    while frame := reader.readline(MAX_FRAME + 1):
        if len(frame) > MAX_FRAME:
            reply = Failure(error="frame_too_large")
            writer.write(reply.model_dump_json().encode() + b"\n")
            writer.flush()
            return
        response = dispatch(frame) if frame.endswith(b"\n") else Failure(error="invalid_request")
        writer.write(response.model_dump_json().encode() + b"\n")
        writer.flush()


if __name__ == "__main__":
    try:
        serve(sys.stdin.buffer, sys.stdout.buffer)
    except BrokenPipeError:
        pass
