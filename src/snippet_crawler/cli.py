from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

from .export import append_rows
from .service import get_snippet


def _read_urls(args: argparse.Namespace) -> list[str]:
    urls = list(args.urls)
    if args.file:
        lines = Path(args.file).read_text(encoding="utf-8").splitlines()
        urls += [ln.strip() for ln in lines if ln.strip() and not ln.startswith("#")]
    seen: set[str] = set()
    return [u for u in urls if not (u in seen or seen.add(u))]  # dedupe, keep order


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="snippet-crawl", description="Fetch an image + text snippet for each URL."
    )
    p.add_argument("urls", nargs="*", help="page URLs")
    p.add_argument("-f", "--file", help="text file with one URL per line (# for comments)")
    p.add_argument("-o", "--output", default="snippets.csv", help=".csv or .xlsx (appends)")
    p.add_argument("--browser", action="store_true", help="headless-browser fallback for JS pages")
    p.add_argument("--delay", type=float, default=1.0, help="seconds between requests")
    args = p.parse_args(argv)

    urls = _read_urls(args)
    if not urls:
        p.error("give at least one URL or --file")
    if Path(args.output).suffix.lower() not in (".csv", ".xlsx"):
        p.error("--output must end in .csv or .xlsx")

    rows = []
    for i, url in enumerate(urls, 1):
        snippet = get_snippet(url, use_browser_fallback=args.browser)
        rows.append(snippet)
        print(f"[{i}/{len(urls)}] {snippet.status:<18} {url}", file=sys.stderr)
        if i < len(urls):
            time.sleep(args.delay)

    append_rows(args.output, rows)
    ok = sum(r.status == "ok" for r in rows)
    print(f"wrote {len(rows)} rows ({ok} ok) to {args.output}", file=sys.stderr)
    return 0 if ok == len(rows) else 1


if __name__ == "__main__":
    raise SystemExit(main())
