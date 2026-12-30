import datetime as dt

import pytest

from app import dates
from app.config import get_settings


def use_timezone(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    settings = get_settings().model_copy(update={"app_timezone": name})
    monkeypatch.setattr(dates, "get_settings", lambda: settings)


def test_local_date_is_the_date_in_app_timezone(monkeypatch: pytest.MonkeyPatch) -> None:
    moment = dt.datetime(2027, 1, 1, 3, 0, tzinfo=dt.UTC)

    use_timezone(monkeypatch, "America/New_York")
    assert dates.local_date(moment) == dt.date(2026, 12, 31)
    use_timezone(monkeypatch, "Asia/Tokyo")
    assert dates.local_date(moment) == dt.date(2027, 1, 1)


def test_local_date_refuses_a_moment_without_time_zone() -> None:
    with pytest.raises(ValueError):
        dates.local_date(dt.datetime(2027, 1, 1, 3, 0))  # noqa: DTZ001


def test_today_is_the_date_in_app_timezone(monkeypatch: pytest.MonkeyPatch) -> None:
    before = dates.local_date(dt.datetime.now(dt.UTC))
    today = dates.today()
    after = dates.local_date(dt.datetime.now(dt.UTC))
    assert today in (before, after)

    # 25 hours apart, so their dates are never the same.
    use_timezone(monkeypatch, "Pacific/Kiritimati")
    ahead = dates.today()
    use_timezone(monkeypatch, "Pacific/Pago_Pago")
    behind = dates.today()
    assert ahead > behind
