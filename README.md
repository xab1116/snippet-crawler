# Snippet Crawler

Give it a web page URL and it returns a representative **image** and a short **text snippet**
(title, description, image URL). Use it as a Python library, a command-line tool that exports
to CSV/Excel, or an HTTP API.

## How extraction works

Extraction is layered, from most to least reliable:

1. **OpenGraph / Twitter card** meta tags (`og:title`, `og:description`, `og:image`)
2. **JSON-LD** (schema.org) data
3. **DOM heuristics**: the largest non-logo image and the first substantial paragraph in `<main>`

Each result records which layer produced it (`source`), so you can see how trustworthy it is.

## Built for safe, polite crawling

- Respects `robots.txt` and sends an honest User-Agent
- Timeouts, retries with backoff, response size cap, HTML-only
- **SSRF protection**: refuses URLs that resolve to private/loopback addresses
- One-hour in-memory cache
- Never raises: failures come back with a `status` (`fetch_error`, `blocked_by_robots`, `no_content`)
- Optional Playwright fallback for JavaScript-rendered pages

## Install

```bash
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
# optional: JS-rendered pages
.venv/bin/pip install -e ".[browser]" && .venv/bin/playwright install chromium
```

## Usage

### Desktop-style app (no terminal commands)

Double-click **`Snippet Crawler.command`**. It starts the app and opens it in your browser
(a small Terminal window stays open while it runs; close it to stop the app). Paste links,
click **Crawl**, then **Download Excel**. The workbook has a styled header, colour-coded
status, clickable links, a Summary sheet, and leaves out columns with nothing in them.

### Chrome extension (crawl a whole site, follow "Next")

A Chrome side-panel extension lives in `extension/`. It opens pages in a background tab (so
JavaScript-built pages work), reads title/text/image from each, and either:

- **Follows the Next button** through a paginated list, collecting **every item (card) on each list page**
  (repeated-card detection), and optionally opening each item's own page for a fuller description.
  The Next button is found by: Auto-detects `rel="next"`, "Next"/"Older"
  links, arrow buttons, "Load more", and the number after the current page. You can override it
  with a CSS selector.
- **Crawls the whole site**: breadth-first over same-site links, with a depth limit.

Safety limits: max 1000 pages, at least 500 ms between pages, obeys robots.txt (and Crawl-delay),
same site only, skips log-out/delete/checkout-style links, stops when pages repeat.

Install (private, no store): open `chrome://extensions`, turn on **Developer mode**, click
**Load unpacked**, choose the `extension` folder, then click the extension icon.
Exports: CSV directly; styled Excel via the local app (start `Snippet Crawler.command` first).

Extension tests: run `python3 -m http.server 8766` inside `extension/`, then open
`http://127.0.0.1:8766/tests/run.html` in Chrome. It should say ALL PASSED.

### CLI

```bash
snippet-crawl https://en.wikipedia.org/wiki/University_of_Sydney -o results.xlsx
snippet-crawl -f urls.txt -o results.csv --delay 1
```

Output format is chosen by the extension (`.csv` or `.xlsx`). Runs append to the file.
The exit code is non-zero if any row failed.

### API

```bash
uvicorn snippet_crawler.api:app --reload
curl "http://127.0.0.1:8000/snippet?url=https://books.toscrape.com"
```

### Library

```python
from snippet_crawler import get_snippet

s = get_snippet("https://example.com/article")
print(s.title, s.text, s.image_url, s.source)
```

## Tests

```bash
.venv/bin/pytest
```

## Limitations

- The Python app fetches only the pages you give it (max 50 per request). It never follows links.
  The Chrome extension is what follows "Next" buttons and links, capped at 1000 rows per run.
- It will not work on every site: robots.txt blocks, logins/paywalls, bot protection, and
  JavaScript-only pages (try browser mode) can all fail.
- Infinite-scroll feeds (no Next button) are not supported yet.
- The extension reads cards generically (title, text, image, link). It does not extract
  phone numbers, addresses or other site-specific fields.
- Scraping Google Maps, Yelp and similar directories is against their terms and is not supported;
  use their official APIs or open data such as OpenStreetMap instead.
- The heuristic layer can pick a poor image (for example a logo or crest). Treat `source: heuristic`
  results as lower confidence.
- It does not check image licences. If you reuse images, verify the licence yourself.
- Tested on public practice sites (books.toscrape.com, quotes.toscrape.com), not at scale.

## Project layout

```
src/snippet_crawler/
  fetcher.py    HTTP layer (robots, retries, SSRF guard, browser fallback)
  extractor.py  OpenGraph -> JSON-LD -> heuristics
  service.py    caching + error handling
  export.py     CSV / XLSX writers
  cli.py        snippet-crawl command
  api.py        FastAPI app
extension/       Chrome extension (side panel, Next-button detection, list-item detection)
tests/
```

## License

MIT. See [LICENSE](LICENSE).
