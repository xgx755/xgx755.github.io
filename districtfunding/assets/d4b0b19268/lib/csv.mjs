// CSV for any table (spec: units in headers, source and data-as-of date).
// Per copy-02 item 11, source and data-as-of are two columns on every row, so the file stays a plain
// table. Contract §5: whole dollars, per-resident values to cents; ASCII "-" for negatives.
const q = (s) => { s = String(s ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function cell(kind, v) {
  if (v === null || v === undefined || v === "") return "";
  if (kind === "usd") return String(Math.round(v));
  if (kind === "usd_pr") return v.toFixed(2);
  if (kind === "int" || kind === "rank") return String(Math.round(v));
  if (kind === "share") return String(v);
  if (kind === "list") return Array.isArray(v) ? v.join(" ") : String(v);
  return String(v);
}

// table: { columns: [{key, csv, kind}], rows: [{}], meta: { sourceLabel, asOfLabel, source, asOf } }
export function toCsv(table) {
  const m = table.meta;
  const lines = [[...table.columns.map((c) => c.csv), m.sourceLabel, m.asOfLabel].map(q).join(",")];
  for (const r of table.rows) lines.push([...table.columns.map((c) => cell(c.kind, r[c.key])), m.source, m.asOf].map(q).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n"; // BOM: Excel then reads UTF-8 (en dashes, U+2212)
}
