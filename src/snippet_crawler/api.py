from fastapi import FastAPI, Query

from .service import get_snippet

app = FastAPI(title="Snippet Crawler", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/snippet")
def snippet(
    url: str = Query(..., description="Absolute http(s) URL of the page"),
    browser: bool = Query(False, description="Fall back to headless browser for JS pages"),
) -> dict:
    return get_snippet(url, use_browser_fallback=browser).to_dict()
