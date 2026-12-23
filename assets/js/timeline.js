// The whole archive on one time axis, drawn as a subway map: each source (or each concept)
// is a line, and each station is a month of writing, sized by how many remarks it holds.
// When a search is active, the filled core of each station shows how many of them match.
import { showTip, hideTip, ERA_VARS } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  return n;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Piecewise time axis: compress the years Wittgenstein spent away from philosophy.
const SEGMENTS_EARLY_ONLY = [
  { from: 1913.5, to: 1922.0, w: 0.2 },
  { from: 1922.0, to: 1929.6, w: 0.05, gap: "1922–29 · teaching, architecture" },
  { from: 1929.6, to: 1937.5, w: 0.63 },
  { from: 1937.5, to: 1951.5, w: 0.12 },
];
// with the late writings present, give 1937–51 room of its own
const SEGMENTS_ALL = [
  { from: 1913.5, to: 1922.0, w: 0.14 },
  { from: 1922.0, to: 1929.6, w: 0.04, gap: "1922–29 · teaching, architecture" },
  { from: 1929.6, to: 1937.5, w: 0.44 },
  { from: 1937.5, to: 1951.5, w: 0.38 },
];
let SEGMENTS = SEGMENTS_EARLY_ONLY;

export class Timeline {
  constructor(host, ctx) {
    this.host = host;
    this.ctx = ctx;
    this.A = ctx.archive;
    this.mode = "sources";
    SEGMENTS = this.A.E[4] && !this.A.E[4].empty ? SEGMENTS_ALL : SEGMENTS_EARLY_ONLY;
    new ResizeObserver(() => this.svg && this.host.offsetParent && this.render()).observe(host);
  }

  x(t) {
    let acc = 0;
    for (const s of SEGMENTS) {
      if (t <= s.to) return this.left + (acc + ((Math.max(t, s.from) - s.from) / (s.to - s.from)) * s.w) * this.width;
      acc += s.w;
    }
    return this.left + this.width;
  }

  rows() {
    const A = this.A;
    if (this.mode === "sources") {
      return A.S.map((s) => ({
        key: s.key, label: s.short, era: A.P[A.bySource.get(s.key)[0]].e,
        ids: A.bySource.get(s.key), bin: 1 / 12,
      }));
    }
    const byC = A.C.map(() => []);
    A.P.forEach((p) => p.c.forEach((ci) => byC[ci].push(p.i)));
    return A.C.map((c, ci) => ({ key: ci, label: c.name, ids: byC[ci], bin: 1 / 4, concept: true }))
      .sort((a, b) => b.ids.length - a.ids.length);
  }

  render() {
    const W = Math.max(this.host.clientWidth, 640);
    const narrow = W < 760;
    this.left = narrow ? 120 : 200;
    this.width = W - this.left - 24;
    const rows = this.rows();
    const RH = this.mode === "sources" ? 30 : 26;
    const top = 54;
    const H = top + rows.length * RH + 30;
    this.host.innerHTML = "";
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, style: `height:${H}px` });
    this.svg = s;

    // era bands
    for (const [ei, e] of this.A.E.entries()) {
      const x0 = this.x(e.from), x1 = this.x(e.to);
      s.append(svg("rect", { class: "era-band", x: x0, y: 18, width: x1 - x0, height: H - 18, fill: `var(${ERA_VARS[ei]})` }));
      const lab = svg("text", { class: "era-label", x: x0 + 4, y: 12, fill: `var(${ERA_VARS[ei]})` });
      lab.textContent = e.name;
      const span = svg("text", { class: "era-label", x: x0 + 4, y: 24, fill: `var(${ERA_VARS[ei]})`, opacity: 0.7 });
      span.textContent = e.span;
      s.append(lab, span);
    }
    // axis
    const ax = svg("g", { class: "axis" });
    const years = SEGMENTS === SEGMENTS_ALL
      ? [1914, 1918, 1930, 1932, 1934, 1936, 1938, 1940, 1942, 1944, 1946, 1948, 1950]
      : [1914, 1916, 1918, 1920, 1930, 1931, 1932, 1933, 1934, 1935, 1936, 1937, 1940, 1945, 1950];
    for (const y of years) {
      const x = this.x(y);
      ax.append(svg("line", { x1: x, x2: x, y1: 30, y2: H - 18 }));
      const t = svg("text", { x: x + 3, y: 42 });
      t.textContent = narrow && (y % 2) && y > 1929 && y < 1938 ? "" : `${y}`;
      ax.append(t);
    }
    const gap = SEGMENTS[1];
    const gx = (this.x(gap.from) + this.x(gap.to)) / 2;
    const gt = svg("text", { x: gx, y: H - 6, "text-anchor": "middle" });
    gt.textContent = "⋯";
    ax.append(gt);
    s.append(ax);

    const late = this.A.E[4];
    const lt = svg("text", { class: "era-label", x: (this.x(late.from) + this.x(late.to)) / 2, y: top + 20, "text-anchor": "middle", fill: "var(--muted)" });
    lt.textContent = "not yet included";
    if (late.empty) s.append(lt);

    const hits = this.hits || new Set();
    const active = this.active;
    const maxCount = this.mode === "sources" ? 140 : 320;
    rows.forEach((row, ri) => {
      const y = top + ri * RH + RH / 2;
      const colour = row.concept ? `var(--d${(ri % 5) + 1})` : `var(${ERA_VARS[row.era]})`;
      // bins
      const bins = new Map();
      for (const i of row.ids) {
        const t = this.A.P[i].t;
        const b = Math.floor(t / row.bin);
        if (!bins.has(b)) bins.set(b, []);
        bins.get(b).push(i);
      }
      const keys = [...bins.keys()].sort((a, b) => a - b);
      const xs = keys.map((b) => this.x((b + 0.5) * row.bin));
      const rowHits = active ? row.ids.filter((i) => hits.has(i)).length : 0;
      const label = svg("text", { class: "row-label", x: this.left - 12, y: y + 4, "text-anchor": "end" });
      label.textContent = row.label;
      label.addEventListener("click", () => this.ctx.onRow(row));
      label.addEventListener("pointerenter", (e) => showTip(e, `<div class="meta"><span class="ref">${row.label}</span><span>${row.ids.length} passages</span>${active ? `<span>${rowHits} match</span>` : ""}</div>${row.concept ? "Click to filter by this concept" : "Click to filter by this source"}`));
      label.addEventListener("pointerleave", hideTip);
      s.append(label);
      if (active && rowHits === 0) label.classList.add("dim");

      // the line: break where there is a long silence
      let d = "";
      xs.forEach((x, k) => {
        const jump = k === 0 || (keys[k] - keys[k - 1]) * row.bin > 1.2;
        d += `${jump ? "M" : "L"}${x} ${y}`;
      });
      if (xs.length === 1) d = `M${xs[0] - 5} ${y}L${xs[0] + 5} ${y}`;
      s.append(svg("path", { class: "line" + (active && !rowHits ? " dim" : ""), d, stroke: colour, "stroke-width": 3 }));

      keys.forEach((b, k) => {
        const ids = bins.get(b);
        const r = 2.5 + Math.sqrt(ids.length / maxCount) * (RH * 0.42);
        const nh = active ? ids.filter((i) => hits.has(i)).length : 0;
        const g = svg("g", { class: "bubble" });
        const c = svg("circle", { cx: xs[k], cy: y, r: Math.min(r, RH * 0.48), fill: "var(--station)", stroke: colour, "stroke-width": 1.5 });
        if (active && !nh) c.setAttribute("opacity", ".25");
        g.append(c);
        if (nh) {
          const rr = Math.max(1.8, Math.min(r, RH * 0.48) * Math.sqrt(nh / ids.length));
          g.append(svg("circle", { cx: xs[k], cy: y, r: rr, fill: "var(--hit)", "pointer-events": "none" }));
        }
        const t0 = b * row.bin;
        const when = row.bin < 0.2 ? `${MON[Math.round((t0 - Math.floor(t0)) * 12) % 12]} ${Math.floor(t0 + 1e-6)}` : `Q${Math.round((t0 - Math.floor(t0)) * 4) % 4 + 1} ${Math.floor(t0 + 1e-6)}`;
        g.addEventListener("pointerenter", (e) => showTip(e, `<div class="meta"><span class="ref">${row.label}</span><span>${when}</span></div>${ids.length} passages${active ? ` · <b style="color:var(--hit)">${nh} match</b>` : ""}`));
        g.addEventListener("pointermove", (e) => showTip(e, document.getElementById("tooltip").innerHTML));
        g.addEventListener("pointerleave", hideTip);
        g.addEventListener("click", () => this.ctx.onBin(`${row.label} · ${when}`, ids));
        s.append(g);
      });
    });
    this.host.append(s);
  }

  setMode(m) { this.mode = m; this.render(); }
  setHits(hits, active) { this.hits = hits; this.active = active; if (this.host.offsetParent) this.render(); else this.stale = true; }
}
