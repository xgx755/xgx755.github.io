// URL state for /{slug}/{view}?lines=&fy=&m=&prog=&group=&peers=  (data contract §10).
// Pure functions, shared by the build (Node) and the browser.
// Rules: unknown parameters are ignored; an invalid value falls back to the default;
// serialize() omits defaults and writes parameters in a fixed order, so equal states give equal URLs.

export const VIEWS = ["headline", "changed", "trends", "split", "local", "programs", "methods"];
export const R1_VIEWS = ["headline", "changed", "trends", "split", "programs", "methods"];
export const LINES = ["cd120", "cd119"];
export const MEASURES = ["fed_total", "grants_competitive", "grants_formula", "contracts", "other_assistance", "loans"];
export const GROUPS = ["none", "class", "subcommittee"];
export const PEERS = ["default"]; // R2 adds "custom" with k and f
export const FEATURES = ["rurality", "population", "income", "age", "military"];
const SLUG_RE = /^[a-z]{2}-[0-9]{2}$/;
const ALN_RE = /^([0-9]{2}\.[0-9A-Z]{3}|CONTRACTS)$/;
const ORDER = ["lines", "fy", "m", "prog", "q", "group", "peers", "k", "f"];
const Q_MAX = 80; // Programs search text (contract 1.2.0 §10); the only free-text parameter

// ctx: { fyDisplay: [a,b], fyAvailable: [a,b] }
export function defaults(ctx) {
  return { lines: "cd120", fy: [ctx.fyDisplay[0], ctx.fyDisplay[1]], m: "fed_total", prog: null, q: null,
           group: "none", peers: "default", k: null, f: null };
}

// Base path for hosts that serve the site under a sub-folder (GitHub Pages project sites: "/repo-name").
let BASE = "";
export function setBase(b) { BASE = String(b || "").replace(/\/+$/, ""); }
export function getBase() { return BASE; }
export function withBase(p) { return BASE + p; }

export function parsePath(pathname) {
  if (BASE && pathname.startsWith(BASE + "/")) pathname = pathname.slice(BASE.length);
  const parts = pathname.replace(/\/index\.html$/, "").split("/").filter(Boolean);
  const slug = (parts[0] || "").toLowerCase();
  const view = (parts[1] || "headline").toLowerCase();
  return { slug: SLUG_RE.test(slug) ? slug : null, rawSlug: parts[0] || "", view: VIEWS.includes(view) ? view : null,
           rawView: parts[1] || "" };
}

export function parseQuery(search, ctx) {
  const s = defaults(ctx);
  const q = new URLSearchParams(search || "");
  const lines = q.get("lines"); if (LINES.includes(lines)) s.lines = lines;
  const m = q.get("m"); if (MEASURES.includes(m)) s.m = m;
  const fy = q.get("fy");
  if (fy && /^\d{4}-\d{4}$/.test(fy)) {
    const [a, b] = fy.split("-").map(Number);
    const [lo, hi] = ctx.fyAvailable || ctx.fyDisplay;
    if (a <= b && a >= lo && b <= hi) s.fy = [a, b];
  }
  const prog = q.get("prog"); if (prog && ALN_RE.test(prog)) s.prog = prog;
  const qq = normQ(q.get("q")); if (qq) s.q = qq;
  const group = q.get("group"); if (GROUPS.includes(group)) s.group = group;
  const peers = q.get("peers"); if (PEERS.includes(peers)) s.peers = peers;
  const k = q.get("k"); if (k && /^\d{1,3}$/.test(k) && +k >= 1 && +k <= 434) s.k = +k;
  const f = q.get("f");
  if (f) {
    const fs = [...new Set(f.split(","))].filter((x) => FEATURES.includes(x));
    if (fs.length) s.f = FEATURES.filter((x) => fs.includes(x)); // canonical order
  }
  return s;
}

export function normQ(v) {
  if (v == null) return null;
  const t = String(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, Q_MAX).trim();
  return t || null;
}

function encode(key, v) {
  if (key === "q") return encodeURIComponent(v).replace(/%20/g, "+");
  if (key === "fy") return `${v[0]}-${v[1]}`;
  if (key === "f") return v.join(",");
  return String(v);
}

export function serializeQuery(state, ctx, { explicit = false } = {}) {
  const d = defaults(ctx);
  const out = [];
  for (const key of ORDER) {
    const v = state[key];
    if (v === null || v === undefined) continue;
    const same = JSON.stringify(v) === JSON.stringify(d[key]);
    // explicit=true pins lines and fy so a shared link keeps its numbers if the default range moves.
    if (same && !(explicit && (key === "lines" || key === "fy"))) continue;
    out.push(`${key}=${encode(key, v)}`); // values are contract IDs: no escaping needed beyond ","
  }
  return out.length ? "?" + out.join("&") : "";
}

export function href(slug, view, state, ctx, opts) {
  const path = BASE + (view === "headline" ? `/${slug}/` : `/${slug}/${view}/`);
  return path + (state ? serializeQuery(state, ctx, opts) : "");
}

export function sameState(a, b) {
  return ORDER.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
}

// Lenient slug guess for the district list page: "NC1", "nc-1", "nc_01" -> "nc-01".
export function normalizeSlug(raw) {
  const m = String(raw || "").toLowerCase().match(/^([a-z]{2})[-_ ]?0?(\d{1,2})$/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}` : null;
}
