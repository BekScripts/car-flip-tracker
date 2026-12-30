"""CSV files that spreadsheets open safely. See "Exports" in docs/domain.md.

Text that starts like a formula would run as one when the file is opened in a spreadsheet, so it
gets a ' in front, which spreadsheets read as text. Numbers are written as they are, so a loss of
-12.50 stays a number that can be added up.
"""

import csv
import datetime as dt
import io
from collections.abc import Iterable, Sequence
from decimal import Decimal

# Text starting with one of these can run as a formula in Excel, LibreOffice or Google Sheets.
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")

# Without it, Excel reads the file in an old code page and garbles letters such as é.
BYTE_ORDER_MARK = "\ufeff"

type Cell = str | int | Decimal | dt.date | None


def dollars(cents: int) -> Decimal:
    """1234.50 for 123450 cents: exact, always with two decimals, without thousands separators."""
    return Decimal(cents).scaleb(-2)


def text(value: str) -> str:
    """Text that a spreadsheet shows as it is, and never runs as a formula."""
    return f"'{value}" if value.startswith(FORMULA_STARTS) else value


def cell(value: Cell) -> str:
    """Dates as 2026-05-15, numbers as they are, and text made safe. Empty for None."""
    if value is None:
        return ""
    if isinstance(value, str):
        return text(value)
    if isinstance(value, dt.date):
        return value.isoformat()
    return str(value)


def csv_text(header: Sequence[str], rows: Iterable[Sequence[Cell]]) -> str:
    """A CSV file with a header row. Cells with commas, quotes or line breaks are quoted."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow([cell(name) for name in header])
    writer.writerows([cell(value) for value in row] for row in rows)
    return BYTE_ORDER_MARK + out.getvalue()
