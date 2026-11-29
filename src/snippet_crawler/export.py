from __future__ import annotations

import csv
import io
from collections import Counter
from pathlib import Path

from .models import Snippet

COLUMNS = ["url", "title", "text", "image_url", "site_name", "source", "status", "error", "fetched_at"]
# Always shown in a built workbook; the rest only appear when at least one row has a value.
CORE_COLUMNS = {"url", "title", "text", "image_url", "status"}
WIDTHS = {"url": 40, "title": 36, "text": 70, "image_url": 50, "site_name": 18,
          "source": 12, "status": 18, "error": 34, "fetched_at": 22}


def _csv_safe(value):
    """Stop spreadsheet apps from running scraped text as a formula (CSV injection)."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def _set_cell(cell, value) -> None:
    cell.value = value
    if isinstance(value, str) and value.startswith("="):
        cell.data_type = "s"  # store as plain text, never as a formula


def append_csv(path: str | Path, snippets: list[Snippet]) -> None:
    """Append rows to a CSV, writing the header if the file is new. Opens in Excel/Sheets."""
    path = Path(path)
    is_new = not path.exists() or path.stat().st_size == 0
    with path.open("a", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        if is_new:
            writer.writeheader()
        for s in snippets:
            writer.writerow({k: _csv_safe(v) for k, v in s.to_dict().items()})


def append_xlsx(path: str | Path, snippets: list[Snippet]) -> None:
    """Append rows to an .xlsx workbook, creating it (with a header row) if needed."""
    from openpyxl import Workbook, load_workbook

    path = Path(path)
    if path.exists():
        wb = load_workbook(path)
        ws = wb.active
    else:
        wb = Workbook()
        ws = wb.active
        ws.title = "snippets"
        ws.append(COLUMNS)
        ws.freeze_panes = "A2"
        for col, width in zip("ABCDEFGHI", (45, 40, 70, 60, 20, 12, 18, 30, 22)):
            ws.column_dimensions[col].width = width
    for s in snippets:
        d = s.to_dict()
        row = ws.max_row + 1
        for i, c in enumerate(COLUMNS, 1):
            _set_cell(ws.cell(row=row, column=i), d[c])
    wb.save(path)


def append_rows(path: str | Path, snippets: list[Snippet]) -> None:
    """Pick the format from the file extension (.csv or .xlsx)."""
    suffix = Path(path).suffix.lower()
    if suffix == ".xlsx":
        append_xlsx(path, snippets)
    elif suffix == ".csv":
        append_csv(path, snippets)
    else:
        raise ValueError(f"unsupported output format {suffix!r}; use .csv or .xlsx")


def build_xlsx(snippets: list[Snippet]) -> bytes:
    """Build a fresh, formatted workbook from one batch of results.

    The layout adapts to the findings: optional columns (site name, source, error, ...) are
    left out when nothing was found for them, status cells are colour-coded, and a Summary
    sheet counts what happened.
    """
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    rows = [s.to_dict() for s in snippets]
    cols = [c for c in COLUMNS if c in CORE_COLUMNS or any(r[c] for r in rows)]

    wb = Workbook()
    ws = wb.active
    ws.title = "Snippets"

    header_fill = PatternFill("solid", fgColor="1F3A5F")
    for i, c in enumerate(cols, 1):
        cell = ws.cell(row=1, column=i, value=c.replace("_", " ").title())
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = header_fill
        cell.alignment = Alignment(vertical="center")
        ws.column_dimensions[get_column_letter(i)].width = WIDTHS[c]
    ws.row_dimensions[1].height = 22

    ok_fill = PatternFill("solid", fgColor="D9F2E3")
    bad_fill = PatternFill("solid", fgColor="FADBD8")
    warn_fill = PatternFill("solid", fgColor="FCF3CF")
    link_font = Font(color="0563C1", underline="single")
    top_wrap = Alignment(vertical="top", wrap_text=True)

    for r, d in enumerate(rows, 2):
        for i, c in enumerate(cols, 1):
            cell = ws.cell(row=r, column=i)
            _set_cell(cell, d[c])
            cell.alignment = top_wrap
            if c in ("url", "image_url") and d[c] and len(d[c]) < 2000:
                cell.hyperlink = d[c]
                cell.font = link_font
            if c == "status":
                cell.fill = ok_fill if d[c] == "ok" else warn_fill if d[c] == "no_content" else bad_fill

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{max(len(rows) + 1, 2)}"

    summary = wb.create_sheet("Summary")
    summary.column_dimensions["A"].width = 26
    summary.column_dimensions["B"].width = 12
    summary["A1"] = "Crawl summary"
    summary["A1"].font = Font(bold=True, size=14)
    lines = [("Pages crawled", len(rows)),
             ("Succeeded (ok)", sum(r["status"] == "ok" for r in rows)),
             ("Failed / empty", sum(r["status"] != "ok" for r in rows)),
             ("With an image", sum(bool(r["image_url"]) for r in rows))]
    lines += [(f"Status: {k}", v) for k, v in Counter(r["status"] for r in rows).items()]
    lines += [(f"Found via: {k}", v) for k, v in Counter(r["source"] for r in rows if r["source"]).items()]
    for n, (label, value) in enumerate(lines, 3):
        summary.cell(row=n, column=1, value=label)
        summary.cell(row=n, column=2, value=value)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
