from __future__ import annotations

import csv
from pathlib import Path

from .models import Snippet

COLUMNS = ["url", "title", "text", "image_url", "site_name", "source", "status", "error", "fetched_at"]


def append_csv(path: str | Path, snippets: list[Snippet]) -> None:
    """Append rows to a CSV, writing the header if the file is new. Opens in Excel/Sheets."""
    path = Path(path)
    is_new = not path.exists() or path.stat().st_size == 0
    with path.open("a", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=COLUMNS)
        if is_new:
            writer.writeheader()
        for s in snippets:
            writer.writerow(s.to_dict())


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
        ws.append([d[c] for c in COLUMNS])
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
