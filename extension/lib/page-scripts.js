// Functions in this file are injected into web pages with chrome.scripting.executeScript.
// Chrome serialises them, so each one must be SELF-CONTAINED: no references to anything
// outside its own body (helpers are defined inside).

/** Read the current page: title, snippet text, main image, outgoing links. */
export function extractPage() {
  const doc = document;
  const clean = (t, limit) => {
    if (!t) return null;
    t = String(t).replace(/\s+/g, " ").trim();
    if (t.length > limit) {
      t = t.slice(0, limit);
      const i = t.lastIndexOf(" ");
      if (i > limit * 0.5) t = t.slice(0, i);
      t = t.replace(/[,;:\- ]+$/, "") + "…";
    }
    return t || null;
  };
  const meta = (...names) => {
    for (const n of names) {
      const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
      const c = el && el.getAttribute("content");
      if (c && c.trim()) return c.trim();
    }
    return null;
  };
  const abs = (u) => {
    try { return new URL(u, doc.baseURI).href; } catch { return null; }
  };

  // Layer 2: JSON-LD (schema.org)
  let ld = {};
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse(s.textContent || ""); } catch { continue; }
    const items = Array.isArray(data) ? data : (data && data["@graph"]) || [data];
    const hit = items.find((i) => i && typeof i === "object" && (i.image || i.description));
    if (hit) { ld = hit; break; }
  }
  let ldImg = ld.image;
  if (Array.isArray(ldImg)) ldImg = ldImg[0];
  if (ldImg && typeof ldImg === "object") ldImg = ldImg.url;
  if (typeof ldImg !== "string") ldImg = null;

  let title = meta("og:title", "twitter:title") || ld.headline || ld.name || doc.title || null;
  let text = meta("og:description", "twitter:description", "description") || ld.description || null;
  let image = meta("og:image", "og:image:url", "twitter:image") || ldImg;
  const site = meta("og:site_name");
  let source = meta("og:image", "og:title") ? "opengraph" : Object.keys(ld).length ? "jsonld" : null;

  // Layer 3: look at the page itself
  const root = doc.querySelector("main, article") || doc.body || doc.documentElement;
  if (!image) {
    const BAD = /(logo|sprite|icon|avatar|pixel|tracking|blank|spacer)/i;
    let best = null, bestScore = 0;
    for (const img of root.querySelectorAll("img")) {
      const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src");
      if (!src || src.startsWith("data:") || BAD.test(src)) continue;
      const w = img.naturalWidth || parseInt(img.getAttribute("width"), 10) || 0;
      const h = img.naturalHeight || parseInt(img.getAttribute("height"), 10) || 0;
      const score = w * h || 1;
      if (score > bestScore) { best = src; bestScore = score; }
    }
    if (best) { image = best; source = source || "heuristic"; }
  }
  if (!text) {
    for (const p of root.querySelectorAll("p")) {
      const t = (p.textContent || "").replace(/\s+/g, " ").trim();
      if (t.length >= 80) { text = t; source = source || "heuristic"; break; }
    }
  }

  // Fingerprint of what is on screen, used to notice when a crawl is going in circles.
  const body = (doc.body && (doc.body.innerText || doc.body.textContent)) || "";
  let h = 5381;
  const sample = body.slice(0, 5000);
  for (let i = 0; i < sample.length; i++) h = ((h << 5) + h + sample.charCodeAt(i)) | 0;

  const links = new Set();
  for (const a of doc.querySelectorAll("a[href]")) {
    if (links.size >= 2000) break;
    try {
      const u = new URL(a.getAttribute("href"), doc.baseURI);
      if (u.protocol === "http:" || u.protocol === "https:") { u.hash = ""; links.add(u.href); }
    } catch { /* ignore malformed href */ }
  }

  return {
    url: doc.location.href,
    title: clean(title, 200),
    text: clean(text, 300),
    image_url: image ? abs(image) : null,
    site_name: clean(site, 100),
    source,
    fingerprint: String(h),
    links: [...links],
  };
}

/**
 * Find the repeated "cards" on a listing page (products, articles, search results) and
 * return one snippet per card. Returns [] when the page has no convincing repeated list,
 * in which case callers fall back to reading the page as a single item.
 *
 * How it decides: for every element with at least 3 children, children are grouped by tag +
 * class. A group counts as a list when most members contain a link. Groups are scored by
 * size, boosted when members have images or sit in the main content, and penalised when they
 * look like menus (short text, no images) or sit in nav/header/footer.
 */
export function extractItems() {
  const doc = document;
  const view = doc.defaultView;
  const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "BR", "HR", "NOSCRIPT", "TEMPLATE"]);
  const BAD_IMG = /(logo|sprite|icon|avatar|pixel|tracking|blank|spacer)/i;

  const visible = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden) return false;
      const cs = view.getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    }
    return true;
  };
  const clean = (t, limit) => {
    if (!t) return null;
    t = String(t).replace(/\s+/g, " ").trim();
    if (t.length > limit) {
      t = t.slice(0, limit);
      const i = t.lastIndexOf(" ");
      if (i > limit * 0.5) t = t.slice(0, i);
      t = t.replace(/[,;:\- ]+$/, "") + "…";
    }
    return t || null;
  };
  const absUrl = (u) => { try { return new URL(u, doc.baseURI).href; } catch { return null; } };
  const sig = (el) => el.tagName + "." + [...el.classList].sort().join(".");
  const imgSrc = (img) => {
    const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") ||
      img.getAttribute("data-lazy-src") || (img.getAttribute("srcset") || "").trim().split(/\s+/)[0];
    return src && !src.startsWith("data:") && !BAD_IMG.test(src) ? src : null;
  };

  // ---- 1. find the best repeated group ----
  let best = null, bestScore = 0;
  for (const parent of doc.querySelectorAll("body *")) {
    if (parent.children.length < 3 || SKIP.has(parent.tagName)) continue;
    const groups = new Map();
    for (const k of parent.children) {
      if (SKIP.has(k.tagName)) continue;
      const s = sig(k);
      if (!groups.has(s)) groups.set(s, []);
      groups.get(s).push(k);
    }
    for (const g0 of groups.values()) {
      if (g0.length < 3) continue;
      const g = g0.filter(visible);
      if (g.length < 3) continue;
      let links = 0, imgs = 0, textLen = 0;
      for (const k of g) {
        if (k.matches("a[href]") || k.querySelector("a[href]")) links++;
        if (k.matches("img") || k.querySelector("img")) imgs++;
        textLen += (k.textContent || "").trim().length;
      }
      const avg = textLen / g.length;
      if (links < g.length * 0.7 || avg < 3 || avg > 3000) continue;
      const imgRatio = imgs / g.length;
      let score = g.length;
      if (imgRatio >= 0.6) score *= 3;
      if (avg < 25 && imgRatio < 0.3) score *= 0.3;            // looks like a menu
      if (parent.closest("nav, header, footer, aside, [role=navigation]")) score *= 0.2;
      if (parent.closest("main, article, [role=main], #content, .content")) score *= 1.5;
      if (score > bestScore) { best = g; bestScore = score; }
    }
  }
  if (!best) return [];

  // ---- 2. read one snippet from each card ----
  const items = [];
  for (const card of best) {
    const anchors = card.matches("a[href]") ? [card] : [...card.querySelectorAll("a[href]")];
    const headLink = card.querySelector("h1 a[href], h2 a[href], h3 a[href], h4 a[href], h5 a[href], h6 a[href]");
    const main = headLink || anchors.find((a) => (a.textContent || "").trim()) || anchors[0];
    const url = main ? absUrl(main.getAttribute("href")) : null;
    const heading = card.querySelector("h1, h2, h3, h4, h5, h6");
    const img = [...card.querySelectorAll("img")].find((i) => imgSrc(i));
    const GENERIC = /^\(?\s*(about|more|read more|view|view more|details|link|here|click here|see more|learn more|open)\s*\)?$/i;
    const good = (t) => { t = (t || "").replace(/\s+/g, " ").trim(); return t.length >= 3 && !GENERIC.test(t) ? t : null; };
    // first chunk of visible text that is not inside a link (e.g. a quote, a headline span)
    let lead = null;
    for (const el of card.querySelectorAll("span, p, div, li, blockquote, strong, b")) {
      if (el.closest("a") || el.querySelector("span, p, div, li, blockquote, a")) continue;
      const t = good(el.textContent);
      if (t && t.length >= 10) { lead = t; break; }
    }
    const rawTitle = good(main && main.getAttribute("title")) ||   // full title; link text is often cut short
      good(heading && heading.textContent) ||
      good(img && img.getAttribute("alt")) ||
      good(main && main.textContent) ||
      lead;
    const title = clean(rawTitle, 300);
    let body = null;
    for (const p of card.querySelectorAll("p")) {
      const t = (p.textContent || "").replace(/\s+/g, " ").trim();
      if (t.length >= 20) { body = t; break; }
    }
    if (!body) {
      let all = (card.textContent || "").replace(/\s+/g, " ").trim();
      if (rawTitle) all = all.replace(rawTitle.replace(/\s+/g, " "), "").trim();
      body = all;
    }
    if (!url && !title) continue;
    items.push({
      url, title, text: clean(body, 300),
      image_url: img ? absUrl(imgSrc(img)) : null,
    });
  }
  return items.length >= 3 ? items : [];
}

/**
 * Find the "next page" control. With doClick = true and no usable link, clicks it.
 * Returns { found, how, score, text, href }. `href` is set when the control is a plain link.
 *
 * Detection order (highest score wins, minimum 50):
 *   rel="next" (100) > text like "Next"/"Older" (85) > arrow-only buttons (65) >
 *   text containing "next" (62) > "Load more" (55) > class/id containing "next" (50) >
 *   the item after the current page number in a pagination bar (58).
 * Controls inside a nav/pagination container get +15; disabled, hidden, or
 * "previous"-style controls are ignored. A custom CSS selector overrides everything.
 */
export function nextAction(customSelector, doClick) {
  const doc = document;
  const view = doc.defaultView;

  const visible = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden) return false;
      const cs = view.getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
    }
    return true;
  };
  const disabled = (el) => {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return true;
    for (let n = el, i = 0; n && i < 2; n = n.parentElement, i++) {
      if (/(^|[\s_-])(disabled|inactive)([\s_-]|$)/i.test(String(n.className || ""))) return true;
    }
    return false;
  };
  const textOf = (el) =>
    (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || el.value || "")
      .replace(/\s+/g, " ").trim();
  const hrefOf = (el) => {
    const raw = el.getAttribute && el.getAttribute("href");
    if (!raw || raw.startsWith("#") || /^javascript:/i.test(raw)) return null;
    try { return new URL(raw, doc.baseURI).href; } catch { return null; }
  };
  const inPager = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.tagName === "NAV" || /paginat|pager|pagi(nation)?\b/i.test(
        String(p.className || "") + " " + (p.getAttribute("aria-label") || ""))) return true;
    }
    return false;
  };

  const scoreEl = (el) => {
    const t = textOf(el).toLowerCase();
    if (t.length > 40) return 0; // long link text is page content, not a pager button
    const cls = (String(el.className || "") + " " + (el.id || "")).toLowerCase();
    const w = t.replace(/[«»‹›←→<>▶◀❮❯⟨⟩…]+/g, " ").replace(/\s+/g, " ").trim();
    if (/\b(prev|previous|newer|first|last|back)\b/.test(w) ||
        /(^|[-_\s])(prev|previous)([-_\s]|$)/.test(cls)) return 0;
    if (w === "" && /[«‹←◀❮⟨]/.test(t)) return 0;
    let s = 0;
    if (/^(next|next page|go to next page|next posts?|older|older posts|older entries)$/.test(w)) s = 85;
    else if (w === "" && /[›»→>▶❯⟩]/.test(t)) s = 65;
    else if (/\bnext\b/.test(w)) s = 62;
    else if (/^(load more|show more|view more|see more|more|more results)$/.test(w)) s = 55;
    if (/(^|[-_\s])next([-_\s]|$)|pagination-next|pager-next|page-next/.test(cls)) s = Math.max(s, 50);
    if (s > 0 && inPager(el)) s += 15;
    return Math.min(s, 99);
  };

  const result = (el, how, score) => ({
    found: true, how, score,
    text: textOf(el).slice(0, 60),
    href: hrefOf(el) || (el.tagName === "LINK" ? el.href : null),
  });
  const finish = (el, info) => {
    if (doClick && el && !info.href) el.click();
    return info;
  };

  // 0. The user told us which element it is.
  if (customSelector) {
    let el;
    try { el = doc.querySelector(customSelector); } catch { return { found: false, error: "invalid selector" }; }
    if (!el) return { found: false, error: "selector matched nothing" };
    if (disabled(el)) return { found: false, error: "selector matched a disabled control" };
    return finish(el, result(el, "custom", 100));
  }

  // 1. rel="next" is an explicit declaration by the site.
  const rel = doc.querySelector('a[rel~="next"][href], link[rel~="next"][href]');
  if (rel && (rel.tagName === "LINK" || (visible(rel) && !disabled(rel)))) {
    return finish(rel, result(rel, "rel-next", 100));
  }

  // 2. Score every button-like control.
  let best = null, bestScore = 0, how = "text";
  for (const el of doc.querySelectorAll('a, button, [role="button"], input[type="button"], input[type="submit"]')) {
    if (!visible(el) || disabled(el)) continue;
    const s = scoreEl(el);
    if (s > bestScore) { best = el; bestScore = s; }
  }

  // 3. The entry right after the current page number ("1 [2] 3 4").
  const cur = doc.querySelector('[aria-current="page"], li.active, li.current, .page-item.active, a.current, span.current');
  if (cur && inPager(cur) && bestScore < 58) {
    const node = cur.closest("li") || cur;
    const sib = node.nextElementSibling;
    const target = sib && (sib.matches("a, button") ? sib : sib.querySelector("a, button"));
    if (target && visible(target) && !disabled(target) &&
        (/^\d+$/.test(textOf(target)) || scoreEl(target) > 0)) {
      best = target; bestScore = 58; how = "pagination-sibling";
    }
  }

  if (!best || bestScore < 50) return { found: false };
  return finish(best, result(best, how, bestScore));
}
