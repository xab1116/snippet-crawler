import { extractPage, extractItems, nextAction } from "./lib/page-scripts.js";
import {
  COLUMNS, sleep, normalizeUrl, sameOrigin, pathOf, skipUrl,
  parseRobots, robotsAllows, toCsv, trunc,
} from "./lib/helpers.js";

const HARD_MAX_PAGES = 1000;
const MIN_DELAY = 500;
const LOAD_TIMEOUT = 20000;
const MAX_QUEUE = 5000;
const LOCAL_APP = "http://127.0.0.1:8000";

const $ = (id) => document.getElementById(id);
try { $("ver").textContent = "v" + chrome.runtime.getManifest().version; } catch {}
const state = { running: false, stop: false, results: [] };

// ---------- small UI helpers ----------
function setStatus(msg) { $("status").textContent = msg; }
function setProgress(done, total) {
  $("bar").style.display = "block";
  $("fill").style.width = Math.min(100, (100 * done) / Math.max(total, 1)) + "%";
}
function refreshButtons() {
  const has = state.results.length > 0;
  $("go").disabled = state.running;
  $("stop").disabled = !state.running;
  $("csv").disabled = !has;
  $("xlsx").disabled = !has;
  $("clear").disabled = !has || state.running;
}
function badge(text, cls) {
  const el = document.createElement("span");
  el.className = "badge " + cls;
  el.textContent = text;
  return el;
}
function card(row) {
  const item = document.createElement("div");
  item.className = "item";
  if (row.image_url) {
    const img = document.createElement("img");
    img.className = "thumb";
    img.referrerPolicy = "no-referrer";
    img.alt = "";
    img.src = row.image_url;
    item.append(img);
  } else {
    const ph = document.createElement("div");
    ph.className = "thumb";
    item.append(ph);
  }
  const body = document.createElement("div");
  const h = document.createElement("h3");
  h.textContent = row.title || "(no title)";
  const meta = document.createElement("div");
  meta.append(badge(row.status.replaceAll("_", " "),
    row.status === "ok" ? "ok" : row.status === "no_content" ? "warn2" : "bad"));
  if (row.source) meta.append(badge("via " + row.source, "warn2"));
  const p = document.createElement("p");
  p.textContent = row.text || row.error || "";
  const a = document.createElement("a");
  a.textContent = row.url;
  if (/^https?:\/\//i.test(row.url)) { a.href = row.url; a.target = "_blank"; a.rel = "noopener noreferrer"; }
  body.append(h, meta, p, a);
  item.append(body);
  return item;
}
function renderAll() {
  $("results").replaceChildren(...state.results.map(card));
  refreshButtons();
}
async function persist() {
  try { await chrome.storage.local.set({ results: state.results }); } catch { /* quota: keep going */ }
}

// ---------- rows ----------
function addRow(row) {
  state.results.push(row);
  $("results").append(card(row));
  refreshButtons();
  persist();
}
function rowFromPage(page, depth) {
  const none = !(page.title || page.text || page.image_url);
  return {
    url: trunc(page.url, 2048), title: trunc(page.title, 1000), text: trunc(page.text, 2000),
    image_url: trunc(page.image_url, 2048), site_name: trunc(page.site_name, 500),
    source: page.source, status: none ? "no_content" : "ok", error: null,
    fetched_at: new Date().toISOString().slice(0, 19) + "+00:00", depth,
  };
}
function rowFromItem(item, pageUrl) {
  const none = !(item.title || item.text || item.image_url);
  return {
    url: trunc(item.url || pageUrl, 2048), title: trunc(item.title, 1000), text: trunc(item.text, 2000),
    image_url: trunc(item.image_url, 2048), site_name: null, source: "list-item",
    status: none ? "no_content" : "ok", error: null,
    fetched_at: new Date().toISOString().slice(0, 19) + "+00:00", depth: 0,
  };
}
function failRow(url, status, error, depth) {
  return {
    url: trunc(url, 2048), title: null, text: null, image_url: null, site_name: null, source: null,
    status, error, fetched_at: new Date().toISOString().slice(0, 19) + "+00:00", depth,
  };
}

// ---------- browser plumbing ----------
function waitForLoad(tabId, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(ok);
    };
    const listener = (id, info) => { if (id === tabId && info.status === "complete") finish(true); };
    chrome.tabs.onUpdated.addListener(listener);
    const timer = setTimeout(() => finish(false), timeout);
  });
}
async function navigate(tabId, url) {
  const loaded = waitForLoad(tabId, LOAD_TIMEOUT);
  await chrome.tabs.update(tabId, { url });
  const ok = await loaded;
  await sleep(700); // let scripts on the page draw their content
  return ok;
}
async function waitIfLoading(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === "loading") { await waitForLoad(tabId, LOAD_TIMEOUT); await sleep(700); }
}
async function inject(tabId, func, args = []) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res ? res.result : null;
}
async function loadRobots(origin) {
  try {
    const r = await fetch(origin + "/robots.txt", { credentials: "omit" });
    if (!r.ok) return parseRobots("");
    return parseRobots(await r.text());
  } catch {
    return parseRobots("");
  }
}

// ---------- the two crawl modes ----------
async function collectDetails(cfg, tabId, robots, origin) {
  // Phase 2: open each list item's own page for a fuller description.
  const rows = state.results.filter((r) => r.source === "list-item" && r.url);
  let n = 0;
  for (const row of rows) {
    if (state.stop) break;
    n++;
    setProgress(n, rows.length);
    setStatus(`Opening item pages: ${n} of ${rows.length}…`);
    if (!sameOrigin(row.url, origin) || skipUrl(row.url) || !robotsAllows(robots, pathOf(row.url))) continue;
    if (!(await navigate(tabId, row.url))) continue;
    let page;
    try { page = await inject(tabId, extractPage); } catch { page = null; }
    if (page) {
      row.text = trunc(page.text, 2000) || row.text;
      if (page.image_url && page.source === "opengraph") row.image_url = trunc(page.image_url, 2048);
      row.source = "list+detail";
    }
    await sleep(cfg.delay);
  }
  renderAll();
  persist();
}

async function runPagination(cfg, tabId, robots, origin) {
  let nav = cfg.startUrl;
  const fingerprints = new Set();
  const visited = new Set();
  const seenItems = new Set();
  let reason = "Reached the page limit";
  let pages = 0;
  while (pages < cfg.max && !state.stop) {
    if (state.results.length >= HARD_MAX_PAGES) { reason = `Reached the ${HARD_MAX_PAGES}-row limit`; break; }
    if (nav) {
      if (!robotsAllows(robots, pathOf(nav))) { addRow(failRow(nav, "blocked_by_robots", "robots.txt disallows this page", 0)); reason = "Next page is blocked by robots.txt"; break; }
      visited.add(normalizeUrl(nav));
      if (!(await navigate(tabId, nav))) { addRow(failRow(nav, "fetch_error", "page did not finish loading", 0)); reason = "A page failed to load"; break; }
    }
    let page;
    try { page = await inject(tabId, extractPage); } catch (e) { page = null; }
    if (!page) { addRow(failRow(nav || cfg.startUrl, "fetch_error", "could not read the page", 0)); reason = "Could not read a page"; break; }
    if (fingerprints.has(page.fingerprint)) { reason = "The page repeated, so the list has ended"; break; }
    fingerprints.add(page.fingerprint);
    pages++;

    // One row per card on a list page; one row for the page itself if it isn't a list.
    let items = [];
    if (cfg.items) { try { items = (await inject(tabId, extractItems)) || []; } catch { items = []; } }
    if (items.length) {
      for (const it of items) {
        const key = it.url || it.title;
        if (seenItems.has(key)) continue;
        seenItems.add(key);
        addRow(rowFromItem(it, page.url));
        if (state.results.length >= HARD_MAX_PAGES) break;
      }
    } else {
      addRow(rowFromPage(page, 0));
    }
    setProgress(pages, cfg.max);
    setStatus(`Page ${pages} of up to ${cfg.max} · ${state.results.length} items collected…`);
    if (pages >= cfg.max) break;

    const nx = await inject(tabId, nextAction, [cfg.nextSelector, false]).catch(() => null);
    if (!nx || !nx.found) { reason = nx && nx.error ? `Next selector problem: ${nx.error}` : "No Next button found, so the list has ended"; break; }
    await sleep(cfg.delay);
    if (state.stop) break;
    if (nx.href) {
      if (!sameOrigin(nx.href, origin)) { reason = "The Next link leaves this website"; break; }
      if (visited.has(normalizeUrl(nx.href))) { reason = "The Next link loops back to a page already seen"; break; }
      nav = nx.href;
    } else {
      nav = null; // a button, not a link: click it and read what changes
      await inject(tabId, nextAction, [cfg.nextSelector, true]).catch(() => null);
      await sleep(1500);
      await waitIfLoading(tabId);
    }
  }
  if (cfg.detail && !state.stop) await collectDetails(cfg, tabId, robots, origin);
  return state.stop ? "Stopped" : reason;
}


async function runSite(cfg, tabId, robots, origin) {
  const queue = [{ url: cfg.startUrl, depth: 0 }];
  const seen = new Set([normalizeUrl(cfg.startUrl)]);
  const recorded = new Set();
  const scopePrefix = origin + new URL(cfg.startUrl).pathname.replace(/[^/]*$/, "");
  while (queue.length && state.results.length < cfg.max && !state.stop) {
    const { url, depth } = queue.shift();
    if (!robotsAllows(robots, pathOf(url))) { addRow(failRow(url, "blocked_by_robots", "robots.txt disallows this page", depth)); continue; }
    const ok = await navigate(tabId, url);
    const tab = await chrome.tabs.get(tabId);
    const finalUrl = tab.url || url;
    if (!ok || finalUrl.startsWith("chrome-error")) { addRow(failRow(url, "fetch_error", "page did not load", depth)); await sleep(cfg.delay); continue; }
    if (recorded.has(normalizeUrl(finalUrl))) { await sleep(cfg.delay); continue; } // redirected to a page already done
    recorded.add(normalizeUrl(finalUrl));
    let page;
    try { page = await inject(tabId, extractPage); } catch (e) { page = null; }
    if (!page) { addRow(failRow(finalUrl, "fetch_error", "could not read the page", depth)); await sleep(cfg.delay); continue; }
    addRow(rowFromPage(page, depth));
    setProgress(state.results.length, cfg.max);
    setStatus(`Collected ${state.results.length} of up to ${cfg.max} pages · ${queue.length} waiting…`);

    if (sameOrigin(finalUrl, origin) && depth < cfg.maxDepth) {
      const candidates = [...page.links];
      for (const link of candidates) {
        if (queue.length >= MAX_QUEUE) break;
        const n = normalizeUrl(link);
        if (seen.has(n) || !sameOrigin(link, origin) || skipUrl(link)) continue;
        if (cfg.scope && !link.startsWith(scopePrefix)) continue;
        seen.add(n);
        queue.push({ url: link, depth: depth + 1 });
      }
    }
    await sleep(cfg.delay);
  }
  if (state.stop) return "Stopped";
  return state.results.length >= cfg.max ? "Reached the page limit" : "No more pages to visit";
}

// ---------- start / stop ----------
async function start() {
  let startUrl;
  try {
    const u = new URL($("start").value.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    startUrl = u.href;
  } catch { setStatus("Enter a full web address starting with http:// or https://"); return; }
  const origin = new URL(startUrl).origin;

  // Must be the first await so Chrome still sees the button click.
  const granted = await chrome.permissions.request({ origins: [origin + "/*"] });
  if (!granted) { setStatus("Permission to read " + origin + " was not granted, so nothing was crawled."); return; }

  const clamp = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const cfg = {
    startUrl, mode: $("mode").value,
    max: clamp($("max").value, 1, HARD_MAX_PAGES, 50),
    delay: clamp($("delay").value, MIN_DELAY, 30000, 1500),
    maxDepth: clamp($("depth").value, 0, 10, 3),
    scope: $("scope").checked, nextSelector: $("nextSel").value.trim(),
    items: $("items").checked, detail: $("detail").checked,
  };

  state.running = true; state.stop = false; state.results = []; renderAll();
  refreshButtons();
  setStatus("Reading robots.txt…");
  let tabId = null;
  try {
    const robots = await loadRobots(origin);
    if (robots.delay) cfg.delay = Math.max(cfg.delay, Math.min(robots.delay * 1000, 10000));
    if (!robotsAllows(robots, pathOf(startUrl))) { setStatus("robots.txt asks crawlers not to visit this page, so nothing was crawled."); return; }
    const tab = await chrome.tabs.create({ url: "about:blank", active: false });
    tabId = tab.id;
    const reason = cfg.mode === "site"
      ? await runSite(cfg, tabId, robots, origin)
      : await runPagination(cfg, tabId, robots, origin);
    const ok = state.results.filter((r) => r.status === "ok").length;
    setStatus(`${reason}. ${ok} of ${state.results.length} pages collected.`);
  } catch (e) {
    setStatus("Crawl stopped by an error: " + (e && e.message ? e.message : e));
  } finally {
    if (tabId !== null) chrome.tabs.remove(tabId).catch(() => {});
    state.running = false;
    refreshButtons();
    persist();
  }
}

// ---------- exports ----------
function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportCsv() {
  saveBlob(new Blob([toCsv(state.results, COLUMNS)], { type: "text/csv;charset=utf-8" }), "snippets.csv");
}
async function exportXlsx() {
  const rows = state.results.map(({ depth, ...r }) => r); // server template has no depth column
  try {
    const r = await fetch(LOCAL_APP + "/api/export", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snippets: rows }),
    });
    if (!r.ok) throw new Error("app answered " + r.status);
    saveBlob(await r.blob(), "snippets.xlsx");
    setStatus("Excel file downloaded.");
  } catch {
    setStatus("Couldn't reach the Snippet Crawler app. Double-click Snippet Crawler.command, then try again (or use CSV).");
  }
}

// ---------- wiring ----------
async function useCurrentTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && /^https?:/i.test(tab.url)) $("start").value = tab.url;
  } catch { /* no access: user can paste instead */ }
}
$("mode").onchange = () => {
  const site = $("mode").value === "site";
  $("siteOpts").classList.toggle("hidden", !site);
  $("paginationOpts").classList.toggle("hidden", site);
};
$("useTab").onclick = (e) => { e.preventDefault(); useCurrentTab(); };
$("go").onclick = start;
$("stop").onclick = () => { state.stop = true; setStatus("Stopping after the current page…"); };
$("csv").onclick = exportCsv;
$("xlsx").onclick = exportXlsx;
$("clear").onclick = () => { state.results = []; renderAll(); persist(); setStatus(""); $("bar").style.display = "none"; };

(async () => {
  await useCurrentTab();
  try {
    const saved = await chrome.storage.local.get("results");
    if (Array.isArray(saved.results)) { state.results = saved.results; renderAll(); }
  } catch { /* nothing saved yet */ }
  refreshButtons();
})();
