#!/bin/bash
# Double-click this file to start Snippet Crawler and open it in your browser.
cd "$(dirname "$0")" || exit 1
chflags -R nohidden .venv 2>/dev/null   # macOS can hide the install files; this un-hides them

if [ ! -x .venv/bin/uvicorn ]; then
  echo "Setup needed first. See README.md (Install)."; read -r -p "Press Return to close."; exit 1
fi

URL="http://127.0.0.1:8000"
if curl -s -o /dev/null "$URL/health"; then
  echo "Already running - opening it."; open "$URL"; exit 0
fi

echo "Starting Snippet Crawler at $URL"
echo "Close this window (or press Ctrl+C) to stop it."
(sleep 2 && open "$URL") &
exec .venv/bin/uvicorn snippet_crawler.api:app --host 127.0.0.1 --port 8000
