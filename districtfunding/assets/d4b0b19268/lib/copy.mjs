// Copy layer. Every visible word comes from here (change request copy-01: no visible strings in JS).
// Sources, merged at build time into one flat dictionary (assets/copy.json):
//   copy/templates.json  -> "tpl.<id>", "ph.<placeholder>" (format), "fmt.*" (formatting rules)
//   copy/labels.json     -> "L.<path>" (flattened), plus the aliases below
//   copy/caveats.json    -> "caveat.<CODE>", "caveat.<CODE>.text", "caveat.<CODE>.anchor"
//   site/src/copy.placeholder.json -> bracketed stand-ins for keys the copy files do not have yet.
import { esc, sentenceCase } from "./format.mjs";

// UI key -> labels.json path. When the path exists, it wins over the placeholder.
export const ALIAS = {
  "site.name": "site.title", "ui.lines": "lines.toggle_label", "ui.measure": "controls.measure_picker",
  "ui.fy_filter": "controls.fy_filter", "ui.download_csv": "controls.download_csv", "ui.copy_link": "controls.copy_link",
  "ui.copied": "controls.link_copied", "ui.awards": "controls.view_awards", "ui.methods": "controls.view_methods",
  "ui.search_label": "controls.search_programs", "ui.privacy": "footer.privacy_line", "ui.neutrality": "site.neutrality_line",
  "ui.data_as_of": "data_as_of.format", "ui.skip": "a11y.skip_to_content", "ui.list_title": "views.unknown_slug.title",
  "ui.official_title_note": "programs.official_title_note", "ui.contracts_aln": "programs.contracts_aln_display",
  "map.alt": "a11y.map_alt", "unplaced.line": "unplaced.line", "unplaced.tag": "unplaced.tag",
};

function flatten(obj, pre, out) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, `${pre}${k}.`, out);
    else if (typeof v === "string") out[pre + k] = v;
  }
  return out;
}

export function mergeCopy({ placeholder, templates, labels, caveats }) {
  const out = { ...placeholder };
  if (labels) {
    flatten(labels, "L.", out);
    for (const [k, p] of Object.entries(ALIAS)) if (out["L." + p] != null) out[k] = out["L." + p];
    // labels.json sections whose keys mirror the UI keys one to one (copy editor's note in labels.ui._note).
    for (const sec of ["ui", "group", "changed", "map", "fmt"]) {
      for (const [k, v] of Object.entries(labels[sec] || {})) if (!k.startsWith("_") && typeof v === "string") out[`${sec}.${k}`] = v;
    }
    for (const v of ["headline", "changed", "trends", "split", "local", "programs", "methods"]) {
      if (out[`L.views.${v}.nav`]) out[`nav.${v}`] = out[`L.views.${v}.nav`];
    }
  }
  if (templates) {
    for (const [id, t] of Object.entries(templates.templates || {})) out[`tpl.${id}`] = typeof t === "string" ? t : t.text;
    for (const [name, p] of Object.entries(templates.placeholders || {})) out[`ph.${name}`] = p.format;
    const f = templates.formatting || {};
    if (f.null_value) out["fmt.null_value"] = f.null_value;
    if (f.zero_value) out["fmt.zero_value"] = f.zero_value;
    if (f.rank_change) {
      out["fmt.rank_change.tile_value"] = f.rank_change.tile_value;
      for (const [k, v] of Object.entries(f.rank_change.phrases || {})) out[`fmt.rank_change.${k}`] = v;
    }
  }
  if (caveats) {
    for (const [code, v] of Object.entries(caveats.codes || {})) {
      out[`caveat.${code}`] = v.tag; out[`caveat.${code}.text`] = v.sentence; if (v.methods) out[`caveat.${code}.anchor`] = v.methods;
    }
    if (caveats.codes) out["caveat._order"] = Object.keys(caveats.codes).join(",");
  }
  return out;
}

// Field values for t()/sentence(): string = plain text (escaped); {html} = trusted markup
// (e.g. a data-verbatim span); null/undefined = missing.
export const html = (h) => ({ html: h });
export const verbatim = (field, text) => (text == null ? null : { html: `<span data-verbatim="${field}">${esc(text)}</span>` });
const val = (v) => (v && typeof v === "object" && "html" in v ? v.html : esc(v));

export function createCopy(dict) {
  const raw = (id) => dict[id];
  // Labels: fills {name} where a field is given; unknown names are left as they are.
  function t(id, fields = {}) {
    const s = dict[id] ?? `[${id}]`;
    return esc(s).replace(/\{([a-z0-9_]+)\}/g, (m, k) => (k in fields && fields[k] != null ? val(fields[k]) : m));
  }
  const text = (id, fields = {}) => {
    const s = dict[id] ?? `[${id}]`;
    return s.replace(/\{([a-z0-9_]+)\}/g, (m, k) => (k in fields && fields[k] != null ? String(fields[k]) : m));
  };
  // Template sentences (copy/templates.json rules): any missing placeholder -> null_value;
  // first character upper-cased; no template yet -> visible stand-in "⟨id⟩ value · value".
  function sentence(id, fields) {
    const tpl = dict[`tpl.${id}`];
    if (tpl == null) return `⟨${esc(id)}⟩ ` + Object.values(fields).filter((v) => v != null).map(val).join(" · ");
    const names = [...tpl.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]);
    if (names.some((n) => fields[n] == null)) return esc(dict["fmt.null_value"] ?? "[null]");
    const out = esc(tpl).replace(/\{([a-z0-9_]+)\}/g, (m, k) => val(fields[k]));
    return out.startsWith("<") ? out : sentenceCase(out);
  }
  return { t, text, sentence, raw, dict, has: (id) => dict[id] != null };
}
