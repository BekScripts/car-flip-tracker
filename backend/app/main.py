from fastapi import FastAPI

from app.api import health
from app.config import get_settings


def create_app() -> FastAPI:
    # Validate configuration up front so a missing variable stops startup immediately.
    get_settings()

    app = FastAPI(
        title="Car Flip Tracker API", docs_url="/api/docs", openapi_url="/api/openapi.json"
    )
    app.include_router(health.router, prefix="/api")
    return app


app = create_app()
