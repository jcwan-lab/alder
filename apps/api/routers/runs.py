"""Runs, SSE trace stream, HITL approval, rejection, and rollback endpoints (M4 target)."""

from fastapi import APIRouter

router = APIRouter(prefix="/runs", tags=["runs"])
