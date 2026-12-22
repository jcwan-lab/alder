"""System health endpoint."""

from fastapi import APIRouter

from apps.api.core.settings import get_settings

router = APIRouter(tags=["system"])


@router.get("/health")
def health() -> dict[str, str]:
    settings = get_settings()
    return {
        "status": "ok",
        "version": "1.0.0",
        "database_backend": settings.database.backend,
    }
