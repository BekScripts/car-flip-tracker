"""Field types shared by the API's request bodies."""

import datetime as dt
from typing import Annotated

from pydantic import AfterValidator, Field

from app import dates
from app.loans import add_months

# The largest number a Postgres integer column holds.
MAX_INTEGER = 2**31 - 1
# A date typed with a two-digit year, such as 0026, or a year such as 9999, is far outside these.
EARLIEST_DATE = dt.date(2000, 1, 1)
MAX_MONTHS_AHEAD = 12


def clean_text(value: str | None) -> str | None:
    """Trim spaces. Blank text means no value."""
    return (value or "").strip() or None


def check_date(value: dt.date) -> dt.date:
    """Refuse a mistyped year. See "Money and dates" in docs/domain.md."""
    if value < EARLIEST_DATE:
        raise ValueError(f"Must be in {EARLIEST_DATE.year} or later")
    if value > add_months(dates.today(), MAX_MONTHS_AHEAD):
        raise ValueError("Must not be more than a year from today")
    return value


OptionalText = Annotated[str | None, AfterValidator(clean_text)]
Cents = Annotated[int, Field(ge=0, le=MAX_INTEGER)]
# For requests only, so a record that already has a date outside it still reads and exports.
RecordDate = Annotated[dt.date, AfterValidator(check_date)]
