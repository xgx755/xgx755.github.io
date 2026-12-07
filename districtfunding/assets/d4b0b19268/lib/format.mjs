// Number and date formatting, following copy/templates.json "formatting" (reference implementation:
// copy/render_examples.py). Display only: the site never recomputes money (contract §1).
export const MINUS = "−";
export const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Round half away from zero, on the decimal string, so 0.125 -> 0.13 as in Python's Decimal ROUND_HALF_UP.
function round(x, places = 0) {
  const s = Math.abs(x).toFixed(12);
  const [i, f = ""] = s.split(".");
  let digits = (i + f.slice(0, places)).replace(/^0+(?=\d)/, "");
  const next = +(f[places] || 0);
  let n = BigInt(digits || "0");
  if (next >= 5) n += 1n;
  let str = n.toString().padStart(places + 1, "0");
  return places ? str.slice(0, -places) + "." + str.slice(-places) : str;
}
const sep = (intStr) => intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
function withSep(numStr) { const [i, f] = numStr.split("."); return sep(i) + (f !== undefined ? "." + f : ""); }

export function usdPR(x, minus = MINUS) {
  if (!isNum(x)) return null;
  const sign = x < 0 ? minus : "", a = Math.abs(x);
  return a >= 10 ? `${sign}$${withSep(round(a))}` : `${sign}$${withSep(round(a, 2))}`;
}
export function usdTotal(x, minus = MINUS) {
  if (!isNum(x)) return null;
  const sign = x < 0 ? minus : "", a = Math.abs(x);
  if (a >= 1e9) return `${sign}$${round(a / 1e9, 2)} billion`;
  if (a >= 1e8) return `${sign}$${withSep(round(a / 1e6))} million`;
  if (a >= 1e6) return `${sign}$${round(a / 1e6, 1)} million`;
  return `${sign}$${withSep(round(a))}`;
}
export function ordinal(n) {
  if (!isNum(n)) return null;
  n = Math.trunc(n);
  const suf = (n % 100 >= 10 && n % 100 <= 20) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
  return `${n}${suf}`;
}
export function count(n) { return isNum(n) ? withSep(String(Math.trunc(n))) : null; }
export function fy(y) { return isNum(y) ? `FY${y}` : null; }
export function fyRange(a, b) {
  if (Array.isArray(a)) [a, b] = a;
  return a === b ? fy(a) : `${fy(a)}–${fy(b)}`;
}
export function pct(share) { return isNum(share) ? `${round(share * 100, 1)}%` : null; }
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateLong(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : (iso || null);
}
// Lists: alphabetical, ", " between, " and " before the last, cap 8 then " and {n} more".
// Items may be HTML (already escaped / wrapped); `sortKey` gives the plain text.
export function listing(items, { cap = 8, sortKey = (x) => x, more = " and {n} more", and = " and " } = {}) {
  items = [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  if (items.length > cap) return items.slice(0, cap).join(", ") + more.replace("{n}", items.length - cap);
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + and + items[items.length - 1];
}
export function rankChangePhrase(d, phrases) {
  if (!isNum(d) || !phrases) return null;
  if (d === 0) return phrases.zero;
  const key = (d < 0 ? "negative" : "positive") + (Math.abs(d) === 1 ? "_one" : "_many");
  return phrases[key].replace("{n}", String(Math.abs(d)));
}
export function sentenceCase(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
