from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone


@dataclass
class Snippet:
    url: str
    title: str | None = None
    text: str | None = None
    image_url: str | None = None
    site_name: str | None = None
    # Which extraction layer produced the result: opengraph | jsonld | heuristic
    source: str | None = None
    status: str = "ok"  # ok | blocked_by_robots | fetch_error | no_content
    error: str | None = None
    fetched_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat(timespec="seconds")
    )

    def to_dict(self) -> dict:
        return asdict(self)
