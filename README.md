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

- It crawls only the pages you give it (max 100 per run in the app). It never follows links,
  so it cannot crawl a whole site or run forever.
- It will not work on every site: robots.txt blocks, logins/paywalls, bot protection, and
  JavaScript-only pages (try browser mode) can all fail.
- Pages that block bots, or need a login, will return a failure status.
- The heuristic layer can pick a poor image (for example a logo or crest). Treat `source: heuristic`
  results as lower confidence.
- It does not check image licences. If you reuse images, verify the licence yourself.

## Project layout

```
src/snippet_crawler/
  fetcher.py    HTTP layer (robots, retries, SSRF guard, browser fallback)
  extractor.py  OpenGraph -> JSON-LD -> heuristics
  service.py    caching + error handling
  export.py     CSV / XLSX writers
  cli.py        snippet-crawl command
  api.py        FastAPI app
tests/
```
