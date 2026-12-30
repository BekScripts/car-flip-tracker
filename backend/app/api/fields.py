"""Field types shared by the API's request bodies."""

from typing import Annotated

from pydantic import AfterValidator, Field

# The largest number a Postgres integer column holds.
MAX_INTEGER = 2**31 - 1


def clean_text(value: str | None) -> str | None:
    """Trim spaces. Blank text means no value."""
    return (value or "").strip() or None


OptionalText = Annotated[str | None, AfterValidator(clean_text)]
Cents = Annotated[int, Field(ge=0, le=MAX_INTEGER)]
