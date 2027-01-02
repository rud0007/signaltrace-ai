"""
Replay time helpers.

Historical replay uses the NSE regular-session close, 15:30 IST, on the replay
date as the information cutoff. Anything published after that instant is
"future" information and must never reach a replay.
"""

from datetime import date as _date, datetime, timedelta, timezone
from typing import Optional

IST = timezone(timedelta(hours=5, minutes=30), name="IST")
MARKET_CLOSE_SUFFIX = "T15:30:00+05:30"


def validate_iso_date(value: str) -> str:
    """Return `value` if it is a strict YYYY-MM-DD calendar date, else raise ValueError."""
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("Date must be in YYYY-MM-DD format")
    _date.fromisoformat(value)
    return value


def replay_cutoff_iso(cutoff_date: str) -> str:
    """Cutoff instant as an ISO-8601 string with explicit IST offset."""
    return f"{cutoff_date}{MARKET_CLOSE_SUFFIX}"


def replay_cutoff(cutoff_date: str) -> datetime:
    return datetime.fromisoformat(replay_cutoff_iso(cutoff_date))


def parse_timestamp(value: Optional[str]) -> Optional[datetime]:
    """Parse an ISO-8601 timestamp to an aware datetime.

    Naive timestamps are read as UTC, the reading that puts them latest in IST
    and therefore the conservative one for anti-leakage. Unparseable values
    return None.
    """
    if not value:
        return None
    text = str(value).strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def published_by_cutoff(published_at: Optional[str], cutoff_date: str) -> bool:
    """True only if the item is provably published at or before 15:30 IST on `cutoff_date`.

    Conservative rules so nothing ambiguous can leak:
    - date-only values ("2026-03-10") count only if strictly before the cutoff date;
    - exact midnight UTC on the cutoff date is the placeholder the news loader
      writes when a provider gives no time, so it is treated as date-only;
    - unparseable values are excluded.
    """
    if not published_at:
        return False
    text = str(published_at).strip()
    if len(text) == 10:
        try:
            return validate_iso_date(text) < cutoff_date
        except ValueError:
            return False

    parsed = parse_timestamp(text)
    if parsed is None:
        return False
    if (
        text[:10] == cutoff_date
        and parsed.utcoffset() == timedelta(0)
        and (parsed.hour, parsed.minute, parsed.second) == (0, 0, 0)
    ):
        return False
    return parsed <= replay_cutoff(cutoff_date)
