from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from .export import build_xlsx
from .models import Snippet
from .service import get_snippet

MAX_URLS_PER_REQUEST = 50
MAX_URL_LENGTH = 2048
WORKERS = 4
STATIC = Path(__file__).parent / "static"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

app = FastAPI(title="Snippet Crawler", version="0.2.0")


class CrawlRequest(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=MAX_URLS_PER_REQUEST)
    browser: bool = False


class SnippetIn(BaseModel):
    url: str = Field(max_length=MAX_URL_LENGTH)
    title: str | None = Field(None, max_length=1000)
    text: str | None = Field(None, max_length=2000)
    image_url: str | None = Field(None, max_length=MAX_URL_LENGTH)
    site_name: str | None = Field(None, max_length=500)
    source: str | None = Field(None, max_length=50)
    status: str = Field("ok", max_length=50)
    error: str | None = Field(None, max_length=1000)
    fetched_at: str = Field("", max_length=50)


class ExportRequest(BaseModel):
    snippets: list[SnippetIn] = Field(min_length=1, max_length=1000)


@app.get("/", include_in_schema=False)
def home() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/snippet")
def snippet(
    url: str = Query(..., description="Absolute http(s) URL of the page"),
    browser: bool = Query(False, description="Fall back to headless browser for JS pages"),
) -> dict:
    return get_snippet(url, use_browser_fallback=browser).to_dict()


@app.post("/api/crawl")
def crawl(req: CrawlRequest) -> list[dict]:
    """Crawl a small batch of URLs (one page each; links are never followed)."""
    urls = list(dict.fromkeys(u.strip() for u in req.urls if u.strip()))
    if not urls or any(len(u) > MAX_URL_LENGTH for u in urls):
        raise HTTPException(422, "provide non-empty URLs under 2048 characters")
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = pool.map(lambda u: get_snippet(u, use_browser_fallback=req.browser), urls)
        return [s.to_dict() for s in results]


@app.post("/api/export")
def export(req: ExportRequest) -> Response:
    data = build_xlsx([Snippet(**s.model_dump()) for s in req.snippets])
    return Response(
        content=data,
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="snippets.xlsx"'},
    )
