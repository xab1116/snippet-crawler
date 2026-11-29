// Pure helpers (no browser APIs), shared by the side panel and the tests.

export const COLUMNS = ["url", "title", "text", "image_url", "site_name", "source",
  "status", "error", "fetched_at", "depth"];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Canonical form used to decide "have I seen this URL?" (drops #fragment). */
export function normalizeUrl(u) {
  try {
    const x = new URL(u);
    x.hash = "";
    return x.href;
  } catch {
    return u;
  }
}

export function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

export function pathOf(u) {
  const x = new URL(u);
  return x.pathname + x.search;
}

const FILE_EXT = /\.(jpe?g|png|gif|webp|svg|ico|pdf|zip|gz|rar|7z|mp3|mp4|mov|avi|css|js|json|xml|woff2?|ttf|exe|dmg|docx?|xlsx?|pptx?)$/i;
// Links a crawler must never open: with your logged-in browser session, a plain GET
// to these can sign you out, delete things or change state.
const RISKY = /(log-?out|sign-?out|sign-?off|delete|remove|unsubscribe|checkout|add-to-cart|cart\/add)/i;

export function skipUrl(u) {
  try {
    const x = new URL(u);
    return FILE_EXT.test(x.pathname) || RISKY.test(x.pathname + x.search);
  } catch {
    return true;
  }
}

/** Parse robots.txt, keeping the rules that apply to every crawler ("User-agent: *"). */
export function parseRobots(text) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const i = line.indexOf(":");
    if (!line || i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const val = line.slice(i + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if (key === "allow" || key === "disallow") {
      if (cur) cur.rules.push({ allow: key === "allow", path: val });
      lastWasAgent = false;
    } else if (key === "crawl-delay") {
      if (cur) cur.delay = parseFloat(val) || null;
      lastWasAgent = false;
    }
  }
  return groups.find((g) => g.agents.includes("*")) || { agents: [], rules: [], delay: null };
}

function patternToRegex(pattern) {
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp("^" + body + (anchored ? "$" : ""));
}

/** Longest matching rule wins; on a tie, Allow wins. No matching rule means allowed. */
export function robotsAllows(robots, pathWithQuery) {
  let best = null;
  for (const r of robots.rules) {
    if (r.path === "") continue; // "Disallow:" with nothing after it allows everything
    if (patternToRegex(r.path).test(pathWithQuery)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return best ? best.allow : true;
}

/** CSV that opens cleanly in Excel (BOM) and cannot run scraped text as a formula. */
export function toCsv(rows, columns = COLUMNS) {
  const cell = (v) => {
    if (v === null || v === undefined) return '""';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const lines = [columns.join(",")];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c])).join(","));
  return "﻿" + lines.join("\r\n");
}

export function trunc(s, n) {
  return s == null ? null : String(s).slice(0, n);
}
