"""Settings and model connection probe endpoints (M4 target)."""

from fastapi import APIRouter

router = APIRouter(prefix="/settings", tags=["settings"])
