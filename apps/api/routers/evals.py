"""SandboxEval trigger and report query endpoints (M4/M6 target)."""

from fastapi import APIRouter

router = APIRouter(prefix="/evals", tags=["evals"])
