"""FastAPI application factory for ALDER local control plane (M4 target)."""

from fastapi import FastAPI

from apps.api.routers.router import api_router


def create_app() -> FastAPI:
    app = FastAPI(title="ALDER Local API", version="1.0.0")
    app.include_router(api_router, prefix="/api")
    return app


app = create_app()
