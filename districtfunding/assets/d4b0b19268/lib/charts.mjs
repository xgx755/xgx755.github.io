// Chart geometry (server-rendered SVG, design pass 2). Pure functions: values in, SVG/HTML string out.
// No money arithmetic: values are only placed on a scale (geometry) and formatted for labels.
// No visible words are written here: every label arrives from the caller (copy dictionary).
import { esc, isNum, usdPR, fy } from "./format.mjs";

// Axis tick labels: whole dollars with separators once the step is a dollar or more (ticks are scale marks, not figures).
const tickFmt = (step, fmt) => (v) => (step >= 1 ? `$${Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}` : fmt(v));
const f1 = (n) => (Math.round(n * 10) / 10).toString();
// "Nice" axis maximum: steps 1, 2, 2.5, 5 x 10^k, about `n` ticks.
export function niceScale(max, n = 5) {
  if (!isNum(max) || max <= 0) return { top: 1, step: 0.5 };
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * p).find((s) => s >= raw);
  return { top: Math.ceil(max / step - 1e-9) * step, step };
}
export function niceCeil(v) {
  if (!isNum(v) || v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((s) => s * p).find((s) => s >= v - 1e-9);
}
function tickVals(top, step) { const out = []; for (let v = 0; v <= top + step / 1000; v += step) out.push(v); return out; }
const txt = (x, y, s, cls = "", anchor = "start", extra = "") => `<text x="${f1(x)}" y="${f1(y)}"${cls ? ` class="${cls}"` : ""}${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}${extra}>${s}</text>`;
const hline = (x1, x2, y, cls) => `<line class="${cls}" x1="${f1(x1)}" x2="${f1(x2)}" y1="${f1(y)}" y2="${f1(y)}"/>`;
const vline = (x, y1, y2, cls) => `<line class="${cls}" x1="${f1(x)}" x2="${f1(x)}" y1="${f1(y1)}" y2="${f1(y2)}"/>`;
const svgOpen = (W, H, label, cls = "") => `<svg class="cs${cls ? " " + cls : ""}" viewBox="0 0 ${W} ${f1(H)}" role="img" aria-label="${esc(label)}">`;
// Estimated rendered width of a label in the system sans at `px` (generous, so backgrounds always cover the text).
export const textW = (str, px = 12) => [...String(str ?? "")].reduce((w, c) => w + (/[,.\u2019']/.test(c) ? 3.9 : /[\s]/.test(c) ? 3.6 : /[A-Z$]/.test(c) ? 8.2 : 7.4), 0) * px / 12;
const shortFy = (y) => `’${String(y).slice(2)}`;
// Plain ordinal number for chart rows: "9th"
const ord = (n) => { if (!isNum(n)) return ""; const s = (n % 100 >= 11 && n % 100 <= 13) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"); return `${n}${s}`; };

// ---------- 01 ranked bars (district + peers, 10-year average) ----------
// rows: [{label, value, rank, me}] sorted by rank. cap chosen from the data: a nice number >= the 3rd-highest value;
// bars past it are drawn to the edge with break marks. median: peers' median (a value from the data).
export function barCap(values) {
  const vals = values.filter(isNum).sort((a, b) => b - a);
  if (!vals.length || vals[0] <= 0) return 1;
  // a nice number at or above the 3rd-highest value, stretched to take in values within 30% of it,
  // so that only clear outliers run past the scale (with break marks)
  const third = vals[Math.min(2, vals.length - 1)];
  return niceCeil(Math.max(...vals.filter((v) => v <= third * 1.3)));
}
export function rankedBars({ rows, median, medianLabel, label, W = 788, narrow = false, rowh = null, fmt = usdPR }) {
  const cap = barCap(rows.map((r) => r.value));
  const step = niceScale(cap, narrow ? 3 : 5).step, tf = tickFmt(step, fmt);
  rowh = rowh ?? (narrow ? 22 : 24);
  // right margin from the widest value label (labels sit after the bar, or after the break marks)
  const maxLab = Math.max(...rows.map((r) => textW(fmt(r.value) ?? "", 12) + (isNum(r.value) && r.value > cap ? 16 : 6)), 40);
  const L = narrow ? 64 : 84, R = Math.ceil(maxLab + 6), top = 26, n = rows.length;
  const pw = W - L - R, x = (v) => L + Math.min(Math.max(v, 0), cap) / cap * pw;
  const H = top + n * rowh + 24;
  let s = "";
  for (const v of tickVals(cap, step)) if (v <= cap) s += vline(x(v), top, top + n * rowh, "grid") + txt(x(v), top + n * rowh + 17, esc(tf(v)), "tick", "middle");
  const labels = [];
  rows.forEach((r, i) => {
    const y = top + i * rowh;
    if (r.me) s += `<rect class="rowhl" x="0" y="${y}" width="${W}" height="${rowh}"/>`;
    s += txt(L - 10, y + rowh / 2 + 4, `${esc(String(r.rank))}. ${esc(r.label)}`, r.me ? "rl me" : "rl", "end");
    const over = isNum(r.value) && r.value > cap;
    const xe = isNum(r.value) ? (over ? x(cap) + 10 : x(r.value)) : L;
    s += `<rect class="${r.me ? "b me" : "b"}" x="${L}" y="${f1(y + Math.max(3, rowh * 0.25))}" width="${f1(Math.max(xe - L, 1))}" height="${f1(rowh - 2 * Math.max(3, rowh * 0.25))}" rx="1.5"/>`;
    if (over) s += `<path class="brk" d="M${f1(xe - 12)},${y + 3} l4,${rowh - 6} M${f1(xe - 7)},${y + 3} l4,${rowh - 6}"/>`;
    const t = fmt(r.value) ?? "", lx = xe + 6, w = textW(t, 12);
    // value label on an opaque background (page, or the row tint) so the median line never runs through it
    labels.push(`<rect class="lbg${r.me ? " me" : ""}" x="${f1(lx - 3)}" y="${f1(y + rowh / 2 - 8)}" width="${f1(w + 6)}" height="16"/>` + txt(lx, y + rowh / 2 + 4, esc(t), r.me ? "vl me" : "vl"));
  });
  if (isNum(median)) s += vline(x(median), top - 6, top + n * rowh, "med");
  s += labels.join("");
  if (isNum(median)) s += txt(x(median), top - 11, esc(medianLabel), "medl halo", "middle");
  return svgOpen(W, H, label, "bars01") + s + `</svg>`;
}

// ---------- 02 dot strip (compact rank position) ----------
export function dotStrip({ rows, median, label, W = 358 }) {
  const cap = barCap(rows.map((r) => r.value));
  const L = 8, R = 8, H = 30, cy = 15, x = (v) => L + Math.min(Math.max(v, 0), cap) / cap * (W - L - R);
  let s = hline(L, W - R, cy, "axisl");
  if (isNum(median)) s += vline(x(median), 4, 26, "med");
  for (const r of rows) if (!r.me && isNum(r.value)) s += `<circle class="pd" cx="${f1(x(r.value))}" cy="${cy}" r="4.5"/>`;
  const me = rows.find((r) => r.me);
  if (me && isNum(me.value)) s += `<circle class="dd" cx="${f1(x(me.value))}" cy="${cy}" r="7"/>`;
  return svgOpen(W, H, label, "dots02") + s + `</svg>`;
}

// ---------- 03 trend vs peer median (district solid teal, median dashed gray, direct end labels, optional ranks) ----------
// a, b: values per FY (null allowed). tips: per FY [[label, value], ...] for the tooltip (strings from copy).
export function trendChart({ fys, a, b, labA, labB, endA, endB, ranks = null, rankLabel = "", label, W, H, narrow = false, fmt = usdPR, tips = null, peak = true }) {
  const all = [...a, ...b].filter(isNum);
  const { top: mx, step } = niceScale(Math.max(...all, 0) || 1, narrow ? 4 : 5);
  const endW = endA ? Math.max(textW(endA, 12), textW(endB, 12)) : 0;
  const Lm = narrow ? 46 : 56, R = endA ? Math.ceil(endW + 4) : 16, Tp = 22, B = ranks ? 50 : 26, pad = 14;
  const ph = H - Tp - B, n = fys.length;
  const x = (i) => Lm + pad + (n > 1 ? i / (n - 1) : 0.5) * (W - Lm - R - 2 * pad);
  const y = (v) => Tp + (1 - v / mx) * ph;
  let s = "";
  for (const v of tickVals(mx, step)) s += hline(Lm, W - R + 4, y(v), v === 0 ? "base" : "grid") + txt(Lm - 8, y(v) + 4, esc(tickFmt(step, fmt)(v)), "tick", "end");
  const gap = (W - Lm - R - 2 * pad) / Math.max(n - 1, 1);
  const every = gap < (narrow ? 30 : 52) ? 3 : 1, rEvery = gap < 30 ? every : 1; // ranks only under labelled years when crowded
  const shown = (i, k) => k === 1 || i === n - 1 || (i % k === 0 && n - 1 - i >= k);
  fys.forEach((f, i) => { if (shown(i, every)) s += txt(x(i), Tp + ph + 18, esc(narrow ? shortFy(f) : fy(f)), "tick", "middle"); });
  if (ranks) {
    s += txt(Lm - 8, Tp + ph + 42, esc(rankLabel), "tick", "end");
    ranks.forEach((r, i) => { if (isNum(r) && shown(i, rEvery)) s += txt(x(i), Tp + ph + 42, esc(ord(r)), "tick", "middle"); });
  }
  const path = (vals) => { let d = "", pen = false; vals.forEach((v, i) => { if (isNum(v)) { d += (pen ? "L" : "M") + f1(x(i)) + "," + f1(y(v)); pen = true; } else pen = false; }); return d; };
  s += `<path class="lb" d="${path(b)}"/><path class="la" d="${path(a)}"/>`;
  a.forEach((v, i) => { if (isNum(v)) s += `<circle class="da" cx="${f1(x(i))}" cy="${f1(y(v))}" r="${narrow ? 3 : 3.5}"/>`; });
  // end labels: direct, nudged apart
  const li = [...a.keys()].reverse().find((i) => isNum(a[i]) || isNum(b[i]));
  if (endA && li != null) {
    let ya = isNum(a[li]) ? y(a[li]) : null, yb = isNum(b[li]) ? y(b[li]) : null;
    if (ya != null && yb != null && Math.abs(ya - yb) < 16) { const m = (ya + yb) / 2, up = ya <= yb ? -1 : 1; ya = m + up * 8; yb = m - up * 8; }
    if (ya != null) s += txt(x(li) + 10, ya + 4, esc(endA), "ea");
    if (yb != null) s += txt(x(li) + 10, yb + 4, esc(endB), "eb");
  }
  if (peak) {
    let im = -1; a.forEach((v, i) => { if (isNum(v) && (im < 0 || v > a[im])) im = i; });
    if (im >= 0 && im !== li) s += txt(x(im), y(a[im]) - 11, esc(fmt(a[im])), "pk halo", "middle");
  }
  // hover / focus / tap layer: one column per FY; the tooltip rows are also the accessible name
  if (tips) {
    s += `<line class="xhair" x1="0" x2="0" y1="${Tp}" y2="${f1(Tp + ph)}" visibility="hidden"/><circle class="hla" r="6" cx="0" cy="0" visibility="hidden"/><circle class="hlb" r="4.5" cx="0" cy="0" visibility="hidden"/>`;
    const cw = n > 1 ? (x(1) - x(0)) : W - Lm - R;
    s += `<g class="hits">` + fys.map((f, i) => {
      const t = tips[i]; const name = [esc(fy(f)), ...t.map(([k, v]) => `${esc(k)}: ${esc(v)}`)].join(" · ");
      return `<rect x="${f1(x(i) - cw / 2)}" y="${Tp}" width="${f1(cw)}" height="${f1(ph)}" tabindex="${i === 0 ? 0 : -1}" role="img" aria-label="${name}"`
        + ` data-fy="${esc(fy(f))}" data-t="${esc(JSON.stringify(t))}" data-x="${f1(x(i))}"${isNum(a[i]) ? ` data-ya="${f1(y(a[i]))}"` : ""}${isNum(b[i]) ? ` data-yb="${f1(y(b[i]))}"` : ""}/>`;
    }).join("") + `</g>`;
  }
  return svgOpen(W, H, label, "trend03") + s + `</svg>`;
}

// ---------- 05 old vs new lines per year (dumbbells, labels in the right margin) ----------
// same[i]: the two values are equal at the precision shown (one dot, no stem); endBoth: the single end label when the last year is equal.
export function oldNew({ fys, vNew, vOld, same = [], endNew, endOld, endBoth, label, W, H, narrow = false, fmt = usdPR }) {
  const all = [...vNew, ...vOld].filter(isNum);
  const { top: mx, step } = niceScale(Math.max(...all, 0) || 1, narrow ? 4 : 5);
  const n = fys.length, li = n - 1, lastSame = !!same[li];
  const endW = lastSame ? textW(endBoth, 12) : Math.max(textW(endNew, 12), textW(endOld, 12));
  const Lm = narrow ? 46 : 56, R = Math.ceil(endW + (narrow ? 14 : 18)), Tp = 14, B = 26, ph = H - Tp - B;
  const x = (i) => Lm + (i + 0.5) / n * (W - Lm - R), y = (v) => Tp + (1 - v / mx) * ph;
  let s = "";
  for (const v of tickVals(mx, step)) s += hline(Lm, W - R + 4, y(v), v === 0 ? "base" : "grid") + txt(Lm - 8, y(v) + 4, esc(tickFmt(step, fmt)(v)), "tick", "end");
  fys.forEach((f, i) => {
    const o = vOld[i], nw = vNew[i];
    if (isNum(o) && isNum(nw) && !same[i]) s += vline(x(i), y(nw), y(o), "stem");
    if (isNum(o) && !same[i]) s += `<circle class="dold" cx="${f1(x(i))}" cy="${f1(y(o))}" r="${narrow ? 4 : 5}"/>`;
    if (isNum(nw)) s += `<circle class="dnew" cx="${f1(x(i))}" cy="${f1(y(nw))}" r="${narrow ? 4.5 : 5.5}"/>`;
    s += txt(x(i), H - 6, esc(narrow || W < 500 ? shortFy(f) : fy(f)), "tick", "middle");
  });
  const lx = x(li) + (narrow ? 10 : 14);
  if (lastSame) { if (isNum(vNew[li])) s += txt(lx, y(vNew[li]) + 4, esc(endBoth), "ea"); }
  else {
    let yn = isNum(vNew[li]) ? y(vNew[li]) : null, yo = isNum(vOld[li]) ? y(vOld[li]) : null;
    if (yn != null && yo != null && Math.abs(yn - yo) < 16) { const m = (yn + yo) / 2, up = yn <= yo ? -1 : 1; yn = m + up * 8; yo = m - up * 8; }
    if (yn != null) s += txt(lx, yn + 4, esc(endNew), "ea");
    if (yo != null) s += txt(lx, yo + 4, esc(endOld), "eo");
  }
  return svgOpen(W, H, label, "oldnew05") + s + `</svg>`;
}

// ---------- 09 mix vs peers (dumbbells by type, shared scale) ----------
export function mixChart({ rows, max, label, W, narrow = false, fmt = usdPR }) {
  const { top: mx, step } = niceScale(max, narrow ? 3 : 4);
  const L = narrow ? 8 : 168, R = narrow ? 24 : 40, rowh = narrow ? 76 : 64, head = narrow ? 18 : 0;
  const x = (v) => L + Math.max(v, 0) / mx * (W - L - R), H = rows.length * rowh + 24;
  let s = "";
  for (const v of tickVals(mx, step)) s += vline(x(v), 0, rows.length * rowh, "grid") + txt(x(v), H - 4, esc(tickFmt(step, fmt)(v)), "tick", "middle");
  rows.forEach((r, i) => {
    const cy = i * rowh + head + (rowh - head) / 2;
    s += narrow ? txt(0, i * rowh + 14, esc(r.label), "ml") : txt(0, cy + 5, esc(r.label), "ml");
    if (isNum(r.d) && isNum(r.p)) s += hline(x(Math.min(r.d, r.p)), x(Math.max(r.d, r.p)), cy, "stem");
    if (isNum(r.p)) s += `<circle class="dold" cx="${f1(x(r.p))}" cy="${f1(cy)}" r="6"/>` + txt(x(r.p), cy + 23, esc(fmt(r.p)), "eo2", "middle");
    if (isNum(r.d)) s += `<circle class="dnew" cx="${f1(x(r.d))}" cy="${f1(cy)}" r="6.5"/>` + txt(x(r.d), cy - 12, esc(fmt(r.d)), "ea", "middle");
  });
  return svgOpen(W, H, label, "mix09") + s + `</svg>`;
}

// ---------- 11 one small multiple (own scale) ----------
export function smallMultiple({ fys, a, b, label, W = 360, H = 170, fmt = usdPR }) {
  const all = [...a, ...b].filter(isNum);
  const { top: mx, step } = niceScale(Math.max(...all, 0) || 1, 2);
  const tf = tickFmt(step, fmt), gut = Math.ceil(Math.max(...tickVals(mx, step).map((v) => textW(tf(v), 11))) + 8);
  const L = gut, R = W - 4, Tp = 10, B = 22, x = (i) => L + i / Math.max(fys.length - 1, 1) * (R - L), y = (v) => Tp + (1 - v / mx) * (H - Tp - B);
  let s = "";
  for (const v of tickVals(mx, step)) s += hline(L, R, y(v), v === 0 ? "base" : "grid") + txt(L - 6, y(v) + 4, esc(tf(v)), "tick", "end");
  const path = (vals) => { let d = "", pen = false; vals.forEach((v, i) => { if (isNum(v)) { d += (pen ? "L" : "M") + f1(x(i)) + "," + f1(y(v)); pen = true; } else pen = false; }); return d; };
  s += `<path class="lb" d="${path(b)}"/><path class="la" d="${path(a)}"/>`;
  s += txt(L, H - 4, esc(fy(fys[0])), "tick") + txt(R, H - 4, esc(fy(fys[fys.length - 1])), "tick", "end");
  return svgOpen(W, H, label, "sm11") + s + `</svg>`;
}

// Proportional bar for HTML rows (chart 08): a 100-unit-wide SVG stretched to its box; geometry only.
export function barSvg(frac) {
  const w = Math.max(0, Math.min(1, frac)) * 100;
  return `<svg class="pbar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="${Math.max(w, 0.6).toFixed(2)}" height="8"/></svg>`;
}
