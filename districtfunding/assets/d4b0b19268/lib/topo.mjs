// TopoJSON (contract §7.7) -> inline SVG path data, at build time. No map code ships to the browser.
// Handles quantized or plain arcs; Polygon, MultiPolygon, LineString, MultiLineString, GeometryCollection.
// Projection: equirectangular scaled by cos(mid-latitude). At district scale this is visually
// indistinguishable from the conic equal-area the design suggests (map.md) and needs no dependency.
// Frame: bounding box of cd120 ∪ cd119 + 2% padding; viewBox 600 wide; coordinates rounded to
// 0.5 unit; rings simplified (Douglas-Peucker, 0.6 unit) to keep the SVG within the design budget.

function decodeArcs(topo) {
  const tr = topo.transform;
  return topo.arcs.map((arc) => {
    if (!tr) return arc.map((p) => [p[0], p[1]]);
    let x = 0, y = 0;
    return arc.map((p) => { x += p[0]; y += p[1]; return [x * tr.scale[0] + tr.translate[0], y * tr.scale[1] + tr.translate[1]]; });
  });
}
function line(arcs, idxs) {
  const pts = [];
  for (const i of idxs) {
    const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
    a.forEach((p, j) => { if (j > 0 || pts.length === 0) pts.push(p); });
  }
  return pts;
}
function geomLines(geom, arcs) {
  switch (geom.type) {
    case "Polygon": return geom.arcs.map((r) => line(arcs, r));
    case "MultiPolygon": return geom.arcs.flatMap((poly) => poly.map((r) => line(arcs, r)));
    case "LineString": return [line(arcs, geom.arcs)];
    case "MultiLineString": return geom.arcs.map((l) => line(arcs, l));
    case "GeometryCollection": return geom.geometries.flatMap((g) => geomLines(g, arcs));
    default: return [];
  }
}
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let idx = -1, dmax = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      const d = len ? Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
      if (d > dmax) { dmax = d; idx = i; }
    }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

export function topoToSvg(topo, { width = 600, maxAspect = 0.8, pad = 0.05, tol = 0.8 } = {}) {
  const arcs = decodeArcs(topo), o = topo.objects;
  const get = (name) => (o[name] ? geomLines(o[name], arcs) : []);
  const n120 = get("cd120"), n119 = get("cd119");
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of [...n120, ...n119].flat()) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180);
  const pw = (x1 - x0) * k, ph = y1 - y0;
  x0 -= (pw * pad) / k; x1 += (pw * pad) / k; y0 -= ph * pad; y1 += ph * pad;
  const W = width, H = Math.round(Math.min(W * maxAspect, (W * (y1 - y0)) / ((x1 - x0) * k)));
  const s = Math.min(W / ((x1 - x0) * k), H / (y1 - y0));
  // design pass 2: the drawing sits at the top left of its frame (one left edge for the page), inside the padding
  const ox = 0, oy = 0;
  const proj = ([x, y]) => [Math.round((x - x0) * k * s + ox), Math.round((y1 - y) * s + oy)]; // whole viewBox units (map.md)
  const ring = (r, close, t = tol) => {
    let pts = r.map(proj).filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
    if (pts.length > 4) { const mid = pts.length >> 1; pts = simplify(pts.slice(0, mid + 1), t).concat(simplify(pts.slice(mid), t).slice(1)); }
    if (pts.length < (close ? 3 : 2)) return "";
    // relative commands: short integers compress well
    let out = `M${pts[0][0]} ${pts[0][1]}l`;
    for (let i = 1; i < pts.length; i++) { const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1]; out += (i > 1 && dx >= 0 ? " " : "") + dx + (dy >= 0 ? " " : "") + dy; }
    return out + (close ? "z" : "");
  };
  const d = (rings, close, t) => rings.map((r) => ring(r, close, t)).join("");
  // county lines: closed polygons drawn as outlines; label anchors if the pipeline provides them (v1.2.0)
  const counties = o.counties && o.counties.type === "GeometryCollection" ? o.counties.geometries : [];
  const labels = counties.filter((g) => g.properties && Number.isFinite(g.properties.lx) && Number.isFinite(g.properties.ly))
    .map((g) => { const [x, y] = proj([g.properties.lx, g.properties.ly]); return { fips: String(g.id ?? g.properties.fips), name: g.properties.name, x, y }; });
  // a tall district is drawn in a narrower frame (no empty band beside it); CSS caps the height and aligns it left
  return { width: Math.min(W, Math.ceil((x1 - x0) * k * s)), height: H, dState: d(get("state"), true), dCounties: d(get("counties"), true, tol * 3) /* decorative: coarser */,
           d120: d(n120, true), d119: d(n119, true),
           labels, placeholder: !!topo.placeholder };
}

// Greedy label placement (map.md): in the given order, try the anchor then four offsets; drop on overlap.
export function placeLabels(items, { fontSize = 24, w = 600, h = 460 } = {}) {
  const boxes = [], out = [];
  for (const it of items) {
    const tw = it.name.length * fontSize * 0.56, th = fontSize;
    for (const [dx, dy] of [[0, 0], [8, 8], [-8, -8], [8, -8], [-8, 8]]) {
      const x = it.x + dx, y = it.y + dy;
      const b = [x - tw / 2, y - th * 0.8, x + tw / 2, y + th * 0.25];
      if (b[0] < 0 || b[2] > w || b[1] < 0 || b[3] > h) continue;
      if (boxes.some((q) => !(b[2] < q[0] || b[0] > q[2] || b[3] < q[1] || b[1] > q[3]))) continue;
      boxes.push(b); out.push({ ...it, x, y }); break;
    }
  }
  return out;
}
