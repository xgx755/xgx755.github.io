// View renderers: pure functions (model -> { html, tables }). Used at build time to pre-render every
// page in its default state, and in the browser to re-render a view whose URL state differs.
// No money arithmetic: values are read and formatted, never recomputed (contract §1). Counting comparisons
// (e.g. "years above the peer median") and chart geometry are allowed; every money figure comes from the data.
// No visible words are written here: they all come from the copy dictionary (copy-01).
import { esc, isNum, usdPR, usdTotal, ordinal, count, fy, fyRange, dateLong, listing, rankChangePhrase, pct, sentenceCase } from "./format.mjs";
import { href, MEASURES, withBase } from "./state.mjs";
import { verbatim, html } from "./copy.mjs";
import { placeLabels } from "./topo.mjs";
import { toCsv } from "./csv.mjs";
import { rankedBars, barCap, dotStrip, trendChart, oldNew, mixChart, smallMultiple, barSvg } from "./charts.mjs";

const TILE_MEASURE = { fed_per_resident: "fed_total", peer_rank: "fed_total", rank_change_10y: "fed_total", competitive_per_resident: "grants_competitive" };
const CLASS_MEASURE = { competitive: "grants_competitive", formula: "grants_formula", contracts: "contracts", other_assistance: "other_assistance", loans: "loans" };
const CLASS_LABEL = { other_assistance: "other" }; // contract class id -> labels.json classes key
const SPLIT_MEASURES = ["grants_competitive", "grants_formula", "contracts"];
const DEFAULT_SOURCES = ["usaspending", "acs5"];
const VIEW_ORDER = ["headline", "changed", "trends", "split", "programs", "methods"];

// ---------- copy helpers ----------
const L = (M, p, f) => M.copy.t("L." + p, f);          // escaped HTML
const LT = (M, p, f) => M.copy.text("L." + p, f);      // plain text (CSV, attributes via esc)
const U = (M, k, f) => M.copy.t("ui." + k, f);
const UT = (M, k, f) => M.copy.text("ui." + k, f);
const baseYear = (M) => fy(M.d.dollars.base_fy);
const nullv = (M) => M.copy.text("fmt.null_value");
const sourcesShort = (M, ids) => ids.map((i) => M.copy.raw(`L.sources.${i}.short`) ?? i).join(" and ");
const sourcesLong = (M, ids) => ids.map((i) => M.copy.raw(`L.sources.${i}.long`) ?? i).join(M.copy.raw("L.source_line.separator_between_sources") ?? "; ");
const measureShort = (M, m) => LT(M, `measures.${m}.short`);
const measureSentence = (M, m) => LT(M, `measures.${m}.sentence`);
const classShort = (M, c) => LT(M, `classes.${CLASS_LABEL[c] || c}.short`);
const linesShort = (M, l) => LT(M, `lines.${l}.short`);
const dshort = (M) => M.slug.toUpperCase();
const peerK = (M) => M.d.peers.k;

export function methodsHref(slug, anchor) { return withBase(`/${slug}/methods/#`) + `${anchor || "methods/amounts"}`; }
function measureMethods(M, m) { return (M.d.links.methods || {})[m] || M.copy.raw(`L.measures.${m}.methods`) || "methods/amounts"; }
function awardsHref(d, aln) { if (aln === "CONTRACTS") return withBase(`/${d.district.slug}/sources/contracts/`); return withBase("/data/") + d.links.awards_pattern.replace("{slug}", d.district.slug).replace("{aln}", aln); }
export const sourceHref = (M, m) => withBase(`/${M.slug}/sources/${m}/`);

function rowsFor(d, lines, m, fyr) { return ((d.series[lines] || {})[m] || []).filter((r) => r.fy >= fyr[0] && r.fy <= fyr[1]); }
function rowAt(d, lines, m, y) { return ((d.series[lines] || {})[m] || []).find((r) => r.fy === y) || null; }
function unplacedFor(d, y) { return (d.unplaced || []).find((u) => u.fy === y && u.scope === d.district.state) || null; }
const unionCaveats = (rs) => [...new Set(rs.flatMap((r) => (r && r.caveats) || []))];
const measuresIn = (d, lines) => MEASURES.filter((m) => (d.series[lines] || {})[m]);
const allFys = (d) => [...new Set(Object.values(d.series.cd120).flatMap((r) => r.map((x) => x.fy)))].sort();
const yearsOf = (a, b) => { const o = []; for (let y = a; y <= b; y++) o.push(y); return o; };

// "tied for 9th" when the pipeline marks a tie (contract 1.1.0 rank_tied)
function rankText(M, r, tied) { const o = ordinal(r); return o && tied ? M.copy.text("fmt.rank_tied", { rank: o }) : o; }
const rankOf = (M, r, tied, of) => (isNum(r) ? LT(M, "home.rank_value", { rank: rankText(M, r, tied), of: count(of) }) : nullv(M));
function phrases(M) { const o = {}; for (const k of ["zero", "negative_one", "negative_many", "positive_one", "positive_many"]) o[k] = M.copy.raw(`fmt.rank_change.${k}`); return o; }

// ---------- findings (section titles that state what the chart shows; counting only) ----------
// Money is compared at the precision it is shown (whole dollars from $10, cents below), so float noise never drives wording.
const disp = (v) => (isNum(v) ? (Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 100) / 100) : null);
export const sameShown = (a, b) => isNum(a) && isNum(b) && disp(a) === disp(b);
function tally(a, b) {
  const pairs = a.map((v, i) => [disp(v), disp(b[i])]).filter(([x, y]) => x != null && y != null);
  return { total: pairs.length, up: pairs.filter(([x, y]) => x > y).length, dn: pairs.filter(([x, y]) => x < y).length, eq: pairs.filter(([x, y]) => x === y).length };
}
function medianFinding(M, a, b) {
  const { total, up, dn, eq } = tally(a, b), c = (n) => count(n);
  if (!total) return "";
  if (eq === total) return L(M, "findings.equal_all", { total: c(total) });
  if (up === total) return L(M, "findings.above_all", { total: c(total) });
  if (dn === total) return L(M, "findings.below_all", { total: c(total) });
  if (up === dn) return L(M, "findings.above_below", { up: c(up), dn: c(dn), total: c(total) });
  return up > dn ? L(M, "findings.above_some", { n: c(up), total: c(total) }) : L(M, "findings.below_some", { n: c(dn), total: c(total) });
}
function linesFinding(M, vNew, vOld) {
  const { total, up, dn, eq } = tally(vNew, vOld), c = (n) => count(n);
  if (!total) return "";
  if (eq === total) return L(M, "findings.same_all", { total: c(total) });
  if (up === total) return L(M, "findings.higher_all", { total: c(total) });
  if (dn === total) return L(M, "findings.lower_all", { total: c(total) });
  if (up === dn) return L(M, "findings.higher_lower", { up: c(up), dn: c(dn), total: c(total) });
  return up > dn ? L(M, "findings.higher_some", { n: c(up), total: c(total) }) : L(M, "findings.lower_some", { n: c(dn), total: c(total) });
}
const joinList = (M, items) => items.length <= 1 ? items.join("") : items.slice(0, -1).join(LT(M, "findings.list_sep")) + LT(M, "findings.and") + items[items.length - 1];
function mixBuckets(rows) {
  const ok = rows.filter((r) => isNum(r.d) && isNum(r.p));
  return { above: ok.filter((r) => disp(r.d) > disp(r.p)).map((r) => r.m), below: ok.filter((r) => disp(r.d) < disp(r.p)).map((r) => r.m), equal: ok.filter((r) => disp(r.d) === disp(r.p)).map((r) => r.m) };
}
function mixFinding(M, rows) {
  const { above, below, equal } = mixBuckets(rows);
  const nm = (m) => measureShort(M, m).toLowerCase(), parts = [];
  if (!above.length && !below.length && !equal.length) return "";
  if (!below.length && !equal.length) return L(M, "findings.mix_all_above");
  if (!above.length && !equal.length) return L(M, "findings.mix_all_below");
  if (above.length) parts.push(LT(M, "findings.mix_above_part", { types: joinList(M, above.map(nm)) }));
  if (below.length) parts.push(LT(M, "findings.mix_below_part", { types: joinList(M, below.map(nm)) }));
  if (equal.length) parts.push(LT(M, "findings.mix_equal_part", { types: joinList(M, equal.map(nm)) }));
  return esc(sentenceCase(parts.join(LT(M, "findings.part_sep"))));
}
// A district whose lines did not change: no county gained or lost, and every figure equal on both line sets at the precision shown.
function linesUnchanged(d) {
  const c = d.changes; if (c.counties_gained.length || c.counties_lost.length) return false;
  for (const m of Object.keys(d.series.cd120)) {
    const a = d.series.cd120[m] || [], b = d.series.cd119[m]; if (!b) continue;
    for (const r of a) { const o = b.find((x) => x.fy === r.fy); if (!o || !sameShown(r.per_resident, o.per_resident)) return false; /* ranks can differ: peers' figures differ by line set */ }
  }
  return true;
}

// ---------- caveat tags and source lines ----------
function tags(M, codes) {
  if (!codes || !codes.length) return "";
  const order = (M.copy.raw("caveat._order") || "").split(",");
  const sorted = [...codes].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return `<span class="tags">` + sorted.map((c) => {
    const anchor = M.copy.raw(`caveat.${c}.anchor`) || "methods/caveats";
    return `<a class="tag" href="${methodsHref(M.slug, anchor)}" data-caveat="${c}">${M.copy.t(`caveat.${c}`)}</a>`;
  }).join(`<span class="sep" aria-hidden="true"> · </span>`) + `</span>`;
}
const tagRow = (M, codes) => (codes && codes.length ? `<p class="tagrow">${tags(M, codes)}</p>` : "");
// Full source line for a figure in a view: source, FY range, dollar basis, data-as-of, links.
function srcLine(M, { ids = DEFAULT_SOURCES, fyr, awards, methods, constant = true }) {
  const f = { sources_long: sourcesLong(M, ids), fy_range: fyRange(fyr),
    basis: constant ? LT(M, "source_line.basis_constant", { base_fy: baseYear(M) }) : LT(M, "source_line.basis_nominal"),
    data_as_of: dateLong(M.meta.data_as_of) };
  const links = [];
  if (awards) links.push(`<a href="${esc(awards)}" data-link="awards">${M.copy.t("ui.awards")}</a>`);
  if (methods) links.push(`<a href="${esc(methods)}" data-link="methods">${M.copy.t("ui.methods")}</a>`);
  return `<p class="src" data-fy="${esc(f.fy_range)}">${L(M, "source_line.format", f)}${links.length ? " " + links.join(" · ") : ""}</p>`;
}

// Links whose address is printed: the absolute URL when the public origin is known; the browser fills it in otherwise.
const pAttr = (M, h) => ` data-p${M.origin && /^\//.test(h) ? ` data-abs="${esc(M.origin + h)}"` : ""}`;

// ---------- layout pieces ----------
const sec = ({ title, sub = "", body, cls = "", id = "" }) => `<section class="sec${cls ? " " + cls : ""}"${id ? ` id="${id}"` : ""}><h2 class="sec-t">${title}</h2>${sub ? `<p class="sec-s">${sub}</p>` : ""}${body}</section>`;
const districtKicker = (M) => U(M, "district_kicker", { district_label: dshort(M), slug: dshort(M) });
function acts(M, target) {
  return `<p class="acts js-only"><button type="button" class="lnk strong" data-cite="${target}">${U(M, "copy_citation")}</button><span class="sep" aria-hidden="true"> · </span>`
    + `<button type="button" class="lnk" data-copy-link>${M.copy.t("ui.copy_link")}</button><span class="copied" role="status" aria-live="polite" data-msg-cite="${esc(UT(M, "cite_copied"))}" data-msg-link="${esc(M.copy.text("ui.copied"))}"></span></p>`;
}
function pageHead(M, { title, lede = "", kicker = null, crumbs = "", extra = "", ledeId = "statement" }) {
  return `<header class="phead">${crumbs}<p class="kicker">${kicker ?? districtKicker(M)}</p><h1 class="vtitle">${title}</h1>${extra}`
    + (lede ? `<div class="fig"><p class="lede stmt" id="${ledeId}">${lede}</p></div>` + acts(M, "#" + ledeId) : "") + `</header>`;
}
const legendLines = (a, b) => `<ul class="lg"><li class="lg-a">${a}</li><li class="lg-b">${b}</li></ul>`;
const legendDots = (a, b, cls = "") => `<ul class="lg${cls}"><li class="lg-old">${a}</li><li class="lg-new">${b}</li></ul>`;
const legendMix = (a, b) => `<ul class="lg"><li class="lg-new">${a}</li><li class="lg-old">${b}</li></ul>`;
// Two renderings of one chart: wide (>= 600px, print) and narrow (phones), re-laid-out rather than scaled.
// Print gets its own rendering where the wide one would shrink type below 8pt.
const twoUp = (wide, narrow, print = "") => `<div class="plot v-wide">${wide}<div class="tip" hidden></div></div><div class="plot v-narrow">${narrow}<div class="tip" hidden></div></div>`
  + (print ? `<div class="plot v-print">${print}</div>` : "");

// ---------- tables (HTML + CSV from one model) ----------
function table(M, id, caption, columns, rows, ids = DEFAULT_SOURCES) {
  return { id, caption, columns, rows, meta: { sourceLabel: LT(M, "csv.metadata_columns.source"), asOfLabel: LT(M, "csv.metadata_columns.data_as_of"),
    source: sourcesLong(M, ids), asOf: M.meta.data_as_of } };
}
// column helper: key, kind, label (CSV header with unit); extra: short (HTML header), hide (CSV only), em, html, verbatim
const col = (key, kind, label, csv, extra = {}) => ({ key, kind, label, csv: csv ?? label, ...extra });
function cellHtml(M, c, r) {
  const v = r[c.key];
  if (c.html) return c.html(r);
  if (c.kind === "list") return tags(M, v);
  if (v === null || v === undefined || v === "") return esc(nullv(M));
  if (c.kind === "usd") return esc(usdTotal(v));
  if (c.kind === "usd_pr") return esc(usdPR(v));
  if (c.kind === "rank") return esc(rankText(M, v, r.rank_tied));
  if (c.kind === "int") return esc(count(v));
  if (c.kind === "share") return esc(pct(v));
  if (c.kind === "fy") return esc(fy(v));
  if (c.verbatim) return verbatim(c.verbatim, v).html;
  return esc(v);
}
const csvHrefOf = (M, T) => (M.static ? `${href(M.slug, M.view, null, M.ctx)}${T.id}.csv` : "#");
const csvLink = (M, T, cls = "btn") => `<a class="${cls} csv" href="${csvHrefOf(M, T)}" download="${M.slug}-${T.id}.csv" data-csv="${T.id}">${M.copy.t("ui.download_csv")}</a>`;
export function tableHtml(M, T, { captionHtml = null, captionText = null, awards = null, sortable = false, limit = 0, foot = true, cls = "" } = {}) {
  const cols = T.columns.filter((c) => !c.hide);
  // caveat tags that apply to every row are shown once above the table; rows keep only the tags that vary
  let common = [];
  for (const c of cols.filter((c) => c.kind === "list")) {
    if (T.rows.length < 2) continue;
    const sets = T.rows.map((r) => new Set(r[c.key] || []));
    const all = [...sets[0]].filter((x) => sets.every((st) => st.has(x)));
    if (all.length) { common = [...new Set([...common, ...all])]; c._drop = new Set(all); }
  }
  const rowsShown = common.length ? T.rows.map((r) => { const o = { ...r }; for (const c of cols) if (c._drop) o[c.key] = (r[c.key] || []).filter((x) => !c._drop.has(x)); return o; }) : T.rows;
  const num = (c) => ["usd", "usd_pr", "int", "rank", "share"].includes(c.kind);
  const th = cols.map((c, i) => {
    const lab = c.short ?? esc(c.label);
    const k = ` class="c-${c.key}${num(c) ? " n" : ""}"`;
    if (!sortable || c.nosort) return `<th scope="col"${k}>${lab}</th>`;
    return `<th scope="col"${k} aria-sort="${c.sorted ? "descending" : "none"}"><button type="button" class="sortb" data-sort="${i}" data-type="${num(c) ? "num" : "text"}">${lab}<span class="arr" aria-hidden="true"></span></button></th>`;
  }).join("");
  const body = rowsShown.map((r, ri) => `<tr${r._attrs || ""}${limit && ri >= limit ? ' class="more"' : ""}>` + cols.map((c, i) => {
    const sv = sortable ? ` data-sv="${esc(num(c) ? (isNum(r[c.key]) ? r[c.key] : "") : String(r[c.sortKey || c.key] ?? "").toLowerCase())}"` : "";
    return i === 0 ? `<th scope="row" class="c-${c.key}"${sv}>${cellHtml(M, c, r)}</th>` : `<td class="c-${c.key} k-${c.kind}${c.em ? " em" : ""}"${sv}>${cellHtml(M, c, r)}</td>`;
  }).join("") + `</tr>`).join("");
  const cap = captionHtml ? `<caption class="stmt" id="table-statement">${captionHtml}</caption>` : captionText ? `<caption class="tcap">${captionText}</caption>` : T.caption ? `<caption class="vh">${esc(T.caption)}</caption>` : "";
  const more = limit && T.rows.length > limit
    ? `<span class="showing js-only">${U(M, "showing", { shown: count(limit), n: count(T.rows.length) })}</span><button type="button" class="btn js-only" data-showall>${U(M, "show_all", { n: count(T.rows.length) })}</button>` : "";
  const commonRow = common.length ? `<p class="tagrow tbl-tags">${U(M, "tags_all_rows")} ${tags(M, common)}</p>` : "";
  return `<div class="tbl${limit && T.rows.length > limit ? " lim" : ""}${cls ? " " + cls : ""}" data-table="${T.id}">${commonRow}<div class="tbl-scroll" tabindex="0"><table>${cap}<thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`
    + (foot ? `<p class="tbl-foot">${more}${csvLink(M, T)}${awards ? `<a href="${esc(awards)}" data-link="awards-foot"${pAttr(M, awards)}>${M.copy.t("ui.awards")}</a>` : ""}</p>` : "") + `</div>`;
}
export function csvFor(T) { return toCsv(T); }

// ---------- controls ----------
function measureTabs(M, measures, cur, hrefFor) {
  return `<div class="segf" role="group" aria-label="${esc(UT(M, "measure_tabs"))}"><span class="lbl" aria-hidden="true">${U(M, "measure_tabs")}</span><div class="segs">`
    + measures.map((m) => `<a class="sg" href="${esc(hrefFor(m))}" data-m="${m}"${m === cur ? ' aria-current="true"' : ""}>${esc(measureShort(M, m))}</a>`).join("") + `</div></div>`;
}
function controls(M, { lines = true, fyMode = "range", tabs = "", after = "" }) {
  const s = M.state, fys = allFys(M.d);
  const opt = (v, sel, label) => `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(label)}</option>`;
  let h = `<div class="ctlbar">${tabs}<form class="ctl" method="get" data-ctl>`;
  if (lines) h += `<fieldset class="segf"><legend class="lbl">${L(M, "lines.toggle_label")}</legend><div class="segs">`
    + ["cd120", "cd119"].map((l) => `<label class="sg"><input type="radio" name="lines" value="${l}"${s.lines === l ? " checked" : ""}><span>${L(M, `lines.${l}.legend`)}</span></label>`).join("") + `</div></fieldset>`;
  const sel = (name, label, cur) => `<label class="selw"><span class="lbl">${label}</span><select name="${name}">${fys.map((f) => opt(f, cur === f, fy(f))).join("")}</select></label>`;
  if (fyMode === "range") h += sel("fy0", U(M, "fy_from"), s.fy[0]) + sel("fy1", U(M, "fy_to"), s.fy[1]);
  else h += sel("fy1", U(M, "fy_one"), s.fy[1]);
  for (const k of ["prog", "group", "m"]) if (s[k] && s[k] !== "none" && !(k === "m" && s[k] === "fed_total")) h += `<input type="hidden" name="${k}" value="${esc(s[k])}">`;
  h += `<button type="submit" class="btn nojs-only">${M.copy.t("ui.apply")}</button></form>${after}</div>`;
  return h;
}

// ---------- figures and the map ----------
const sourcesTile = (M, ids) => ids.map((i) => M.copy.raw(`L.sources.${i}.tile`) ?? M.copy.raw(`L.sources.${i}.short`) ?? i).join(" · ");
function tileSrc(M, tile) {
  const m = TILE_MEASURE[tile.id];
  const methods = methodsHref(M.slug, tile.id === "peer_rank" || tile.id === "rank_change_10y" ? (M.copy.raw(`L.tiles.${tile.id}.methods`) || "methods/peers") : measureMethods(M, m));
  return `<p class="src" data-fy="${esc(fyRange(tile.fy_range))}"><a href="${esc(sourceHref(M, m))}" data-link="awards">${esc(sourcesTile(M, tile.source_ids))}<span class="vh"> (${esc(sourcesLong(M, tile.source_ids))})</span></a> · <a href="${methods}" data-link="methods">${M.copy.t("nav.methods")}</a></p>`;
}
function mapHtml(M, { labels = null, legend = false, link = false }) {
  const g = M.map, d = M.d;
  if (!g) return M.mapHtml || `<figure class="mapfig map-missing" id="map"><p>${U(M, "map_missing")}</p></figure>`;
  const capId = `map-cap-${M.view}`;
  const same = linesUnchanged(d);
  const cap = M.copy.sentence(same ? "headline.map.unchanged.v1" : "headline.map.v1", { district_label: dshort(M), lines_label_new: LT(M, "lines.cd120.sentence"), lines_label_old: LT(M, "lines.cd119.sentence") });
  let lab = "";
  if (labels && g.labels.length) {
    const ch = d.changes, gained = new Set(ch.counties_gained.map((c) => c.fips)), lost = new Set(ch.counties_lost.map((c) => c.fips));
    const pick = (set) => g.labels.filter((l) => set.has(l.fips)).sort((a, b) => b.name.length - a.name.length);
    const placed = placeLabels([...pick(gained).map((l) => ({ ...l, w: 700 })), ...pick(lost).map((l) => ({ ...l, w: 400 }))], { w: g.width, h: g.height });
    lab = placed.map((l) => `<text class="m-lab${l.w === 700 ? " m-lab-in" : ""}" x="${l.x}" y="${l.y}" text-anchor="middle" data-verbatim="name">${esc(l.name)}</text>`).join("");
  }
  const lg = legend ? `<ul class="lg lg-map"><li class="lg-new">${L(M, "lines.cd120.legend")}</li><li class="lg-oldline">${L(M, "lines.cd119.legend")}</li></ul>` : "";
  return `<figure class="mapfig" id="map">`
    + `<svg class="map" viewBox="0 0 ${g.width} ${g.height}" preserveAspectRatio="xMinYMin meet" role="img" aria-labelledby="${capId}">`
    + (g.dState ? `<path class="m-land" d="${g.dState}"/>` : "")
    + `<defs><path id="${capId}-cd120" d="${g.d120}"/></defs><use class="m-new" href="#${capId}-cd120"/>` + (g.dCounties ? `<path class="m-cty" d="${g.dCounties}"/>` : "")
    + (g.dState ? `<path class="m-state" d="${g.dState}"/>` : "")
    + `<path class="m-old" d="${g.d119}"/><use class="m-new-line" href="#${capId}-cd120"/>${lab}`
    + (g.placeholder ? `<text class="m-ph" x="${g.width / 2}" y="${g.height - 8}" text-anchor="middle">${M.copy.t("map.placeholder")}</text>` : "")
    + `</svg>${lg}<figcaption class="mapsrc" id="${capId}">${cap}${link && !same ? ` <a href="${href(M.slug, "changed", null, M.ctx)}">${M.copy.t("nav.changed")}</a>` : ""}</figcaption></figure>`;
}
// "Plus $X per North Carolina resident a year awarded to state agencies, not recorded by district (…)."
function statewideStrip(M, id, cls = "strip") {
  const sw = M.d.statewide; if (!sw) return "";
  return `<p class="${cls}"${id ? ` id="${id}"` : ""}>${M.copy.sentence(sw.template_id, { statewide_value: html(`<b>${esc(usdPR(sw.per_resident_year_avg))}</b>`),
    state_name: LT(M, `states.${M.d.district.state}`), source_short: sourcesShort(M, ["usaspending"]), fy_range: fyRange(sw.fy_range) })} <a href="${methodsHref(M.slug, "methods/exclusions")}">${U(M, "why")}</a></p>`;
}
// Tooltip rows for chart 03: district, peer median, rank (strings from copy and format only).
function trendTips(M, rs, { rank = true } = {}) {
  return rs.map((r) => {
    const t = [[dshort(M), usdPR(r.per_resident) ?? nullv(M)], [LT(M, "axes.peer_median_short"), usdPR(r.peer_median) ?? nullv(M)]];
    if (rank) t.push([UT(M, "rank_row"), rankOf(M, r.rank, r.rank_tied, isNum(r.peer_n) ? r.peer_n + 1 : null)]);
    return t;
  });
}
function trendFigure(M, rs, { id, W, H, Wn = 358, Hn = 260, ranks = true, label, endA = true, peersShort = false, print = false }) {
  const fys = rs.map((r) => r.fy), a = rs.map((r) => r.per_resident ?? null), b = rs.map((r) => r.peer_median ?? null);
  const last = rs[rs.length - 1] || {};
  const common = { fys, a, b, label, tips: trendTips(M, rs), ranks: ranks ? rs.map((r) => r.rank ?? null) : null, rankLabel: UT(M, "rank_row") };
  const endB = LT(M, peersShort ? "overview.peers_end_label" : "overview.peer_median_label", { value: usdPR(last.peer_median) ?? nullv(M) });
  const wide = trendChart({ ...common, W, H, endA: endA ? `${dshort(M)} ${usdPR(last.per_resident) ?? nullv(M)}` : null, endB });
  const narrow = trendChart({ ...common, W: Wn, H: Hn, narrow: true, endA: endA ? (usdPR(last.per_resident) ?? "") : null, endB: usdPR(last.peer_median) ?? "" });
  const pr = print ? trendChart({ ...common, tips: null, W: 720, H: 300, endA: endA ? `${dshort(M)} ${usdPR(last.per_resident) ?? nullv(M)}` : null, endB }) : "";
  return `<figure class="chart" id="${id}">${legendLines(esc(dshort(M)), L(M, "axes.peer_median_short"))}${twoUp(wide, narrow, pr)}</figure>`;
}
function oldNewFigure(M, fyr, { id, W, H, Wn = 358, Hn = 240, print = false }) {
  const fys = yearsOf(fyr[0], fyr[1]);
  const vNew = fys.map((y) => rowAt(M.d, "cd120", "fed_total", y)?.per_resident ?? null), vOld = fys.map((y) => rowAt(M.d, "cd119", "fed_total", y)?.per_resident ?? null);
  const same = vNew.map((v, i) => sameShown(v, vOld[i])), allSame = same.length && same.every(Boolean);
  const li = fys.length - 1;
  const label = LT(M, "overview.oldnew_sub", { district: dshort(M) });
  const o = { fys, vNew, vOld, same, label, endNew: LT(M, "lines.cd120.end_label", { value: usdPR(vNew[li]) ?? nullv(M) }), endOld: LT(M, "lines.cd119.end_label", { value: usdPR(vOld[li]) ?? nullv(M) }),
    endBoth: LT(M, "lines.both_end_label", { value: usdPR(vNew[li]) ?? nullv(M) }) };
  const wide = oldNew({ ...o, W, H }), narrow = oldNew({ ...o, W: Wn, H: Hn, narrow: true }), pr = print ? oldNew({ ...o, W: 720, H: 240 }) : "";
  const legend = allSame ? `<ul class="lg"><li class="lg-new">${L(M, "lines.same_legend")}</li></ul>` : legendDots(L(M, "lines.cd119.legend"), L(M, "lines.cd120.legend"));
  return { html: `<figure class="chart" id="${id}">${legend}${twoUp(wide, narrow, pr)}</figure>`, finding: linesFinding(M, vNew, vOld) };
}

// ---------- overview (B1 V1) ----------
function headlineView(M) {
  const d = M.d, h = d.headline, f = h.fields, pv = h.peer_values || null;
  const byId = Object.fromEntries(h.tiles.map((x) => [x.id, x]));
  const fed = byId.fed_per_resident, pr = byId.peer_rank, rc = byId.rank_change_10y;
  const fyr = [f.fy_start, f.fy_end];
  const sentence = M.copy.sentence(h.template_id, {
    district_label: dshort(M), value: html(`<b>${esc(usdPR(f.value))}</b>`), base_fy: baseYear(M),
    rank: isNum(f.rank) ? html(`<b>${esc(rankText(M, f.rank, pr?.rank_tied))}</b>`) : null, of: count(f.of),
    source_short: f.source_short, fy_range: fyRange(f.fy_start, f.fy_end) });
  const tables = [];
  // sidebar
  const idBlock = `<div class="ov-id"><h1 class="dname">${esc(dshort(M))}</h1></div>`;
  const mapBlock = `<div class="ov-map">${mapHtml(M, { link: true })}</div>`;
  const strip = d.statewide && fed && fed.caveats.includes("UNPLACED");
  const avgFig = fed ? `<div class="tile ov-fig" id="tile-fed_per_resident" data-tile="fed_per_resident"><h2 class="fl">${L(M, "overview.fig_avg_label", { n_years: count(fyr[1] - fyr[0] + 1) })}</h2>`
    + `<p class="fv em">${esc(usdPR(fed.value) ?? nullv(M))}</p><p class="fs q">${L(M, "overview.fig_avg_sub", { fy_range: fyRange(fed.fy_range), base_fy: baseYear(M) })}</p>`
    + `${tags(M, fed.caveats)}${tileSrc(M, fed)}</div>` : "";
  const lat = fed?.latest, latRow = lat ? rowAt(d, "cd120", "fed_total", lat.fy) : null;
  const latFig = lat && isNum(lat.value) ? `<div class="ov-fig" id="fig-latest" data-fig="latest"><h2 class="fl">${L(M, "overview.fig_latest_label", { fy: fy(lat.fy) })}</h2><p class="fv latest">${esc(usdPR(lat.value))}</p>`
    + `<p class="fs">${L(M, "overview.fig_latest_sub", { rank: rankText(M, latRow?.rank, latRow?.rank_tied) ?? nullv(M), of: count(isNum(latRow?.peer_n) ? latRow.peer_n + 1 : null) ?? "" })}</p></div>` : "";
  let rcFig = "";
  if (rc) {
    const a = rc.rank_start ?? rowAt(d, "cd120", "fed_total", rc.fy_range[0])?.rank, b = rc.rank_end ?? rowAt(d, "cd120", "fed_total", rc.fy_range[1])?.rank;
    const v = isNum(a) && isNum(b) ? M.copy.t("fmt.rank_change.tile_value", { rank_start_short: ordinal(a), rank_end_short: ordinal(b) }) : esc(nullv(M));
    const p = rankChangePhrase(rc.value, phrases(M));
    rcFig = `<div class="tile ov-fig" id="tile-rank_change_10y" data-tile="rank_change_10y"><h2 class="fl">${L(M, "overview.fig_change_label")}</h2><p class="fv">${v}</p>`
      + `<p class="fs q">${L(M, "overview.fig_change_sub", { start_range: rc.start_range ? fyRange(rc.start_range) : null, end_range: rc.end_range ? fyRange(rc.end_range) : null })}${p ? ` · ${esc(p)}` : ""}</p>${tags(M, rc.caveats)}${tileSrc(M, rc)}</div>`;
  }
  const stripHtml = strip ? statewideStrip(M, "unplaced", "strip ov-state") : "";
  const cite = `<div class="ov-cite"><p class="kick2">${U(M, "citation")}</p><p class="cite" id="hl">${sentence}</p></div>`;
  // peers table (chart 01 data) -> Download CSV
  let T = null;
  if (pv) {
    const cp = (k) => LT(M, `csv.peers.${k}`, { base_fy: baseYear(M), fy_range: fyRange(pv.fy_range) });
    T = table(M, "overview-peers", "", [col("label", "text", cp("district")), col("value", "usd_pr", cp("value")), col("rank", "rank", cp("rank")), col("is_district", "int", cp("is_district"))],
      pv.members.map((m) => ({ label: m.label, value: m.value, rank: m.rank, rank_tied: m.rank_tied, is_district: m.is_district ? 1 : 0 })));
  } else {
    const cs = (k) => LT(M, `csv.series.${k}`, { base_fy: baseYear(M) });
    T = table(M, "overview-series", "", [col("fy", "fy", cs("fy")), col("per_resident", "usd_pr", cs("per_resident")), col("peer_median", "usd_pr", cs("peer_median")), col("rank", "rank", cs("rank"))],
      rowsFor(d, "cd120", "fed_total", fyr));
  }
  tables.push(T);
  const btns = `<div class="ov-btns"><button type="button" class="btn primary js-only" data-cite="#hl">${U(M, "copy_citation")}</button>${csvLink(M, T)}<span class="copied" role="status" aria-live="polite" data-msg-cite="${esc(UT(M, "cite_copied"))}"></span></div>`;
  // main column: rank headline over chart 01
  let rankBlock = "", bars = "";
  if (pr) {
    const rows = pv ? pv.members.map((m) => ({ label: m.label, value: m.value, rank: m.rank, me: m.is_district })) : null;
    const dm = pv?.district_minus_median;
    const vs = !pv || !isNum(dm) ? "" : dm > 0 ? L(M, "overview.vs_median_above", { amount: usdPR(dm) }) : dm < 0 ? L(M, "overview.vs_median_below", { amount: usdPR(Math.abs(dm)) }) : L(M, "overview.vs_median_equal");
    const dotsLabel = LT(M, "overview.dots_label", { district: dshort(M), of: count(pr.of) });
    const strip = rows ? dotStrip({ rows, median: pv.median, label: dotsLabel }) : rankStripSvg(pr.value, pr.of);
    rankBlock = `<div class="tile ov-rank" id="tile-peer_rank" data-tile="peer_rank"><p class="rk-k">${L(M, "overview.rank_kicker", { k: count(peerK(M)) })}</p>`
      + `<h2 class="rk-v"><span class="rk-n">${esc(rankText(M, pr.value, pr.rank_tied) ?? nullv(M))}</span> <span class="rk-of">${L(M, "overview.of", { of: count(pr.of) })}</span></h2>`
      + `<p class="rk-s">${vs ? vs + ` <span class="sep" aria-hidden="true">·</span> ` : ""}<a href="${methodsHref(M.slug, "methods/peers")}" data-peer-sheet>${U(M, "how_peers")}</a></p>`
      + `<div class="rk-dots">${strip}</div>${tags(M, pr.caveats)}${tileSrc(M, pr)}</div>`;
    if (rows) {
      const lab = LT(M, "overview.chart01_label", { district: dshort(M), k: count(peerK(M)), fy_range: fyRange(pv.fy_range) });
      const medLab = LT(M, "overview.peer_median_label", { value: usdPR(pv.median) });
      const wide = rankedBars({ rows, median: pv.median, medianLabel: medLab, label: lab, W: 788 });
      const narrow = rankedBars({ rows, median: pv.median, medianLabel: medLab, label: lab, W: 358, narrow: true });
      const print = rankedBars({ rows, median: pv.median, medianLabel: medLab, label: lab, W: 720, rowh: 15 });
      // which bars run past the capped scale: geometry decided in charts.mjs; named here from the same rule
      const over = pastScale(rows);
      const pastTxt = over.length ? " " + L(M, over.length === 1 ? "overview.past_scale_one" : "overview.past_scale_many", { districts: joinList(M, over) }) : "";
      bars = `<figure class="chart ov-bars" id="peer-chart">${twoUp(wide, narrow, print)}<figcaption class="cap">${L(M, "overview.chart01_caption", { fy_range: fyRange(pv.fy_range), base_fy: baseYear(M) })}${pastTxt}</figcaption></figure>`;
    }
  }
  // chart 03 + chart 05 side by side
  const rs = rowsFor(d, "cd120", "fed_total", fyr);
  const unchanged = linesUnchanged(d);
  const t03 = trendFigure(M, rs, { id: "ov-trend", W: unchanged ? 788 : 370, H: unchanged ? 300 : 260, Hn: 240, ranks: false, peersShort: true, label: LT(M, "overview.trend_sub", { district: dshort(M), k: count(peerK(M)) }) });
  const trendSec = sec({ title: medianFinding(M, rs.map((r) => r.per_resident), rs.map((r) => r.peer_median)), sub: L(M, "overview.trend_sub", { district: dshort(M), k: count(peerK(M)) }), body: t03, cls: unchanged ? "full" : "half" });
  let two;
  if (unchanged) two = `<div class="ov-two">${trendSec}</div>`;
  else {
    const on = oldNewFigure(M, fyr, { id: "ov-oldnew", W: 370, H: 260 });
    two = `<div class="ov-two">${trendSec}` + sec({ title: on.finding, sub: L(M, "overview.oldnew_sub", { district: dshort(M) }), body: on.html, cls: "half" }) + `</div>`;
  }
  // chart 08: largest sources
  const progs = [...d.programs].sort((a, b) => (b.constant_total ?? -Infinity) - (a.constant_total ?? -Infinity));
  const top = progs.slice(0, 5), max = top[0]?.constant_total || 1;
  const srcRows = `<ol class="srcbars">${top.map((p) => `<li><span class="sb-t">${verbatim("title", p.title).html}</span><span class="sb-v">${esc(usdTotal(p.constant_total) ?? nullv(M))}</span>${barSvg(isNum(p.constant_total) ? p.constant_total / max : 0)}</li>`).join("")}</ol>`
    + `<p class="more-link"><a href="${esc(href(M.slug, "programs", null, M.ctx))}">${U(M, "all_n_programs", { n: count(d.programs.length) })}</a></p>`;
  const srcSec = top.length ? sec({ title: L(M, "findings.largest_source", { title: verbatim("title", top[0].title) }), sub: L(M, "overview.sources_sub", { fy_range: fyRange(d.fy_display), base_fy: baseYear(M) }), body: srcRows, cls: "ov-src" }) : "";
  return { html: printMeta(M) + `<div class="ov"><div class="ov-side">${idBlock}${mapBlock}${avgFig}${latFig}${rcFig}${stripHtml}${cite}${btns}</div>`
    + `<div class="ov-main">${rankBlock}${bars}${two}${srcSec}</div></div>`, tables };
}
function pastScale(rows) { const cap = barCap(rows.map((r) => r.value)); return rows.filter((r) => isNum(r.value) && r.value > cap).map((r) => r.label); }
// Fallback position strip when peer values are not published: one mark per district, rank 1 at the left.
function rankStripSvg(rank, of) {
  if (!isNum(rank) || !isNum(of)) return "";
  const W = 358, gap = 2, w = (W - gap * (of - 1)) / of;
  return `<svg class="rankstrip" viewBox="0 0 ${W} 14" preserveAspectRatio="none" aria-hidden="true">` + Array.from({ length: of }, (_, i) =>
    `<rect${i + 1 === Math.round(rank) ? ' class="me"' : ""} x="${(i * (w + gap)).toFixed(2)}" y="${i + 1 === Math.round(rank) ? 0 : 4}" width="${w.toFixed(2)}" height="${i + 1 === Math.round(rank) ? 14 : 6}"/>`).join("") + `</svg>`;
}
function printMeta(M) {
  const path = M.view === "headline" ? `/${M.slug}/` : M.view === "sources" ? `/${M.slug}/sources/${M.measure}/` : `/${M.slug}/${M.view}/`;
  return `<p class="print-meta">${U(M, "print_url", { url: html(`<span data-print-url>${esc((M.origin || "") + withBase(path))}</span>`) })} · ${U(M, "data_as_of", { data_as_of: dateLong(M.meta.data_as_of) })}</p>`;
}

// ---------- trends ----------
function trendsView(M) {
  const { d, state: s } = M;
  const rs = rowsFor(d, s.lines, s.m, s.fy);
  const first = rowAt(d, s.lines, s.m, s.fy[0]), last = rowAt(d, s.lines, s.m, s.fy[1]);
  const dl = dshort(M), srcShort = sourcesShort(M, ["usaspending"]);
  const sentence = M.copy.sentence("trends.measure.v1", { measure_label: measureSentence(M, s.m), district_label: dl,
    value_start: usdPR(first?.per_resident), value_end: usdPR(last?.per_resident), fy_start: fy(s.fy[0]), fy_end: fy(s.fy[1]),
    base_fy: baseYear(M), source_short: srcShort, fy_range: fyRange(s.fy) });
  const of = isNum(last?.peer_n) ? last.peer_n + 1 : null; // "of" = peer_n + 1 (a count, not money)
  const rankSentence = M.copy.sentence("trends.rank.v1", { measure_label: measureSentence(M, s.m), district_label: dl,
    rank_start: rankText(M, first?.rank, first?.rank_tied), rank_end: rankText(M, last?.rank, last?.rank_tied), of: count(of), fy_start: fy(s.fy[0]), fy_end: fy(s.fy[1]),
    rank_change_phrase: isNum(first?.rank) && isNum(last?.rank) ? rankChangePhrase(last.rank - first.rank, phrases(M)) : null,
    source_short: srcShort, fy_range: fyRange(s.fy) });
  const sub = L(M, "sections.trend_sub", { measure: measureShort(M, s.m), base_fy: baseYear(M), of: count(of) ?? "" });
  const chart = trendFigure(M, rs, { id: "trend-chart", W: 1144, H: 420, Hn: 300, print: true, label: LT(M, "sections.trend_sub", { measure: measureShort(M, s.m), base_fy: baseYear(M), of: count(of) ?? "" }) });
  const upl = rs.some((r) => (r.caveats || []).includes("UNPLACED"));
  const up = unplacedFor(d, s.fy[1]);
  const upLine = upl && d.statewide ? statewideStrip(M, null, "unplaced")
    : (upl && up ? `<p class="unplaced">${M.copy.sentence("headline.unplaced.v1", { state_name: LT(M, `states.${d.district.state}`), unplaced_total: usdTotal(up.constant), fy: fy(s.fy[1]) })}</p>` : "");
  const src = { fyr: s.fy, awards: sourceHref(M, s.m), methods: methodsHref(M.slug, measureMethods(M, s.m)) };
  const sec1 = sec({ title: medianFinding(M, rs.map((r) => r.per_resident), rs.map((r) => r.peer_median)), sub, cls: "fig",
    body: chart + `<p class="note">${U(M, "tip_hint")}</p>${upLine}<p class="stmt minor" id="rank-statement">${rankSentence}</p><p class="more-link"><a href="${methodsHref(M.slug, "methods/peers")}" data-peer-sheet>${U(M, "how_peers")}</a></p>${srcLine(M, src)}` });
  // chart 11: one small multiple per type, each on its own scale
  const types = SPLIT_MEASURES.filter((m) => d.series[s.lines]?.[m]);
  const sms = types.map((m) => {
    const r2 = rowsFor(d, s.lines, m, s.fy), a = r2.map((r) => r.per_resident ?? null), b = r2.map((r) => r.peer_median ?? null);
    const t = tally(a, b), lab = `${measureShort(M, m)}: ${LT(M, "sections.multiples_sub", { district: dshort(M) })}`;
    const sm = (W, H) => smallMultiple({ fys: r2.map((r) => r.fy), a, b, label: lab, W, H });
    return `<figure class="sm"><figcaption><span class="sm-t">${esc(measureShort(M, m))}</span><span class="sm-n">${L(M, "findings.type_line", { n: count(t.up), total: count(t.total) })}</span></figcaption>`
      + `<div class="v-screen">${sm(360, 170)}</div><div class="v-print">${sm(228, 130)}</div></figure>`;
  }).join("");
  const sec2 = types.length && rs.length > 1 ? sec({ cls: "keep", title: L(M, "findings.by_type_short"), sub: L(M, "sections.multiples_sub", { district: dshort(M) }),
    body: legendLines(esc(dshort(M)), L(M, "axes.peer_median_short")) + `<div class="sms">${sms}</div>` }) : "";
  // large single awards: the shown measure (for grants and contracts, also its three parts), lines and FY range
  const noteMeasures = s.m === "fed_total" ? ["fed_total", ...SPLIT_MEASURES] : [s.m];
  const notes = (d.notes || []).filter((n) => n.code === "LARGE_AWARD" && n.lines === s.lines && noteMeasures.includes(n.measure) && n.fy >= s.fy[0] && n.fy <= s.fy[1])
    .sort((a, b) => a.fy - b.fy || b.fields.amount_nominal - a.fields.amount_nominal);
  const notesHtml = notes.length ? `<ul class="notes" id="large-award-notes">${notes.map((n) => `<li><span class="n-fy">${esc(fy(n.fy))}</span><span class="n-m">${esc(measureShort(M, n.measure))}</span><span class="n-t">${M.copy.sentence(n.fields.n_awards > 1 ? "trends.large_award.many.v1" : "trends.large_award.one.v1", {
    fy: fy(n.fy), amount: usdTotal(n.fields.amount_nominal), agency: html(verbatim("agency", n.fields.agency).html), n_awards: count(n.fields.n_awards),
    award_kind: LT(M, `award_kind.${n.fields.award_kind}.one`), award_kinds: LT(M, `award_kind.${n.fields.award_kind}.many`),
    share: pct(n.fields.share_of_measure), source_short: srcShort })} <a href="${esc(sourceHref(M, n.measure))}">${M.copy.t("ui.awards")}</a></span></li>`).join("")}</ul>` : "";
  const sec3 = notesHtml ? sec({ title: L(M, "sections.large_awards"), sub: L(M, "sections.large_awards_sub"), body: notesHtml }) : "";
  // year table (HTML: the main columns; CSV: all)
  const cs = (k) => LT(M, `csv.series.${k}`, { base_fy: baseYear(M) });
  const ts = (k, f) => L(M, `table_short.${k}`, f);
  const cols = [col("fy", "fy", cs("fy"), null, { short: ts("fy") }), col("per_resident", "usd_pr", cs("per_resident"), null, { short: ts("per_resident"), em: true }),
    col("peer_median", "usd_pr", cs("peer_median"), null, { short: ts("peer_median") }), col("rank", "rank", cs("rank"), null, { short: ts("rank", { of: count(of) ?? "" }) }),
    col("peer_n", "int", cs("peer_n"), null, { hide: true }), col("constant", "usd", cs("constant"), null, { short: ts("constant") }), col("nominal", "usd", cs("nominal"), null, { hide: true }),
    col("population", "int", cs("population"), null, { short: ts("population") }), col("share_zip", "share", cs("share_zip"), null, { hide: true }), col("share_county", "share", cs("share_county"), null, { hide: true }),
    col("exact_share", "share", cs("exact_share"), null, { short: ts("exact_share") }),
    ...(upl ? [col("unplaced_constant", "usd", `${LT(M, "unplaced.tag")}, ${LT(M, "units.usd_const_total", { base_fy: baseYear(M) })}`, null, { hide: true })] : []),
    col("caveats", "list", cs("caveats"), null, { short: ts("caveats") })];
  const trs = rs.map((r) => ({ ...r, share_zip: r.alloc_level_shares?.zip ?? null, share_county: r.alloc_level_shares?.county ?? null,
    unplaced_constant: unplacedFor(d, r.fy)?.constant ?? null }));
  const T = table(M, `trends-${s.lines}-${s.m}`, `${measureShort(M, s.m)} · ${linesShort(M, s.lines)}`, cols, trs);
  const sec4 = sec({ cls: "keep", title: L(M, "sections.figures"), sub: L(M, "sections.figures_sub", { measure: measureShort(M, s.m), lines: LT(M, `lines.${s.lines}.sentence`), base_fy: baseYear(M) }),
    body: tableHtml(M, T, { awards: sourceHref(M, s.m) }) });
  const tabs = measureTabs(M, measuresIn(d, s.lines).filter((m) => ["fed_total", ...SPLIT_MEASURES].includes(m)), s.m, (m) => href(M.slug, "trends", { ...s, m }, M.ctx));
  return { html: printMeta(M) + pageHead(M, { title: L(M, "views.trends.title", { fy_range: fyRange(s.fy) }), lede: sentence })
    + controls(M, { tabs }) + tagRow(M, unionCaveats(rs)) + sec1 + sec2 + sec3 + sec4, tables: [T] };
}

// ---------- what changed ----------
function changedView(M) {
  const { d, state: s } = M;
  const y = s.fy[1], dl = dshort(M);
  const ms = measuresIn(d, "cd120").filter((m) => d.series.cd119[m] && ["fed_total", ...SPLIT_MEASURES].includes(m));
  const o = rowAt(d, "cd119", "fed_total", y), n = rowAt(d, "cd120", "fed_total", y);
  const sentence = M.copy.sentence("changed.measure.v1", { fy: fy(y), measure_label: measureSentence(M, "fed_total"), district_label: dl,
    value_new: usdPR(n?.per_resident), value_old: usdPR(o?.per_resident), lines_label_new: LT(M, "lines.cd120.sentence"),
    lines_label_old: LT(M, "lines.cd119.sentence"), base_fy: baseYear(M), source_short: sourcesShort(M, ["usaspending"]), fy_range: fy(y) });
  const cs = (k, l) => `${LT(M, `csv.series.${k}`, { base_fy: baseYear(M) })} · ${LT(M, `lines.${l}.long`)}`;
  const ts = (k) => L(M, `table_short.${k}`);
  // new lines first, right after the measure (phones show the first columns without scrolling)
  const cols = [col("measure", "text", LT(M, "csv.series.measure"), null, { short: ts("measure") }),
    col("pr_cd120", "usd_pr", cs("per_resident", "cd120"), null, { short: ts("pr_new"), em: true }), col("pr_cd119", "usd_pr", cs("per_resident", "cd119"), null, { short: ts("pr_old") }),
    col("rank_cd120", "rank", cs("rank", "cd120"), null, { short: ts("rank_new") }), col("rank_cd119", "rank", cs("rank", "cd119"), null, { short: ts("rank_old") }),
    col("c_cd120", "usd", cs("constant", "cd120"), null, { short: ts("c_new") }), col("c_cd119", "usd", cs("constant", "cd119"), null, { short: ts("c_old") }),
    col("pop_cd119", "int", cs("population", "cd119"), null, { hide: true }), col("pop_cd120", "int", cs("population", "cd120"), null, { hide: true }),
    col("caveats", "list", LT(M, "csv.series.caveats"), null, { short: ts("caveats") })];
  const trs = ms.map((m) => {
    const a = rowAt(d, "cd119", m, y) || {}, b = rowAt(d, "cd120", m, y) || {};
    return { measure: measureShort(M, m), pr_cd119: a.per_resident ?? null, pr_cd120: b.per_resident ?? null, rank_cd119: a.rank ?? null, rank_cd120: b.rank ?? null,
      c_cd119: a.constant ?? null, c_cd120: b.constant ?? null, pop_cd119: a.population ?? null, pop_cd120: b.population ?? null, caveats: unionCaveats([a, b]) };
  });
  const T = table(M, `changed-${y}`, fy(y), cols, trs);
  const c = d.changes, names = (arr) => arr.map((x) => verbatim("name", x.name).html);
  const sortKey = (h) => h.replace(/<[^>]+>/g, "");
  const ctx = { district_label: dl, lines_label_new: LT(M, "lines.cd120.sentence"), lines_label_old: LT(M, "lines.cd119.sentence") };
  const unchanged = linesUnchanged(d);
  const countySentence = unchanged ? M.copy.sentence("changed.unchanged.v1", { ...ctx, source_short: sourcesShort(M, ["usaspending"]), fy_range: fyRange(d.fy_display) })
    : c.counties_gained.length
    ? M.copy.sentence(c.counties_lost.length ? "changed.counties.v1" : "changed.counties.none_removed.v1",
      { ...ctx, counties_gained: html(listing(names(c.counties_gained), { sortKey })), counties_lost: html(listing(names(c.counties_lost), { sortKey })) }) : "";
  const shares = c.counties_split.map((x) => `${verbatim("name", x.name).html} ${esc(pct(x.share_of_county_pop) ?? nullv(M))}`);
  const splitSentence = c.counties_split.length ? M.copy.sentence("changed.split.v1", { ...ctx, counties_split: html(listing(names(c.counties_split), { sortKey })),
    counties_split_shares: html(listing(shares, { sortKey })) }) : "";
  const byName = (arr) => [...arr].sort((a, b) => a.name.localeCompare(b.name));
  const lst = (arr, key, note) => `<div class="clist"><h2 class="cl-h">${M.copy.t(`changed.${key}`)} <span class="n">(${count(arr.length)})</span></h2><p class="cl-note">${note}</p>`
    + (arr.length ? `<ul>${byName(arr).map((x) => `<li data-fips="${esc(x.fips)}"><span>${verbatim("name", x.name).html}</span>${isNum(x.share_of_county_pop) ? `<span class="v">${esc(pct(x.share_of_county_pop))}</span>` : ""}</li>`).join("")}</ul>` : `<p class="q">${esc(nullv(M))}</p>`) + `</div>`;
  const cc = (k) => LT(M, `csv.changes.${k}`);
  const CT = table(M, "counties", "", [col("change", "text", cc("change")), col("fips", "text", cc("fips")), col("name", "text", cc("name"), undefined, { verbatim: "name" }),
    col("share_of_county_pop", "share", cc("share_of_county_pop"))],
    [...c.counties_gained.map((x) => ({ change: M.copy.text("changed.gained"), ...x })), ...c.counties_lost.map((x) => ({ change: M.copy.text("changed.lost"), ...x })), ...c.counties_split.map((x) => ({ change: M.copy.text("changed.split"), ...x }))]
      .map((r) => ({ ...r, share_of_county_pop: r.share_of_county_pop ?? null })), ["bef"]);
  const sd = { district: dshort(M) };
  const vint = M.copy.raw(`L.population_sources.${c.population_source}`);
  const residents = `<div class="resid"><div><p class="lbl">${L(M, "sections.residents_new")}</p><p class="rv">${esc(count(c.population_cd120) ?? nullv(M))}</p></div>`
    + `<div><p class="lbl">${L(M, "sections.residents_old")}</p><p class="rv old">${esc(count(c.population_cd119) ?? nullv(M))}</p></div><p class="note">${vint ? esc(vint) : L(M, "sections.residents_note")}</p></div>`;
  const counties = `<div class="ch-grid">${mapHtml(M, { labels: true, legend: true })}<div class="ch-c"><p class="stmt cs-lede" id="counties-statement">${countySentence}</p>`
    + `<div class="clists">${unchanged ? "" : lst(c.counties_gained, "gained", L(M, "sections.gained_note", sd)) + lst(c.counties_lost, "lost", L(M, "sections.lost_note", sd))}${c.counties_split.length || !unchanged ? lst(c.counties_split, "split", L(M, "sections.split_note", sd)) : ""}</div>`
    + (splitSentence ? `<p class="splitnote">${splitSentence}</p>` : "") + residents + `<p class="tbl-foot">${csvLink(M, CT, "lnk-csv")}</p></div></div>`;
  const on = oldNewFigure(M, d.fy_display, { id: "changed-oldnew", W: 1144, H: 300, print: true });
  const sec1 = sec({ title: on.finding, sub: L(M, "sections.changed_oldnew_sub", { district: dshort(M), base_fy: baseYear(M) }), body: on.html, cls: "fig" });
  const sec2 = sec({ title: L(M, "sections.changed_table", { fy: fy(y) }), sub: L(M, "sections.changed_table_sub", { base_fy: baseYear(M), district: dshort(M), k: count(peerK(M)) }), cls: "fig keep",
    body: tableHtml(M, T, { awards: sourceHref(M, "fed_total") }) + srcLine(M, { fyr: [y, y], awards: sourceHref(M, "fed_total"), methods: methodsHref(M.slug, "methods/lines") }) });
  return { html: printMeta(M) + pageHead(M, { title: L(M, "views.changed.title"), lede: sentence })
    + controls(M, { lines: false, fyMode: "one", after: tagRow(M, unionCaveats([o, n])) }) + counties + sec1 + sec2, tables: [T, CT] };
}

// ---------- grant types (competitive, formula, contracts) ----------
function splitView(M) {
  const { d, state: s } = M;
  const y0 = s.fy[0], y = s.fy[1], dl = dshort(M);
  const ms = SPLIT_MEASURES.filter((m) => d.series[s.lines][m]);
  const at = (m, yy) => rowAt(d, s.lines, m, yy) || {};
  const comp = at("grants_competitive", y), form = at("grants_formula", y);
  const srcShort = sourcesShort(M, ["usaspending"]);
  const R = d.split_range, fullRange = R && s.lines === "cd120" && R.fy_range[0] === s.fy[0] && R.fy_range[1] === s.fy[1];
  let sentence;
  if (fullRange && M.copy.has("tpl.split.range.v1")) {
    const g = (m) => R[m] || {};
    sentence = M.copy.sentence("split.range.v1", { fy_range: fyRange(R.fy_range), district_label: dl,
      comp_avg: usdPR(g("grants_competitive").value_year_avg), formula_avg: usdPR(g("grants_formula").value_year_avg),
      comp_peer_median_avg: usdPR(g("grants_competitive").peer_median_year_avg), formula_peer_median_avg: usdPR(g("grants_formula").peer_median_year_avg), base_fy: baseYear(M), source_short: srcShort });
  } else {
    sentence = M.copy.sentence("split.v1", { fy: fy(y), district_label: dl, comp_value: usdPR(comp.per_resident), formula_value: usdPR(form.per_resident),
      comp_peer_median: usdPR(comp.peer_median), formula_peer_median: usdPR(form.peer_median), base_fy: baseYear(M), source_short: srcShort, fy_range: fy(y) });
  }
  // panel A: the range average (pipeline split_range) when the full range is shown, else the first FY; panel B: the last FY. Same scale.
  const rowsA = fullRange ? ms.filter((m) => R[m]).map((m) => ({ m, label: measureShort(M, m), d: R[m].value_year_avg, p: R[m].peer_median_year_avg }))
    : ms.map((m) => ({ m, label: measureShort(M, m), d: at(m, y0).per_resident ?? null, p: at(m, y0).peer_median ?? null }));
  const rowsB = ms.map((m) => ({ m, label: measureShort(M, m), d: at(m, y).per_resident ?? null, p: at(m, y).peer_median ?? null }));
  const max = Math.max(...[...rowsA, ...rowsB].flatMap((r) => [r.d, r.p]).filter(isNum), 1);
  const mixFig = (rows, id, label) => `<figure class="chart pnarrow" id="${id}">${legendMix(esc(dshort(M)), L(M, "axes.peer_median_short"))}${twoUp(mixChart({ rows, max, label, W: 544 }), mixChart({ rows, max, label, W: 358, narrow: true }))}</figure>`;
  const subA = fullRange ? L(M, "sections.mix_range_sub", { fy_range: fyRange(R.fy_range), base_fy: baseYear(M) }) : L(M, "sections.mix_fy_sub", { fy: fy(y0), base_fy: baseYear(M) });
  const fA = mixFinding(M, rowsA), bA = mixBuckets(rowsA), bB = mixBuckets(rowsB);
  const titleA = fullRange ? fA : L(M, "findings.in_fy", { fy: fy(y0), finding: html(fA) });
  const same = JSON.stringify(bA) === JSON.stringify(bB);
  const titleB = same ? L(M, "findings.same_pattern", { fy: fy(y) }) : L(M, "findings.in_fy", { fy: fy(y), finding: html(mixFinding(M, rowsB)) });
  const cavA = unionCaveats(ms.flatMap((m) => rowsFor(d, s.lines, m, fullRange ? R.fy_range : [y0, y0])));
  const panelA = sec({ title: titleA, sub: subA, cls: "half fig", id: "panel-range", body: mixFig(rowsA, "split-range-chart", LT(M, "sections.mix_range_sub", { fy_range: fyRange(fullRange ? R.fy_range : [y0, y0]), base_fy: baseYear(M) }))
    + srcLine(M, { fyr: fullRange ? R.fy_range : [y0, y0], awards: sourceHref(M, "grants_competitive"), methods: methodsHref(M.slug, measureMethods(M, "grants_competitive")) }) });
  const panelB = y0 === y && !fullRange ? "" : sec({ title: titleB, sub: L(M, "sections.mix_fy_sub", { fy: fy(y), base_fy: baseYear(M) }), cls: "half fig", id: "panel-fy",
    body: mixFig(rowsB, "split-chart", LT(M, "sections.mix_fy_sub", { fy: fy(y), base_fy: baseYear(M) }))
      + srcLine(M, { fyr: [y, y], awards: sourceHref(M, "grants_competitive"), methods: methodsHref(M.slug, measureMethods(M, "grants_competitive")) }) });
  const defs = `<dl class="defs">${["competitive", "formula", "contracts"].map((k) => `<dt>${esc(classShort(M, k))}</dt><dd>${L(M, `definitions.${k}`)}${k === "contracts" ? ` <a href="${methodsHref(M.slug, "methods/classification")}">${L(M, "sections.label_how")}</a>` : ""}</dd>`).join("")}</dl>`;
  const fys = rowsFor(d, s.lines, ms[0], s.fy).map((r) => r.fy);
  const trs = fys.map((f) => {
    const r = { fy: f, caveats: [] };
    for (const m of ms) { const x = rowAt(d, s.lines, m, f) || {}; r[m] = x.per_resident ?? null; r[`${m}_pm`] = x.peer_median ?? null; r.caveats = unionCaveats([{ caveats: r.caveats }, x]); }
    return r;
  });
  const cs = (k) => LT(M, `csv.series.${k}`, { base_fy: baseYear(M) });
  const grp = (m, inner) => `<span class="grp-h">${esc(classShort(M, MEASURE_CLASS_OF[m]))}</span>${inner}`;
  const cols = [col("fy", "fy", cs("fy"), null, { short: L(M, "table_short.fy") }), ...ms.flatMap((m) => [
    col(m, "usd_pr", `${measureShort(M, m)} · ${cs("per_resident")}`, null, { short: grp(m, esc(dshort(M))), em: true }),
    col(`${m}_pm`, "usd_pr", `${measureShort(M, m)} · ${cs("peer_median")}`, null, { short: L(M, "table_short.peer_median") })]),
    col("caveats", "list", cs("caveats"), null, { hide: true })];
  const T = table(M, `split-${s.lines}`, `${fyRange(s.fy)} · ${linesShort(M, s.lines)}`, cols, trs);
  const sec3 = sec({ cls: "keep", title: L(M, "sections.figures_by_year"), sub: L(M, "sections.figures_by_year_sub", { lines: LT(M, `lines.${s.lines}.sentence`), base_fy: baseYear(M) }),
    body: tableHtml(M, T, { awards: sourceHref(M, "grants_competitive") }) });
  return { html: printMeta(M) + pageHead(M, { title: L(M, "views.split.title"), lede: sentence }) + controls(M, {})
    + tagRow(M, unionCaveats(ms.flatMap((m) => rowsFor(d, s.lines, m, s.fy)))) + `<div class="two">${panelA}${panelB}</div>` + defs + sec3, tables: [T] };
}
const MEASURE_CLASS_OF = { grants_competitive: "competitive", grants_formula: "formula", contracts: "contracts" };

// ---------- programs ----------
function programsView(M) {
  const { d, state: s } = M;
  if (s.prog && M.prog) return programDetail(M);
  const fyr = d.fy_display, rng = fyRange(fyr);
  const cp = (k) => LT(M, `csv.programs.${k}`, { base_fy: baseYear(M), fy_range: rng });
  const ts = (k, f) => L(M, `table_short.${k}`, f);
  const cols = [
    col("aln", "text", cp("aln"), null, { short: ts("listing"), html: (r) => (r.aln === "CONTRACTS" ? `<span class="q" aria-hidden="true">—</span><span class="vh">${esc(M.copy.text("ui.contracts_aln"))}</span>` : esc(r.aln)) }),
    col("title", "text", cp("title"), null, { short: L(M, "programs.column_title"), html: (r) => `<a class="plink" href="${esc(href(M.slug, "programs", { ...s, prog: r.aln, q: null }, M.ctx))}" data-prog="${esc(r.aln)}">${verbatim("title", r.title).html}</a>` }),
    col("agency", "text", cp("agency"), null, { short: L(M, "programs.column_agency"), verbatim: "agency" }),
    col("class", "text", cp("class"), null, { short: L(M, "programs.column_class"), html: (r) => esc(classShort(M, r.class)), sortKey: "class_label" }),
    col("constant_total", "usd", cp("constant_total"), null, { short: ts("total_range", { fy_range: rng }), em: true, sorted: true }),
    col("per_resident_range_total", "usd_pr", cp("per_resident"), null, { short: ts("pr_range", { fy_range: rng }) }),
    col("awards", "text", M.copy.text("ui.awards"), null, { short: ts("awards"), nosort: true, html: (r) => `<a href="${esc(awardsHref(d, r.aln))}" data-link="awards">${U(M, "csv_short")}<span class="vh"> ${verbatim("title", r.title).html}</span></a>` })];
  const groupKey = s.group === "class" ? s.group : null;
  const progs = [...d.programs].sort((a, b) => (b.constant_total ?? -Infinity) - (a.constant_total ?? -Infinity));
  const rowsOf = (list) => list.map((p) => ({ ...p, awards: awardsHref(d, p.aln), class_label: classShort(M, p.class),
    _attrs: ` data-search="${esc(`${p.aln} ${p.title} ${p.agency}`.toLowerCase())}"` }));
  let tables;
  if (groupKey) {
    const keys = [...new Set(progs.map((p) => p[groupKey] ?? null))];
    tables = keys.map((k) => table(M, `programs-${groupKey}-${k ?? "not-mapped"}`, k == null ? M.copy.text("ui.not_mapped") : (groupKey === "class" ? classShort(M, k) : k),
      cols, rowsOf(progs.filter((p) => (p[groupKey] ?? null) === k))));
  } else tables = [table(M, "programs", "", cols, rowsOf(progs))];
  const lede = M.copy.sentence("programs.list.v1", { n_programs: count(d.programs.filter((p) => p.aln !== "CONTRACTS").length), district_label: dshort(M),
    base_fy: baseYear(M), source_short: sourcesShort(M, ["usaspending"]), fy_range: rng });
  const segLinks = ["none", "class"].map((g) => `<a class="sg" href="${esc(href(M.slug, "programs", { ...s, group: g }, M.ctx))}" data-group="${g}"${g === s.group ? ' aria-current="true"' : ""}>${g === "class" ? L(M, "group.class_short") : M.copy.t(`group.${g}`)}</a>`).join("");
  const search = `<div class="search"><label class="lbl" for="prog-search">${M.copy.t("ui.search_label")}</label><div class="sw"><input id="prog-search" name="q" type="search" autocomplete="off" placeholder="${esc(LT(M, "programs.search_placeholder"))}" value="${esc(s.q ?? "")}"><span id="search-count" class="q" aria-live="polite"></span></div></div>`;
  const bar = `<div class="ctlbar">${search}<div class="segf" role="group" aria-label="${esc(M.copy.text("ui.group_by"))}"><span class="lbl" aria-hidden="true">${M.copy.t("ui.group_by")}</span><div class="segs">${segLinks}</div></div></div>`;
  const nC = d.programs.filter((p) => p.class === "competitive").length, nF = d.programs.filter((p) => p.class === "formula").length;
  const meta = `<div class="metarow">${tags(M, ["UNPLACED", "POP_ESTIMATE"])}<p class="q">${L(M, "programs.counts_line", { n_comp: count(nC), n_form: count(nF) })}</p></div>`;
  const capText = `${M.copy.t("ui.official_title_note")} <span class="js-only">${U(M, "sort_hint")}</span>`;
  const tbls = tables.map((T) => (groupKey ? `<h2 class="grp-t">${esc(T.caption)}</h2>` : "") + tableHtml(M, T, { sortable: true, limit: groupKey ? 0 : 20, captionText: capText, cls: "ptbl" })).join("");
  return { html: printMeta(M) + pageHead(M, { title: L(M, "views.programs.title"), lede }) + bar + meta
    + `<section class="fig plist">`
    + srcLine(M, { fyr, methods: methodsHref(M.slug, "methods/classification") })
    + `<p id="no-match" class="note" hidden>${M.copy.sentence("programs.none.v1", {})}</p>`
    + tbls + `</section>`, tables };
}
function programDetail(M) {
  const { d, state: s } = M, P = M.prog;
  const y = s.fy[1], dl = dshort(M);
  const rs = ((P.series || {}).cd120 || []).filter((r) => r.fy >= s.fy[0] && r.fy <= s.fy[1]);
  const last = rs.find((r) => r.fy === y) || {};
  const title = verbatim("title", P.title), agency = verbatim("agency", P.agency);
  const alnShown = P.aln === "CONTRACTS" ? M.copy.text("ui.contracts_aln") : P.aln;
  const srcShort = sourcesShort(M, ["usaspending"]);
  const s1 = M.copy.sentence("programs.detail.v1", { program_title: title, aln: alnShown, class_label: LT(M, `classes.${CLASS_LABEL[P.class] || P.class}.sentence`), agency,
    program_value: usdPR(last.per_resident), district_label: dl, fy: fy(y), award_count: count(last.award_count), base_fy: baseYear(M), source_short: srcShort, fy_range: fy(y) });
  const of = isNum(last.peer_n) ? last.peer_n + 1 : null;
  const s2 = M.copy.sentence("programs.detail.peers.v1", { fy: fy(y), district_label: dl, rank: rankText(M, last.rank, last.rank_tied), of: count(of), program_title: title,
    peer_median: usdPR(last.peer_median), source_short: srcShort, fy_range: fy(y) });
  const listed = d.programs.find((p) => p.aln === P.aln) || {};
  const rng = fyRange(d.fy_display);
  const figs = `<div class="figrow">`
    + `<div class="pfig"><p class="fl">${L(M, "programs.fig_total", { fy_range: rng })}</p><p class="fv">${esc(usdTotal(listed.constant_total) ?? nullv(M))}</p><p class="fs">${L(M, "programs.fig_total_sub", { base_fy: baseYear(M) })}</p></div>`
    + `<div class="pfig"><p class="fl">${L(M, "programs.fig_pr", { fy_range: rng })}</p><p class="fv">${esc(usdPR(listed.per_resident_range_total) ?? nullv(M))}</p><p class="fs">${L(M, "programs.fig_pr_sub")}</p></div>`
    + `<div class="pfig"><p class="fl">${esc(fy(y))}</p><p class="fv">${esc(usdPR(last.per_resident) ?? nullv(M))}</p><p class="fs">${L(M, "programs.fig_fy_sub", { rank: rankText(M, last.rank, last.rank_tied) ?? nullv(M), of: count(of) ?? "", value: usdPR(last.peer_median) ?? nullv(M) })}</p></div></div>`;
  const chart = trendFigure(M, rs, { id: "prog-chart", W: 1144, H: 360, Hn: 280, print: true, label: LT(M, "sections.program_trend_sub", { district: dshort(M), k: count(peerK(M)), base_fy: baseYear(M) }) });
  const cp = (k) => LT(M, `csv.program_detail.${k}`, { base_fy: baseYear(M) });
  const ts = (k, f) => L(M, `table_short.${k}`, f);
  const cols = [col("fy", "fy", cp("fy"), null, { short: ts("fy") }), col("per_resident", "usd_pr", cp("per_resident"), null, { short: ts("per_resident"), em: true }),
    col("peer_median", "usd_pr", cp("peer_median"), null, { short: ts("peer_median") }), col("rank", "rank", cp("rank"), null, { short: ts("rank", { of: count(of) ?? "" }) }),
    col("peer_n", "int", LT(M, "csv.series.peer_n"), null, { hide: true }), col("award_count", "int", cp("award_count"), null, { short: ts("award_count") }),
    col("constant", "usd", cp("constant"), null, { short: ts("constant") }), col("nominal", "usd", cp("nominal"), null, { hide: true }),
    col("caveats", "list", cp("caveats"), null, { hide: true })];
  const T = table(M, `program-${P.aln}`, "", cols, rs);
  const awards = P.aln === "CONTRACTS" ? withBase(`/${M.slug}/sources/contracts/`) : withBase("/data/" + P.awards_path);
  const src = { fyr: s.fy, awards, methods: methodsHref(M.slug, measureMethods(M, CLASS_MEASURE[P.class]) || "methods/classification") };
  const crumbs = `<nav class="crumbs" aria-label="${esc(UT(M, "breadcrumb"))}"><a href="${esc(href(M.slug, "programs", { ...s, prog: null }, M.ctx))}" data-prog="">${M.copy.t("nav.programs")}</a> <span aria-hidden="true">/</span> ${esc(P.aln === "CONTRACTS" ? classShort(M, "contracts") : P.aln)}</nav>`;
  const kicker = L(M, "programs.detail_kicker", { aln: P.aln === "CONTRACTS" ? alnShown : P.aln, class: classShort(M, P.class) });
  const extra = `<p class="agency">${agency.html} · ${L(M, "programs.as_published")}</p>`;
  const a = rs.map((r) => r.per_resident), b = rs.map((r) => r.peer_median);
  return { html: printMeta(M) + pageHead(M, { title: title.html, kicker, crumbs, extra, lede: s1 })
    + controls(M, { lines: false }) + figs + tagRow(M, unionCaveats(rs))
    + sec({ title: medianFinding(M, a, b), sub: L(M, "sections.program_trend_sub", { district: dshort(M), k: count(peerK(M)), base_fy: baseYear(M) }), body: chart + srcLine(M, src) })
    + sec({ cls: "keep", title: L(M, "sections.figures"), sub: L(M, "sections.program_figures_sub"), body: tableHtml(M, T, { captionHtml: s2, awards }) }), tables: [T] };
}

// ---------- methods (copy/methods.md + district peer list + unplaced table) ----------
function inline(md, slug) {
  return esc(md)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, h) => `<a href="${h.replace(/&amp;/g, "&").startsWith("#methods/") ? withBase(`/${slug}/methods/`) + h : h}">${t}</a>`);
}
// shift: heading level offset ("##" -> h(2+shift-1)); default keeps the old behaviour (## -> h3).
export function markdown(md, slug, fill = {}, { shift = 1 } = {}) {
  md = md.replace(/<!--[\s\S]*?-->/g, "").replace(/\{([a-z_]+)\}/g, (m, k) => (k in fill ? fill[k] : m));
  const out = []; const lines = md.split("\n"); let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if ((m = l.match(/^<a id="([^"]+)"><\/a>\s*$/))) { out.push(`<a id="${esc(m[1])}"></a>`); i++; continue; }
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { const n = Math.max(2, Math.min(m[1].length + shift, 5)); out.push(`<h${n}>${inline(m[2], slug)}</h${n}>`); i++; continue; }
    if (l.startsWith("|")) {
      const rows = []; while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r, j) => j !== 1 || !/^\|[\s:|-]+\|$/.test(r));
      out.push(`<div class="tbl-scroll" tabindex="0"><table><thead><tr>${cells(body[0]).map((c) => `<th scope="col">${inline(c, slug)}</th>`).join("")}</tr></thead><tbody>`
        + body.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c, slug)}</td>`).join("")}</tr>`).join("") + `</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        let it = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, "");
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) it += " " + lines[i++].trim();
        items.push(`<li>${inline(it, slug)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`); continue;
    }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(#|\||<a id=|\s*([-*]|\d+\.)\s)/.test(lines[i])) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(" "), slug)}</p>`);
  }
  return out.join("\n");
}
// Peer list for Methods: characteristics, the 20 peers (by state and district number), notes, sheet opener.
export function peerPanel(M, { id = "peer-panel" } = {}) {
  const d = M.d, peerTile = d.headline.tiles.find((x) => x.id === "peer_rank");
  const pp = (k, f) => L(M, `peer_panel.${k}`, f);
  return `<div class="peers" id="${id}"><p>${pp("intro", { district_label: dshort(M), k: count(d.peers.k), of: count(peerTile?.of) })}</p>`
    + `<p class="ph">${pp("characteristics_heading")}</p><ul class="feat">${d.peers.feature_ids.map((f) => `<li data-feature="${f}">${pp(`feature_labels.${f}`)}</li>`).join("")}</ul><p class="note">${pp("no_other_inputs")}</p>`
    + `<h3>${L(M, "peer_sheet.district_peers_heading", { district: dshort(M), k: count(d.peers.k) })}</h3><ul class="peer-list" aria-label="${esc(LT(M, "peer_panel.list_heading"))}">${[...d.peers.members].sort().map((p) => `<li data-peer="${esc(p)}">${esc(p.toUpperCase())}</li>`).join("")}</ul>`
    + `<p class="note">${pp("same_set_note")} ${pp("adjust_r2")}</p>`
    + `<p><a class="btn" href="#methods/peers" data-peer-sheet>${U(M, "compare_peers")}</a></p></div>`;
}
// Sheet (peers) and caveat popover: once per page, after <main>. Without JS their openers are plain links.
export function overlaysHtml(M) {
  if (!M.d) return "";
  const d = M.d, pv = d.headline.peer_values, peerTile = d.headline.tiles.find((x) => x.id === "peer_rank");
  let list;
  if (pv) {
    let medDone = false; list = `<ol class="sheet-list">`;
    const medRow = `<li class="med">${L(M, "peer_sheet.median_row", { value: usdPR(pv.median) })}</li>`;
    for (const m of pv.members) {
      if (!medDone && isNum(m.value) && m.value < pv.median) { list += medRow; medDone = true; }
      list += `<li${m.is_district ? ' class="me"' : ""}><span class="r">${esc(String(m.rank))}</span><span class="s">${esc(m.label)}</span><span class="v">${esc(usdPR(m.value) ?? nullv(M))}</span></li>`;
    }
    if (!medDone) list += medRow;
    list += `</ol>`;
  } else list = `<ul class="peer-list">${[...d.peers.members].sort().map((p) => `<li>${esc(p.toUpperCase())}</li>`).join("")}</ul>`;
  const fyr = pv?.fy_range || d.fy_display;
  const sheet = `<dialog class="sheet" id="peer-sheet" aria-labelledby="peer-sheet-h"><div class="sheet-in"><div class="sheet-top"><h2 id="peer-sheet-h">${U(M, "how_peers")}</h2><button type="button" class="btn close" data-close>${U(M, "close")}</button></div>`
    + `<p>${L(M, "peer_panel.intro", { district_label: dshort(M), k: count(d.peers.k), of: count(peerTile?.of) })}</p>`
    + `<p class="ph">${L(M, "peer_panel.characteristics_heading")}</p><ul class="feat">${d.peers.feature_ids.map((f) => `<li>${L(M, `peer_panel.feature_labels.${f}`)}</li>`).join("")}</ul>`
    + `<p class="ph">${L(M, "peer_sheet.ranked_heading", { district: dshort(M), k: count(d.peers.k), fy_range: fyRange(fyr) })}</p>${list}`
    + `<p><a href="${methodsHref(M.slug, "methods/peers")}">${L(M, "peer_panel.method_link")}</a></p></div></dialog>`;
  const codes = (M.copy.raw("caveat._order") || "").split(",").filter(Boolean);
  const texts = `<div hidden id="cav-texts">${codes.map((c) => { const a = M.copy.raw(`caveat.${c}.anchor`) || "methods/caveats";
    return `<div data-c="${c}" data-href="${methodsHref(M.slug, a)}"><p>${M.copy.t(`caveat.${c}.text`)}</p><p>${U(M, "methods_section", { section: LT(M, `methods_sections.${a}`) })}</p></div>`; }).join("")}</div>`;
  const pop = `<div class="cpop" id="cav-pop" role="dialog" aria-labelledby="cav-pop-t" tabindex="-1" hidden><p id="cav-pop-t"></p><p><a id="cav-pop-link" href="#"></a></p></div>`;
  return sheet + texts + pop;
}

function methodsView(M) {
  const { d } = M;
  const cs = (k) => LT(M, `csv.series.${k}`, { base_fy: baseYear(M) });
  const UTb = table(M, "unplaced", "", [col("fy", "fy", cs("fy"), null, { short: L(M, "table_short.fy") }), col("scope", "text", LT(M, "unplaced.tag")), col("nominal", "usd", cs("nominal")), col("constant", "usd", cs("constant"))],
    d.unplaced, ["usaspending"]);
  const unplaced = `<div class="fig">${tableHtml(M, UTb)}</div>`;
  const md = (M.methodsMd || "").replace(/^# .*\n/, "");
  let body = markdown(md, M.slug, { data_as_of: esc(dateLong(M.meta.data_as_of)), build_id: esc(d.build_id) }, { shift: 0 });
  // headings without an anchor get one, so the table of contents can link them
  body = body.split("\n").map((ln, i, arr) => {
    const m = ln.match(/^<h2>([^<]+)<\/h2>$/);
    return m && !(arr[i - 1] || "").startsWith('<a id="') ? `<h2 id="methods/${m[1].toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "")}">${m[1]}</h2>` : ln;
  }).join("\n");
  const insertAfterSection = (h, anchor, extra) => {
    const at = h.indexOf(`<a id="${anchor}"></a>`); if (at < 0) return h + extra;
    const next = h.slice(at + 10).search(/<a id="|<h2 id="/); return next < 0 ? h + extra : h.slice(0, at + 10 + next) + extra + h.slice(at + 10 + next);
  };
  body = insertAfterSection(body, "methods/peers", peerPanel(M));
  body = insertAfterSection(body, "methods/exclusions", unplaced);
  const toc = [];
  body.replace(/<a id="([^"]+)"><\/a>\n<h2>([^<]+)<\/h2>|<h2 id="([^"]+)">([^<]+)<\/h2>/g, (m0, a, t, a2, t2) => { toc.push([a || a2, t || t2]); return m0; });
  const tocHtml = `<nav class="toc" aria-labelledby="toc-h"><p class="kicker" id="toc-h">${U(M, "on_this_page")}</p><ul>${toc.map(([a, t]) => `<li><a href="#${esc(a)}">${t}</a></li>`).join("")}</ul></nav>`;
  return { html: printMeta(M) + `<div class="methods-wrap">${tocHtml}<article class="methods"><p class="kicker">${districtKicker(M)}</p><h1 class="vtitle">${L(M, "views.methods.title")}</h1>${body}</article></div>`, tables: [UTb] };
}

// Measure-level award files. Grants: one CSV per measure. Contracts: one CSV per fiscal year
// (awards/{slug}/CONTRACTS-FY{yyyy}.csv), so no file exceeds static-host size limits; fed_total lists all three.
function awardRows(M, m, fyr) {
  const { d } = M;
  if (!d.links.awards_measure_pattern) return "";
  const row = (name, sub, links) => `<div class="frow"><div><p class="fn">${name}</p><p class="fsub">${sub}</p></div><div class="flinks">${links}</div></div>`;
  const one = (mm, cls) => row(esc(measureShort(M, mm)), L(M, `sources_page.row_sub_${cls}`),
    `<a href="${esc(withBase("/data/" + d.links.awards_measure_pattern.replace("{slug}", M.slug).replace("{measure}", mm)))}" data-link="awards-measure"${pAttr(M, withBase("/data/" + d.links.awards_measure_pattern.replace("{slug}", M.slug).replace("{measure}", mm)))}>${esc(fyRange(fyr))} (${U(M, "csv_short")})<span class="vh"> ${L(M, `measures.${mm}.long`)}</span></a>`);
  const contracts = row(esc(measureShort(M, "contracts")), L(M, "sources_page.row_sub_contracts"),
    `<span class="vh">${M.copy.t("ui.awards_by_year")}</span>` + yearsOf(fyr[0], fyr[1]).map((y) => `<a href="${esc(withBase(`/data/awards/${M.slug}/CONTRACTS-FY${y}.csv`))}" data-link="awards-measure"${pAttr(M, withBase(`/data/awards/${M.slug}/CONTRACTS-FY${y}.csv`))}>${esc(fy(y))}</a>`).join(""));
  if (m === "contracts") return contracts;
  if (m === "fed_total") return one("grants_competitive", "competitive") + one("grants_formula", "formula") + contracts;
  return one(m, m === "grants_competitive" ? "competitive" : "formula");
}

// ---------- source page (/{slug}/sources/{measure}/) ----------
const MEASURE_CLASSES = { fed_total: ["competitive", "formula", "contracts"], grants_competitive: ["competitive"], grants_formula: ["formula"], contracts: ["contracts"],
  other_assistance: ["other_assistance"], loans: ["loans"] };
function sourcesView(M) {
  const { d } = M, m = M.measure, fyr = d.fy_display;
  const progs = d.programs.filter((p) => (MEASURE_CLASSES[m] || []).includes(p.class)).sort((a, b) => (b.constant_total ?? -Infinity) - (a.constant_total ?? -Infinity));
  const LIM = 25;
  const list = `<div class="tbl${progs.length > LIM ? " lim" : ""}"><ul class="awards-list">${progs.map((p, i) => `<li${i >= LIM ? ' class="more"' : ""}><span class="al">${p.aln === "CONTRACTS" ? `<span aria-hidden="true">\u2014</span><span class="vh">${esc(M.copy.text("ui.contracts_aln"))}</span>` : esc(p.aln)}</span><span class="at">${verbatim("title", p.title).html}</span><span class="av">${esc(usdTotal(p.constant_total) ?? nullv(M))}</span>`
    + `<a href="${esc(awardsHref(d, p.aln))}" data-link="awards"${pAttr(M, awardsHref(d, p.aln))}>${U(M, "csv_short")}<span class="vh"> ${verbatim("title", p.title).html}</span></a></li>`).join("")}</ul>`
    + `<p class="tbl-foot">${progs.length > LIM ? `<span class="showing js-only">${U(M, "showing", { shown: count(LIM), n: count(progs.length) })}</span><button type="button" class="btn js-only" data-showall>${U(M, "show_all", { n: count(progs.length) })}</button>` : ""}`
    + `<a href="${esc(href(M.slug, "programs", null, M.ctx))}">${U(M, "all_n_programs", { n: count(d.programs.length) })}</a></p></div>`;
  const crumbs = `<nav class="crumbs" aria-label="${esc(UT(M, "breadcrumb"))}"><a href="${withBase(`/${M.slug}/`)}">${U(M, "overview")}</a> <span aria-hidden="true">/</span> ${U(M, "sources")}</nav>`;
  const tabs = `<div class="ctlbar">${measureTabs(M, ["fed_total", ...SPLIT_MEASURES].filter((x) => d.series.cd120[x]), m, (x) => withBase(`/${M.slug}/sources/${x}/`))}</div>`;
  const us = (M.meta.sources || []).find((x) => x.id === "usaspending") || {};
  const about = `<aside class="about">${sec({ title: L(M, "sources_page.about"), body: `<dl class="prov">`
    + `<dt>${L(M, "sources_page.k_source")}</dt><dd>${L(M, "sources_page.v_source")}</dd>`
    + (us.archive ? `<dt>${L(M, "sources_page.k_snapshot")}</dt><dd>${L(M, "sources_page.v_snapshot", { archive: us.archive, retrieved: dateLong(us.retrieved) })}</dd>` : "")
    + `<dt>${L(M, "sources_page.k_columns")}</dt><dd>${L(M, "sources_page.v_columns")}</dd>`
    + `<dt>${L(M, "sources_page.k_dollars")}</dt><dd>${L(M, "sources_page.v_dollars", { base_fy: baseYear(M) })}</dd></dl>`
    + `<p class="note">${L(M, "sources_page.placed_note")} <a href="${methodsHref(M.slug, "methods/place")}">${L(M, "sources_page.placed_link")}</a></p>` })}</aside>`;
  const main = `<div class="src-main">`
    + sec({ title: L(M, "sources_page.files"), sub: L(M, "sources_page.files_sub", { measure_long: LT(M, `measures.${m}.long`), fy_range: fyRange(fyr) }), body: `<div class="frows">${awardRows(M, m, fyr)}</div>`
      + srcLine(M, { fyr, methods: methodsHref(M.slug, measureMethods(M, m)) }) })
    + sec({ title: L(M, "sources_page.by_program"), sub: L(M, "sources_page.by_program_sub", { base_fy: baseYear(M) }), body: list }) + `</div>`;
  return { html: printMeta(M) + pageHead(M, { title: L(M, "sources_page.title"), crumbs, extra: `<p class="lede">${L(M, "sources_page.lede", { slug: dshort(M) })}</p>` })
    + tabs + tagRow(M, unionCaveats(rowsFor(d, "cd120", m, fyr))) + `<div class="src-grid">${main}${about}</div>`, tables: [] };
}

const VIEW_FN = { sources: sourcesView, headline: headlineView, changed: changedView, trends: trendsView, split: splitView, programs: programsView, methods: methodsView };
export function renderView(M) { return VIEW_FN[M.view](M); }

// ---------- district list (/ and 404) ----------
// rows: [{slug, label, avg, latest, latestFy, rank, of, tied}] read from each district's bundle (no arithmetic).
export function homeHtml(M, rows, { numbers = true, statewide = null, fyr, baseFy, k, peersHref }) {
  const st = M.copy.text("L.states.NC");
  const kicker = numbers ? M.copy.t("L.home.kicker", { state_name: st, lines_label_new: M.copy.text("L.lines.cd120.sentence") }) : M.copy.t("L.home.not_found_kicker");
  const lede = numbers ? M.copy.t("L.home.lede", { state_name: st, n: count(rows.length), fy_range: fyRange(fyr), base_fy: fy(baseFy), k: count(k) })
    : M.copy.sentence("unknown_slug.v1", { state_name: st, lines_label_new: M.copy.text("L.lines.cd120.sentence") });
  const hcols = numbers ? [M.copy.t("L.home.col_avg", { fy_range: fyRange(fyr) }), M.copy.t("L.home.col_latest", { fy: fy(fyr[1]) }), M.copy.t("L.home.col_rank", { k: count(k) })] : [];
  const head = numbers ? `<div class="dl-head" aria-hidden="true"><span>${M.copy.t("L.home.col_district")}</span><span></span>${hcols.map((h, i) => `<span class="n${i ? "" : " n1"}">${h}</span>`).join("")}</div>` : "";
  const li = rows.map((r) => `<li><a href="${withBase(`/${r.slug}/`)}"><b>${esc(r.slug.toUpperCase())}</b>`
    + (numbers ? `<span class="n n1 strong"><span class="vh">${hcols[0]}: </span>${esc(usdPR(r.avg) ?? "")}</span><span class="n"><span class="vh">${hcols[1]}: </span>${esc(usdPR(r.latest) ?? "")}</span>`
      + `<span class="n"><span class="vh">${hcols[2]}: </span>${esc(isNum(r.rank) ? M.copy.text("L.home.rank_value", { rank: r.tied ? M.copy.text("fmt.rank_tied", { rank: ordinal(r.rank) }) : ordinal(r.rank), of: count(r.of) }) : "")}</span>` : "")
    + `</a></li>`).join("");
  const notes = numbers ? `<div class="dl-notes"><p>${M.copy.t("L.home.note_ranks", { k: count(k) })} <a href="${peersHref}">${M.copy.t("ui.how_peers")}</a></p>`
    + (statewide ? `<p>${M.copy.t("L.home.note_state", { value: usdPR(statewide.value), state_name: st })} <a href="${statewide.href}">${M.copy.t("ui.why")}</a></p>` : "") + `</div>` : "";
  return `<div class="home${numbers ? "" : " nf"}">${kicker ? `<p class="kicker">${kicker}</p>` : ""}<h1 class="vtitle big">${M.copy.t("ui.list_title")}</h1><p class="lede"${numbers ? "" : ' id="list-intro"'}>${lede}</p>`
    + `<div class="dlist-wrap">${head}<ul class="dlist${numbers ? " nums" : ""}">${li}</ul></div>${notes}</div>`;
}

// ---------- page shell ----------
export { linesUnchanged };
export function navHtml(M) {
  const views = M.d && linesUnchanged(M.d) ? VIEW_ORDER.filter((v) => v !== "changed") : VIEW_ORDER;
  return `<nav class="nav" aria-label="${esc(M.copy.text("ui.views"))}"><ul>${views.map((v) => {
    const st = v === "headline" || v === "methods" ? null : { ...M.state, prog: null, q: v === "programs" ? M.state.q : null, group: "none" };
    return `<li><a href="${esc(href(M.slug, v, st, M.ctx))}" data-view="${v}"${v === M.view ? ' aria-current="page"' : ""}>${M.copy.t(`nav.${v}`)}</a></li>`;
  }).join("")}</ul></nav>`;
}
export function barHtml(M) {
  return `<header class="masthead"><div class="mh"><a class="site" href="${withBase("/")}">${M.copy.t("site.name")}</a>`
    + (M.slug ? `<a class="switch" href="${withBase("/")}"><b>${esc(M.slug.toUpperCase())}</b> <span>· ${M.copy.t("ui.change_district")}</span></a>` : "")
    + (M.view && M.slug ? navHtml(M) : "") + `</div></header>`;
}
export function sampleBanner(M, buildId) {
  return String(buildId || "").startsWith("EXAMPLE") ? `<p class="sample" role="note" id="sample-banner">${M.copy.t("ui.sample_banner")}</p>` : "";
}
export function footerHtml(M) {
  const base = M.d ? baseYear(M) : fy(M.meta.dollars?.base_fy);
  const links = M.slug ? ` <a href="${withBase(`/${M.slug}/methods/`)}">${M.copy.t("nav.methods")}</a> · <a href="${withBase(`/${M.slug}/sources/fed_total/`)}">${M.copy.t("ui.sources")}</a>` : "";
  return `<footer class="foot"><div class="foot-in"><p>${M.copy.t("ui.footer_sources", { base_fy: base, data_as_of: dateLong(M.meta.data_as_of) })}${links}</p>`
    + `</div></footer>`;
}
