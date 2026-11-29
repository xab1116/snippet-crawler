import csv

from openpyxl import load_workbook

from snippet_crawler import cli
from snippet_crawler.export import COLUMNS, append_rows
from snippet_crawler.models import Snippet


def _snip(url="https://example.com/a", title="T"):
    return Snippet(url=url, title=title, text="body", image_url="https://example.com/i.jpg")


def test_csv_appends_without_duplicate_header(tmp_path):
    out = tmp_path / "o.csv"
    append_rows(out, [_snip()])
    append_rows(out, [_snip("https://example.com/b")])
    rows = list(csv.DictReader(out.open(encoding="utf-8-sig")))
    assert [r["url"] for r in rows] == ["https://example.com/a", "https://example.com/b"]


def test_xlsx_appends_with_single_header(tmp_path):
    out = tmp_path / "o.xlsx"
    append_rows(out, [_snip()])
    append_rows(out, [_snip("https://example.com/b")])
    ws = load_workbook(out).active
    assert [c.value for c in ws[1]] == COLUMNS
    assert ws.max_row == 3


def test_cli_dedupes_reads_file_and_writes(tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "get_snippet", lambda url, **kw: _snip(url))
    urls = tmp_path / "urls.txt"
    urls.write_text("# comment\nhttps://example.com/a\n\nhttps://example.com/b\n")
    out = tmp_path / "o.csv"
    code = cli.main(["https://example.com/a", "-f", str(urls), "-o", str(out), "--delay", "0"])
    assert code == 0
    assert len(list(csv.DictReader(out.open(encoding="utf-8-sig")))) == 2


def test_cli_exit_code_is_nonzero_when_a_row_fails(tmp_path, monkeypatch):
    monkeypatch.setattr(
        cli, "get_snippet", lambda url, **kw: Snippet(url=url, status="fetch_error", error="x")
    )
    out = tmp_path / "o.csv"
    assert cli.main(["https://example.com/a", "-o", str(out), "--delay", "0"]) == 1
