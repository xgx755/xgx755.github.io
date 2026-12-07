// Browser side. Pages arrive pre-rendered in their default state; this script only
// (1) re-renders a view whose URL state differs from the default, (2) handles controls,
// search, sorting and history, (3) builds CSV downloads for re-rendered tables, (4) sends a
// district-list page to the right district when the address is a near miss, and (5) adds the
// progressive enhancements: chart tooltips, caveat popovers, the peer sheet, copy citation / link.
// No visible words are written here: every string is read from the page (copy dictionary at build time).
import { parsePath, parseQuery, serializeQuery, href, sameState, defaults, normalizeSlug, normQ, VIEWS, setBase, withBase } from "./lib/state.mjs";
import { renderView, navHtml, csvFor } from "./lib/render.mjs";
import { createCopy } from "./lib/copy.mjs";

const boot = JSON.parse(document.getElementById("boot").textContent);
setBase(boot.base || "");
const root = document.documentElement;
root.classList.add("js");

enhance();
if (boot.list) listPage(); else districtPage();

function listPage() {
  const p = parsePath(location.pathname);
  const guess = p.slug && boot.list.includes(p.slug) ? p.slug : normalizeSlug(p.rawSlug);
  if (guess && boot.list.includes(guess)) {
    const view = VIEWS.includes((p.rawView || "").toLowerCase()) ? p.rawView.toLowerCase() : null;
    if (view === "changed" && (boot.unchanged || []).includes(guess)) { location.replace(withBase(`/${guess}/`)); return; }
    const target = withBase(`/${guess}/`) + (view && view !== "headline" && view !== "local" ? `${view}/` : "") + (view ? location.search : "");
    if (target !== location.pathname + location.search) location.replace(target);
  }
}

function districtPage() {
  const { slug, view, ctx } = boot;
  const main = document.getElementById("main");
  let state = parseQuery(location.search, ctx);
  let data = null, copy = null, prog = null, tables = [];
  const mapFig = document.getElementById("map");
  const mapHtml = mapFig ? mapFig.outerHTML : null; // the build-time map, reused when a view re-renders

  async function getJson(u) { const r = await fetch(u, { credentials: "same-origin" }); if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }
  async function ensureData() {
    if (data) return;
    const [d, meta, dict] = await Promise.all([getJson(withBase(`/data/districts/${slug}.json`)), getJson(withBase("/data/meta.json")), getJson(boot.copyUrl)]);
    data = { d, meta }; copy = createCopy(dict);
  }
  async function render() {
    try {
      await ensureData();
      prog = null;
      if (view === "programs" && state.prog) {
        try { prog = await getJson(withBase(`/data/programs/${slug}/${state.prog}.json`)); } catch (e) { prog = null; }
      }
      const M = { slug, view, state, ctx, d: data.d, meta: data.meta, copy, prog, origin: location.origin, static: false, map: null, mapHtml };
      const out = renderView(M);
      tables = out.tables;
      main.innerHTML = out.html;
      const nav = document.querySelector("nav.nav"); if (nav) nav.outerHTML = navHtml(M);
      wireCsv(); applySearch(); fillPrintUrl();
    } catch (e) {
      main.insertAdjacentHTML("afterbegin", `<p class="error" role="alert">${copy ? copy.t("ui.load_error") : ""}</p>`);
    }
    main.classList.add("ready");
  }
  function wireCsv() {
    for (const a of main.querySelectorAll("a[data-csv]")) {
      const T = tables.find((t) => t.id === a.dataset.csv); if (!T) continue;
      a.href = URL.createObjectURL(new Blob([csvFor(T)], { type: "text/csv;charset=utf-8" }));
    }
  }
  function applySearch() {
    const inp = document.getElementById("prog-search"); if (!inp) return;
    const q = inp.value.trim().toLowerCase();
    const rows = main.querySelectorAll("tr[data-search]"); let n = 0;
    rows.forEach((tr) => { const hit = !q || tr.dataset.search.includes(q); tr.hidden = !hit; n += hit; });
    // a search shows every match; the first-20 limit applies to the unfiltered list only
    for (const t of main.querySelectorAll(".tbl[data-table]")) t.classList.toggle("searching", !!q);
    // grouped lists: a group with no matching row is hidden, with its heading
    for (const t of main.querySelectorAll(".tbl[data-table]")) {
      const any = !q || [...t.querySelectorAll("tr[data-search]")].some((tr) => !tr.hidden);
      t.hidden = !any; const h = t.previousElementSibling; if (h && h.classList.contains("grp-t")) h.hidden = !any;
    }
    const c = document.getElementById("search-count"); if (c) c.textContent = q ? `${n} / ${rows.length}` : "";
    const none = document.getElementById("no-match"); if (none) none.hidden = n > 0;
  }
  function go(next, push = true) {
    state = next;
    const url = href(slug, view, state, ctx);
    if (push) history.pushState(null, "", url); else history.replaceState(null, "", url);
    return render();
  }

  // initial
  if (view !== "headline" && view !== "methods" && view !== "sources" && !sameState(state, defaults(ctx))) render(); else { main.classList.add("ready"); applySearch(); }
  fillPrintUrl();

  document.addEventListener("change", (e) => {
    const f = e.target.closest("form[data-ctl]"); if (!f) return;
    const v = Object.fromEntries(new FormData(f));
    const next = { ...state };
    if (v.lines) next.lines = v.lines;
    if (v.m) next.m = v.m;
    const a = v.fy0 ? +v.fy0 : state.fy[0], b = v.fy1 ? +v.fy1 : state.fy[1];
    next.fy = a <= b ? [a, b] : (v.fy0 ? [b, a] : [b, b]);
    go(parseQuery(serializeQuery(next, ctx), ctx)); // keep only valid, canonical state
  });
  document.addEventListener("submit", (e) => { if (e.target.closest("form[data-ctl]")) e.preventDefault(); });
  let qTimer = null;
  document.addEventListener("input", (e) => {
    if (e.target.id !== "prog-search") return;
    applySearch();
    clearTimeout(qTimer); // q goes into the URL without a history entry per keystroke
    qTimer = setTimeout(() => { state = { ...state, q: normQ(e.target.value) }; history.replaceState(null, "", href(slug, view, state, ctx)); syncNav(); }, 250);
  });
  function syncNav() {
    for (const a of document.querySelectorAll("nav.nav a[data-view]")) {
      const v = a.dataset.view;
      a.setAttribute("href", href(slug, v, v === "headline" || v === "methods" ? null : { ...state, prog: null, q: v === "programs" ? state.q : null, group: "none" }, ctx));
    }
  }
  document.addEventListener("click", async (e) => {
    const cp = e.target.closest("[data-copy-link]");
    if (cp) {
      const url = location.origin + href(slug, view, state, ctx, { explicit: true });
      await copyText(url, cp, "link");
      return;
    }
    const a = e.target.closest("a[data-prog], a[data-group]");
    if (a && view === "programs" && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      const next = { ...state };
      if ("prog" in a.dataset) { next.prog = a.dataset.prog || null; if (next.prog) next.q = null; }
      if ("group" in a.dataset) next.group = a.dataset.group;
      await go(next);
      window.scrollTo(0, 0);
    }
  });
  window.addEventListener("popstate", () => { state = parseQuery(location.search, ctx); render(); });
}

function fillPrintUrl() {
  for (const s of document.querySelectorAll("[data-print-url]")) s.textContent = location.href;
  for (const a of document.querySelectorAll("a[data-p]:not([data-abs])")) a.dataset.abs = a.href; // printed after the link
}

// Copy text with the Clipboard API, falling back to a selected textarea; confirm in the nearest live region for 2 s.
async function copyText(text, btn, kind) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
    const ta = document.createElement("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); try { ok = document.execCommand("copy"); } catch (__) { ok = false; } ta.remove();
  }
  const live = btn.parentElement.querySelector(".copied");
  if (live && ok) {
    live.textContent = live.dataset[kind === "link" ? "msgLink" : "msgCite"] || live.dataset.msgCite || "";
    clearTimeout(live._t); live._t = setTimeout(() => { live.textContent = ""; }, 2000);
  }
}

// ---------- progressive enhancements (delegated, so re-rendered views need no re-wiring) ----------
function enhance() {
  // copy citation: exactly the sentence the page renders
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cite]"); if (!b) return;
    const el = document.querySelector(b.dataset.cite); if (!el) return;
    copyText(el.textContent.replace(/\s+/g, " ").trim(), b, "cite");
  });

  // "Show all N" for long tables and lists
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-showall]"); if (!b) return;
    const t = b.closest(".tbl"); if (!t) return;
    t.classList.remove("lim");
    const first = t.querySelector("tr.more, li.more"); b.previousElementSibling?.classList.contains("showing") && b.previousElementSibling.remove(); b.remove();
    if (first) { const f = first.querySelector("a, button"); if (f) f.focus(); }
  });

  // sortable tables: buttons in header cells; numbers sort high to low first, text A to Z
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-sort]"); if (!b) return;
    const th = b.closest("th"), table = b.closest("table"), tbody = table.tBodies[0], i = +b.dataset.sort;
    const cur = th.getAttribute("aria-sort"), num = b.dataset.type === "num";
    const dir = cur === "none" || !cur ? (num ? "descending" : "ascending") : cur === "descending" ? "ascending" : "descending";
    for (const h of table.querySelectorAll("thead th[aria-sort]")) h.setAttribute("aria-sort", "none");
    th.setAttribute("aria-sort", dir);
    const key = (tr) => { const v = tr.children[i]?.dataset.sv ?? ""; return num ? (v === "" ? -Infinity : +v) : v; };
    const rows = [...tbody.rows].sort((x, y) => { const a = key(x), c = key(y); const r = num ? a - c : String(a).localeCompare(String(c)); return dir === "ascending" ? r : -r; });
    rows.forEach((tr, k) => { tbody.appendChild(tr); tr.classList.toggle("more", k >= 20 && !!b.closest(".tbl.lim")); });
  });

  // ----- caveat popover -----
  const pop = () => document.getElementById("cav-pop");
  let opener = null;
  function closePop(restore = true) {
    const p = pop(); if (!p || p.hidden) return;
    p.hidden = true; if (opener) { opener.setAttribute("aria-expanded", "false"); if (restore) opener.focus(); } opener = null;
  }
  function openPop(tag) {
    const p = pop(), src = document.querySelector(`#cav-texts [data-c="${tag.dataset.caveat}"]`); if (!p || !src) return;
    if (opener === tag) { closePop(); return; }
    closePop(false);
    const [txt, sec] = src.querySelectorAll("p");
    p.querySelector("#cav-pop-t").innerHTML = txt.innerHTML;
    const link = p.querySelector("#cav-pop-link"); link.textContent = sec.textContent; link.href = src.dataset.href;
    p.hidden = false;
    const r = tag.getBoundingClientRect(), w = Math.min(320, document.documentElement.clientWidth - 16);
    p.style.maxWidth = w + "px";
    let left = r.left + window.scrollX; left = Math.max(8, Math.min(left, window.scrollX + document.documentElement.clientWidth - p.offsetWidth - 8));
    p.style.left = left + "px"; p.style.top = (r.bottom + window.scrollY + 6) + "px";
    opener = tag; tag.setAttribute("aria-expanded", "true"); tag.setAttribute("aria-controls", "cav-pop");
    p.focus();
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("a.tag[data-caveat]");
    if (t && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); openPop(t); return; }
    if (!e.target.closest("#cav-pop")) closePop(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePop();
    const t = e.target.closest && e.target.closest("a.tag[data-caveat]");
    if (t && e.key === " ") { e.preventDefault(); openPop(t); }
  });
  // tags act as buttons once the popover exists (Enter or Space opens; the href stays as the no-JS fallback)
  const markTags = () => document.querySelectorAll("a.tag[data-caveat]:not([role])").forEach((t) => { t.setAttribute("role", "button"); t.setAttribute("aria-expanded", "false"); t.setAttribute("aria-haspopup", "dialog"); });
  markTags(); new MutationObserver(markTags).observe(document.body, { childList: true, subtree: true });

  // ----- peer sheet (<dialog>: focus is trapped by the browser and returned to the opener on close) -----
  let sheetOpener = null;
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-peer-sheet]"), dlg = document.getElementById("peer-sheet");
    if (a && dlg && typeof dlg.showModal === "function" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault(); sheetOpener = a; dlg.showModal(); dlg.querySelector("[data-close]")?.focus(); return;
    }
    if (dlg && dlg.open && (e.target.closest("[data-close]") || e.target === dlg)) dlg.close();
  });
  document.addEventListener("close", (e) => { if (e.target.id === "peer-sheet" && sheetOpener) { sheetOpener.focus(); sheetOpener = null; } }, true);

  // ----- chart tooltip: crosshair + box with FY, district, peer median, rank (mouse, touch tap, keyboard) -----
  function show(rect) {
    const svg = rect.ownerSVGElement, plot = svg.closest(".plot"), tip = plot?.querySelector(".tip"); if (!tip) return;
    const x = +rect.dataset.x, vb = svg.viewBox.baseVal, k = svg.getBoundingClientRect().width / vb.width;
    const xh = svg.querySelector(".xhair"), ha = svg.querySelector(".hla"), hb = svg.querySelector(".hlb");
    xh.setAttribute("x1", x); xh.setAttribute("x2", x); xh.setAttribute("visibility", "visible");
    for (const [c, key] of [[ha, "ya"], [hb, "yb"]]) { if (rect.dataset[key]) { c.setAttribute("cx", x); c.setAttribute("cy", rect.dataset[key]); c.setAttribute("visibility", "visible"); } else c.setAttribute("visibility", "hidden"); }
    const rows = JSON.parse(rect.dataset.t || "[]");
    tip.innerHTML = `<b></b>` + rows.map(() => `<span><em></em><i></i></span>`).join("");
    tip.querySelector("b").textContent = rect.dataset.fy;
    tip.querySelectorAll("span").forEach((s, j) => { s.querySelector("em").textContent = rows[j][0]; s.querySelector("i").textContent = rows[j][1]; });
    tip.hidden = false; svg.classList.add("tipon");
    // place beside the crosshair, on the side with room, above the lines' highest point at that year
    const px = x * k, pw = plot.clientWidth, tw = tip.offsetWidth;
    const left = px + 14 + tw <= pw ? px + 14 : Math.max(0, px - 14 - tw);
    // vertical: keep clear of both points at this year (above them, else below them)
    const ys = ["ya", "yb"].filter((kk) => rect.dataset[kk]).map((kk) => +rect.dataset[kk] * k), th = tip.offsetHeight;
    const lo = Math.min(...ys, Infinity), hi = Math.max(...ys, -Infinity), top0 = +rect.getAttribute("y") * k, bot = top0 + +rect.getAttribute("height") * k;
    let top = top0;
    if (ys.length && top + th > lo - 10) top = hi + 12 + th <= bot ? hi + 12 : Math.max(0, lo - 12 - th);
    tip.style.left = left + "px"; tip.style.top = top + "px";
    svg.querySelectorAll(".hits rect").forEach((r) => r.setAttribute("tabindex", r === rect ? "0" : "-1"));
  }
  function hide(svg) {
    const plot = svg.closest(".plot"); plot?.querySelector(".tip")?.setAttribute("hidden", ""); svg.classList.remove("tipon");
    for (const s of [".xhair", ".hla", ".hlb"]) svg.querySelector(s)?.setAttribute("visibility", "hidden");
  }
  function nearest(svg, clientX) {
    const rects = [...svg.querySelectorAll(".hits rect")]; if (!rects.length) return null;
    const vb = svg.viewBox.baseVal, box = svg.getBoundingClientRect(), x = (clientX - box.left) / box.width * vb.width;
    return rects.reduce((a, r) => (Math.abs(+r.dataset.x - x) < Math.abs(+a.dataset.x - x) ? r : a));
  }
  document.addEventListener("pointermove", (e) => {
    const svg = e.target.closest && e.target.closest("svg.trend03"); if (!svg || !svg.querySelector(".hits")) return;
    const r = nearest(svg, e.clientX); if (r) show(r);
  });
  document.addEventListener("pointerdown", (e) => {
    const svg = e.target.closest && e.target.closest("svg.trend03");
    for (const s of document.querySelectorAll("svg.trend03")) if (s !== svg) hide(s);
    if (svg && svg.querySelector(".hits")) { const r = nearest(svg, e.clientX); if (r) show(r); }
  });
  document.addEventListener("pointerout", (e) => {
    const svg = e.target.closest && e.target.closest("svg.trend03"); if (!svg || e.pointerType === "touch") return;
    if (!svg.contains(e.relatedTarget) && !svg.contains(document.activeElement)) hide(svg);
  });
  document.addEventListener("focusin", (e) => { if (e.target.matches && e.target.matches(".hits rect")) show(e.target); });
  document.addEventListener("focusout", (e) => { if (e.target.matches && e.target.matches(".hits rect") && !e.target.ownerSVGElement.contains(e.relatedTarget)) hide(e.target.ownerSVGElement); });
  document.addEventListener("keydown", (e) => {
    const r = e.target.matches && e.target.matches(".hits rect") ? e.target : null; if (!r) return;
    const all = [...r.parentNode.children], i = all.indexOf(r);
    const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Escape") { hide(r.ownerSVGElement); return; }
    if (j == null) return;
    e.preventDefault(); const n = all[Math.max(0, Math.min(all.length - 1, j))]; n.focus();
  });

  // Methods: mark the section being read in the table of contents
  const toc = document.querySelector(".toc");
  if (toc && "IntersectionObserver" in window) {
    const links = [...toc.querySelectorAll("a")];
    const targets = links.map((a) => document.getElementById(decodeURIComponent(a.getAttribute("href").slice(1)))).filter(Boolean);
    const io = new IntersectionObserver((ents) => {
      for (const en of ents) if (en.isIntersecting) { links.forEach((a) => a.removeAttribute("aria-current")); const a = links.find((l) => l.getAttribute("href") === "#" + en.target.id); if (a) a.setAttribute("aria-current", "location"); }
    }, { rootMargin: "0px 0px -75% 0px" });
    targets.forEach((t) => io.observe(t));
  }
}
