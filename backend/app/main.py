from fastapi import Depends, FastAPI

from app.api import (
    alerts,
    auth,
    bids,
    cars,
    comparison,
    dealer,
    expenses,
    export,
    files,
    health,
    inventory,
    loans,
    notes,
    offers,
    overhead,
    paperwork,
    reports,
    results,
    sales,
    summary,
)
from app.api.security import check_origin, require_login
from app.config import Settings, get_settings


def create_app(settings: Settings | None = None) -> FastAPI:
    # Validate configuration up front so a missing variable stops startup immediately.
    settings = settings or get_settings()
    show_docs = settings.app_env == "development"

    app = FastAPI(
        title="Car Flip Tracker API",
        docs_url="/api/docs" if show_docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if show_docs else None,
        dependencies=[Depends(require_login)],
    )
    app.state.settings = settings
    app.middleware("http")(check_origin)
    # Sorted by name, one per line, so that adding a router rarely conflicts with other work.
    app.include_router(alerts.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(bids.router, prefix="/api")
    app.include_router(cars.router, prefix="/api")
    app.include_router(comparison.router, prefix="/api")
    app.include_router(dealer.router, prefix="/api")
    app.include_router(expenses.router, prefix="/api")
    app.include_router(export.router, prefix="/api")
    app.include_router(files.router, prefix="/api")
    app.include_router(health.router, prefix="/api")
    app.include_router(inventory.router, prefix="/api")
    app.include_router(loans.router, prefix="/api")
    app.include_router(notes.router, prefix="/api")
    app.include_router(offers.router, prefix="/api")
    app.include_router(overhead.router, prefix="/api")
    app.include_router(paperwork.router, prefix="/api")
    app.include_router(reports.router, prefix="/api")
    app.include_router(results.router, prefix="/api")
    app.include_router(sales.router, prefix="/api")
    app.include_router(summary.router, prefix="/api")
    return app


app = create_app()
