import io

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from snippet_crawler import api
from snippet_crawler.export import _csv_safe, append_xlsx, build_xlsx
from snippet_crawler.models import Snippet

client = TestClient(api.app)


def _ok(url="https://example.com/a"):
    return Snippet(url=url, title="T", text="body", image_url="https://example.com/i.jpg",
                   source="opengraph")


def _sheet(data: bytes):
    return load_workbook(io.BytesIO(data))


def test_template_drops_empty_optional_columns():
    wb = _sheet(build_xlsx([_ok()]))
    headers = [c.value for c in wb["Snippets"][1]]
    assert "Error" not in headers and "Site Name" not in headers  # nothing found for them
    assert {"Url", "Title", "Text", "Image Url", "Status", "Source"} <= set(headers)


def test_template_adds_error_column_when_something_failed():
    bad = Snippet(url="https://x.test", status="fetch_error", error="boom")
    headers = [c.value for c in _sheet(build_xlsx([_ok(), bad]))["Snippets"][1]]
    assert "Error" in headers


def test_summary_sheet_counts():
    bad = Snippet(url="https://x.test", status="fetch_error", error="boom")
    ws = _sheet(build_xlsx([_ok(), bad]))["Summary"]
    values = {ws.cell(row=r, column=1).value: ws.cell(row=r, column=2).value
              for r in range(1, ws.max_row + 1)}
    assert values["Pages crawled"] == 2 and values["Succeeded (ok)"] == 1
    assert values["Failed / empty"] == 1


def test_formula_text_is_never_stored_as_a_formula(tmp_path):
    evil = Snippet(url="https://example.com/", title="=HYPERLINK(\"http://evil\",\"x\")")
    cell = _sheet(build_xlsx([evil]))["Snippets"]["B2"]
    assert cell.data_type == "s"
    out = tmp_path / "o.xlsx"
    append_xlsx(out, [evil])
    assert load_workbook(out).active["B2"].data_type == "s"
    assert _csv_safe("=1+1") == "'=1+1" and _csv_safe("hello") == "hello"


def test_home_page_is_served():
    r = client.get("/")
    assert r.status_code == 200 and "Snippet Crawler" in r.text


def test_crawl_endpoint_dedupes_and_keeps_order(monkeypatch):
    monkeypatch.setattr(api, "get_snippet", lambda url, **kw: _ok(url))
    r = client.post("/api/crawl", json={"urls": ["https://a.test/", "https://b.test/", "https://a.test/"]})
    assert r.status_code == 200
    assert [s["url"] for s in r.json()] == ["https://a.test/", "https://b.test/"]


def test_crawl_endpoint_enforces_batch_limit():
    urls = [f"https://example.com/{i}" for i in range(api.MAX_URLS_PER_REQUEST + 1)]
    assert client.post("/api/crawl", json={"urls": urls}).status_code == 422
    assert client.post("/api/crawl", json={"urls": []}).status_code == 422


def test_export_endpoint_returns_a_workbook():
    r = client.post("/api/export", json={"snippets": [_ok().to_dict()]})
    assert r.status_code == 200
    assert "attachment" in r.headers["content-disposition"]
    assert _sheet(r.content)["Snippets"]["A2"].value == "https://example.com/a"
