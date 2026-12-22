"""Authorized SandboxRoot and Demo sandbox endpoints (M4 target)."""

from fastapi import APIRouter

router = APIRouter(prefix="/sandboxes", tags=["sandboxes"])
