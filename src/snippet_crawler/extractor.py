"""Layered extraction: OpenGraph/Twitter -> JSON-LD -> DOM heuristics."""

from __future__ import annotations

import json
import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from .models import Snippet

MAX_TEXT = 300
_BAD_IMG = re.compile(r"(logo|sprite|icon|avatar|pixel|tracking|blank|spacer)", re.I)


def _meta(soup: BeautifulSoup, *names: str) -> str | None:
    for name in names:
        tag = soup.find("meta", attrs={"property": name}) or soup.find(
            "meta", attrs={"name": name}
        )
        if tag and tag.get("content", "").strip():
            return tag["content"].strip()
    return None


def _clean(text: str | None, limit: int = MAX_TEXT) -> str | None:
    if not text:
        return None
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:- ") + "…"
    return text or None


def _jsonld(soup: BeautifulSoup) -> dict:
    """Return the first useful schema.org object (Article, Product, ...)."""
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except (json.JSONDecodeError, TypeError):
            continue
        items = data if isinstance(data, list) else data.get("@graph", [data])
        for item in items:
            if isinstance(item, dict) and (item.get("image") or item.get("description")):
                return item
    return {}


def _jsonld_image(item: dict) -> str | None:
    img = item.get("image")
    if isinstance(img, list):
        img = img[0] if img else None
    if isinstance(img, dict):
        img = img.get("url")
    return img if isinstance(img, str) else None


def _heuristic_image(soup: BeautifulSoup) -> str | None:
    root = soup.find("main") or soup.find("article") or soup.body or soup
    best, best_score = None, 0
    for img in root.find_all("img"):
        src = img.get("src") or img.get("data-src")
        if not src or src.startswith("data:") or _BAD_IMG.search(src):
            continue
        try:
            w, h = int(img.get("width", 0)), int(img.get("height", 0))
        except ValueError:
            w = h = 0
        score = w * h or 1  # declared area; unknown size still beats nothing
        if score > best_score:
            best, best_score = src, score
    return best


def _heuristic_text(soup: BeautifulSoup) -> str | None:
    root = soup.find("main") or soup.find("article") or soup.body or soup
    for p in root.find_all("p"):
        text = p.get_text(" ", strip=True)
        if len(text) >= 80:  # skip nav crumbs and one-liners
            return text
    return None


def extract(html: str, url: str) -> Snippet:
    soup = BeautifulSoup(html, "html.parser")
    ld = _jsonld(soup)

    title = _meta(soup, "og:title", "twitter:title") or ld.get("headline") or ld.get("name")
    if not title and soup.title and soup.title.string:
        title = soup.title.string
    text = _meta(soup, "og:description", "twitter:description", "description") or ld.get(
        "description"
    )
    image = _meta(soup, "og:image", "og:image:url", "twitter:image") or _jsonld_image(ld)
    site = _meta(soup, "og:site_name")

    source = "opengraph" if _meta(soup, "og:image", "og:title") else "jsonld" if ld else None
    if not image or not text:
        image = image or _heuristic_image(soup)
        text = text or _heuristic_text(soup)
        source = source or "heuristic"

    snippet = Snippet(
        url=url,
        title=_clean(title, 200),
        text=_clean(text if isinstance(text, str) else None),
        image_url=urljoin(url, image) if image else None,
        site_name=_clean(site, 100),
        source=source,
    )
    if not (snippet.title or snippet.text or snippet.image_url):
        snippet.status = "no_content"
    return snippet
