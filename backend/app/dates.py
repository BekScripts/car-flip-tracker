"""Dates in the business's time zone. See "Money and dates" in docs/domain.md."""

import datetime as dt

from app.config import get_settings


def local_date(moment: dt.datetime) -> dt.date:
    """The date in APP_TIMEZONE at a moment in time."""
    if moment.tzinfo is None:
        raise ValueError("the moment needs a time zone, or it would be read as server time")
    return moment.astimezone(get_settings().timezone).date()


def today() -> dt.date:
    """Today in APP_TIMEZONE. Use this instead of the server's own date."""
    return local_date(dt.datetime.now(dt.UTC))
