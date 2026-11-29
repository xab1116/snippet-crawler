"""HTTP layer: polite, safe fetching.

Production concerns handled here: robots.txt, honest User-Agent, timeouts,
retries with backoff, response size cap, and SSRF protection (never fetch
private/loopback addresses, since this runs on user-supplied URLs).
"""

from __future__ import annotations

import ipaddress
import socket
import time
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import httpx

USER_AGENT = "SnippetCrawler/0.1 (+portfolio project; polite bot)"
MAX_BYTES = 5 * 1024 * 1024
TIMEOUT = httpx.Timeout(10.0, connect=5.0)


class FetchError(Exception):
    pass


class BlockedByRobots(FetchError):
    pass


def _assert_public_host(host: str) -> None:
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise FetchError(f"cannot resolve host {host!r}") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise FetchError(f"refusing to fetch non-public address for {host!r}")


def validate_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise FetchError("only absolute http(s) URLs are allowed")
    _assert_public_host(parsed.hostname)
    return url


def robots_allows(client: httpx.Client, url: str) -> bool:
    parsed = urlparse(url)
    robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
    try:
        resp = client.get(robots_url)
    except httpx.HTTPError:
        return True  # robots.txt unreachable: convention is to allow
    if resp.status_code >= 400:
        return True
    parser = RobotFileParser()
    parser.parse(resp.text.splitlines())
    return parser.can_fetch(USER_AGENT, url)


def fetch_html(
    url: str,
    *,
    client: httpx.Client | None = None,
    respect_robots: bool = True,
    retries: int = 2,
) -> tuple[str, str]:
    """Return (final_url, html). Raises FetchError / BlockedByRobots."""
    validate_url(url)
    own_client = client is None
    client = client or httpx.Client(
        headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
        timeout=TIMEOUT,
        follow_redirects=True,
        max_redirects=5,
    )
    try:
        if respect_robots and not robots_allows(client, url):
            raise BlockedByRobots(f"robots.txt disallows {url}")

        last_exc: Exception | None = None
        for attempt in range(retries + 1):
            try:
                resp = client.get(url)
                if resp.status_code in (429, 500, 502, 503, 504) and attempt < retries:
                    time.sleep(2**attempt)
                    continue
                resp.raise_for_status()
                ctype = resp.headers.get("content-type", "")
                if "html" not in ctype:
                    raise FetchError(f"not an HTML page (content-type {ctype!r})")
                if len(resp.content) > MAX_BYTES:
                    raise FetchError("response too large")
                return str(resp.url), resp.text
            except httpx.HTTPError as exc:
                last_exc = exc
                if attempt < retries:
                    time.sleep(2**attempt)
        raise FetchError(f"request failed: {last_exc}")
    finally:
        if own_client:
            client.close()


def fetch_html_browser(url: str) -> tuple[str, str]:
    """Fallback for JavaScript-rendered pages. Requires `pip install .[browser]`
    and `playwright install chromium`."""
    validate_url(url)
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:  # pragma: no cover
        raise FetchError("playwright not installed; install the 'browser' extra") from exc

    with sync_playwright() as p:  # pragma: no cover
        browser = p.chromium.launch()
        try:
            page = browser.new_page(user_agent=USER_AGENT)
            page.goto(url, wait_until="networkidle", timeout=20_000)
            return page.url, page.content()
        finally:
            browser.close()
