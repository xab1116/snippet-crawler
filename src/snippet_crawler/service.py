from __future__ import annotations

import time
from threading import Lock

from .extractor import extract
from .fetcher import BlockedByRobots, FetchError, fetch_html, fetch_html_browser
from .models import Snippet

_CACHE_TTL = 3600
_cache: dict[str, tuple[float, Snippet]] = {}
_lock = Lock()


def get_snippet(url: str, *, use_browser_fallback: bool = False, use_cache: bool = True) -> Snippet:
    """Never raises: failures come back as a Snippet with status/error set."""
    if use_cache:
        with _lock:
            hit = _cache.get(url)
        if hit and time.time() - hit[0] < _CACHE_TTL:
            return hit[1]

    try:
        final_url, html = fetch_html(url)
        snippet = extract(html, final_url)
        if snippet.status == "no_content" and use_browser_fallback:
            final_url, html = fetch_html_browser(url)
            snippet = extract(html, final_url)
    except BlockedByRobots as exc:
        return Snippet(url=url, status="blocked_by_robots", error=str(exc))
    except FetchError as exc:
        return Snippet(url=url, status="fetch_error", error=str(exc))

    if use_cache and snippet.status == "ok":
        with _lock:
            _cache[url] = (time.time(), snippet)
    return snippet
