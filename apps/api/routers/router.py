"""Root API router aggregating all domain routers."""

from fastapi import APIRouter

from apps.api.routers.system import router as system_router

api_router = APIRouter()
api_router.include_router(system_router)
