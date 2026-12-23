// Subway-style tree maps, after David Stern's University of Iowa Tractatus Map.
// Each level of the hierarchy turns a right angle: the main remarks run along a horizontal trunk,
// their comments drop vertically, comments on comments run horizontally again, and so on.
// Line colour encodes depth.
import { showTip, hideTip, tipFor, refLabel } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
const SX = 54;   // horizontal step
const SY = 24;   // vertical step
const WRAP = 12; // stations per horizontal row before wrapping
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function svg(tag, attrs = {}) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  return n;
}

/* ---------------- tree construction ---------------- */

function node(label, i = null, title = null) {
  return { label, i, title: title || label, kids: [] };
}

function tlpTree(A) {
  const root = node("");
  const byRef = new Map();
  for (const i of A.bySource.get("TLP")) {
    const p = A.P[i];
    byRef.set(p.r, node(p.r, i));
  }
  for (const i of A.bySource.get("TLP")) {
    const p = A.P[i];
    const n = byRef.get(p.r);
    const parent = p.p ? byRef.get(p.p) : root;
    (parent || root).kids.push(n);
  }
  return root;
}

function shortRef(p) {
  const r = p.r.split(",").slice(1).join(",") || p.r;
  return r.replace(/\[(\d+)\]$/, "·$1");
}

function sectionTree(A, key) {
  const root = node("");
  const chapters = new Map();
  for (const i of A.bySource.get(key)) {
    const p = A.P[i];
    const [ch, sec] = (p.h || "—").split(" · ");
    if (!chapters.has(ch)) {
      const c = node(trunc(ch, 22), null, ch);
      c.secs = new Map();
      chapters.set(ch, c);
      root.kids.push(c);
    }
    const c = chapters.get(ch);
    let host = c;
    if (sec) {
      if (!c.secs.has(sec)) {
        const s = node(trunc(sec, 18), null, sec);
        c.secs.set(sec, s);
        c.kids.push(s);
      }
      host = c.secs.get(sec);
    }
    host.kids.push(node(shortRef(p), i));
  }
  return root;
}

function dateTree(A, key) {
  const root = node("");
  const months = new Map();
  for (const i of A.bySource.get(key)) {
    const p = A.P[i];
    const t = p.t;
    const y = Math.floor(t), m = Math.min(11, Math.floor((t - y) * 12));
    const mk = `${y}-${m}`;
    if (!months.has(mk)) {
      const mn = node(`${MON[m]} ${y}`);
      mn.days = new Map();
      months.set(mk, mn);
      root.kids.push(mn);
    }
    const mn = months.get(mk);
    const dk = p.d || "undated";
    if (!mn.days.has(dk)) {
      const dn = node(dk.replace(/^c\. /, "").replace(/ \d{4}$/, ""), null, dk);
      mn.days.set(dk, dn);
      mn.kids.push(dn);
    }
    mn.days.get(dk).kids.push(node(shortRef(p), i));
  }
  // collapse months that hold a single date
  for (const mn of root.kids) if (mn.kids.length === 1) mn.kids = mn.kids[0].kids;
  // very long single-level runs: chunk to keep the map readable
  return root;
}

function trunc(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }

// Long undated or single-range texts (e.g. the Investigations typescript): trunk stations every
// CHUNK remarks, labelled by the published section number when there is one.
const CHUNK = 25;
function chunkTree(A, key) {
  const root = node("");
  const ids = A.bySource.get(key);
  for (let a = 0; a < ids.length; a += CHUNK) {
    const slice = ids.slice(a, a + CHUNK);
    const p0 = A.P[slice[0]], p1 = A.P[slice[slice.length - 1]];
    const lab = (p) => (p.u ? p.u.split(";")[0].replace(/ (\w+)$/, " §$1") : shortRef(p));
    const g = node(lab(p0), null, `${lab(p0)} – ${lab(p1)}`);
    for (const i of slice) {
      const p = A.P[i];
      g.kids.push(node(p.u ? "§" + p.u.split(";")[0].split(" ").pop() : shortRef(p), i));
    }
    root.kids.push(g);
  }
  return root;
}

export function treeFor(A, key) {
  if (key === "TLP") return tlpTree(A);
  const ids = A.bySource.get(key);
  const months = new Set(ids.map((i) => Math.floor(A.P[i].t * 12)));
  const withPub = ids.filter((i) => A.P[i].u).length;
  if (ids.length > 60 && (withPub > ids.length * 0.6 || months.size <= 2) && !ids.some((i) => A.P[i].h)) return chunkTree(A, key);
  const hasSections = A.bySource.get(key).filter((i) => A.P[i].h).length > A.bySource.get(key).length * 0.5;
  return hasSections ? sectionTree(A, key) : dateTree(A, key);
}

/* ---------------- layout ---------------- */

function measure(n, depth) {
  // depth: 0 = root, 1 = trunk stations, ...
  const vertical = depth % 2 === 1; // direction in which this node's children run
  n.depth = depth;
  n.vertical = vertical;
  if (!n.kids.length) { n.w = SX; n.h = SY; return; }
  for (const k of n.kids) measure(k, depth + 1);
  if (depth === 0) {
    n.w = n.kids.reduce((s, k) => s + Math.max(k.w, SX * 1.2), 0);
    n.h = Math.max(...n.kids.map((k) => k.h));
  } else if (vertical) {
    n.w = Math.max(SX, ...n.kids.map((k) => k.w));
    n.h = SY + n.kids.reduce((s, k) => s + k.h, 0);
  } else {
    // long horizontal runs wrap onto further rows, like lines of text
    n.rows = [];
    for (let a = 0; a < n.kids.length; a += WRAP) n.rows.push(n.kids.slice(a, a + WRAP));
    n.w = SX + Math.max(...n.rows.map((row) => row.reduce((s, k) => s + k.w, 0)));
    n.h = n.rows.reduce((s, row) => s + Math.max(SY, ...row.map((k) => k.h)), 0);
  }
}

function place(n, x, y) {
  n.x = x; n.y = y;
  if (!n.kids.length) return;
  if (n.depth === 0) {
    let cx = x;
    for (const k of n.kids) { place(k, cx, y); cx += Math.max(k.w, SX * 1.2); }
  } else if (n.vertical) {
    let cy = y + SY;
    for (const k of n.kids) { place(k, x, cy); cy += k.h; }
  } else {
    let cy = y;
    for (const row of n.rows) {
      let cx = x + SX;
      for (const k of row) { place(k, cx, cy); cx += k.w; }
      cy += Math.max(SY, ...row.map((k) => k.h));
    }
  }
}

/* ---------------- map view ---------------- */

export class TreeMap {
  constructor(host, ctx) {
    this.host = host;
    this.ctx = ctx;
    this.A = ctx.archive;
    this.k = 1; this.tx = 0; this.ty = 0;
    this.stations = new Map(); // passage index → circle
    this.bindPanZoom();
  }

  render(key) {
    this.key = key;
    const root = treeFor(this.A, key);
    measure(root, 0);
    place(root, 40, key === "TLP" ? 40 : 110);
    this.root = root;
    this.host.innerHTML = "";
    this.stations.clear();
    const s = svg("svg", { "aria-label": `Map of ${key}` });
    const g = svg("g");
    const gl = svg("g"), gs = svg("g"), gt = svg("g");
    g.append(gl, gs, gt);
    s.append(g);
    this.svg = s; this.g = g;
    this.lines = [];

    const colour = (d) => `var(--d${Math.min(d, 6)})`;
    const walk = (n) => {
      if (n.kids.length) {
        const last = n.kids[n.kids.length - 1];
        const first = n.depth === 0 ? n.kids[0] : n;
        const extra = n.depth === 0 ? SX * 0.8 : 0;
        const d = n.depth === 0 ? 1 : n.depth + 1;
        let path = `M${first.x} ${first.y} L${last.x + (n.vertical ? 0 : extra)} ${last.y + (n.vertical ? extra : 0)}`;
        if (n.rows && n.rows.length > 1) {
          // first row straight from the station; later rows elbow down from just after it
          const r0 = n.rows[0];
          path = `M${n.x} ${n.y} L${r0[r0.length - 1].x} ${n.y}`;
          const ex = n.x + SX * 0.5;
          for (const row of n.rows.slice(1)) {
            const ry = row[0].y;
            path += ` M${ex} ${n.y} L${ex} ${ry - 6} Q${ex} ${ry} ${ex + 6} ${ry} L${row[row.length - 1].x} ${ry}`;
          }
        }
        const line = svg("path", {
          class: "line",
          d: path,
          stroke: colour(d), "stroke-width": n.depth === 0 ? 5 : n.depth === 1 ? 3.6 : 2.6,
        });
        line._ids = collect(n);
        gl.append(line);
        this.lines.push(line);
        for (const k of n.kids) walk(k);
      }
      if (n.depth === 0) return;
      const main = n.depth === 1;
      const r = main ? 7 : n.i == null ? 4.8 : 4.2;
      const c = svg("circle", { class: "st", cx: n.x, cy: n.y, r, stroke: colour(n.depth) });
      if (n.i == null) c.setAttribute("stroke-dasharray", "2 1.6");
      c._node = n;
      gs.append(c);
      if (n.i != null) this.stations.set(n.i, c);
      c.addEventListener("pointerenter", (e) => {
        const html = n.i != null ? tipFor(this.A.P[n.i], this.A) : `<div class="meta"><span class="ref">${esc(n.title)}</span><span>${collect(n).length} remarks</span></div>`;
        showTip(e, html);
      });
      c.addEventListener("pointermove", (e) => showTip(e, document.getElementById("tooltip").innerHTML));
      c.addEventListener("pointerleave", hideTip);
      c.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.moved) return;
        if (n.i != null) this.ctx.onStation(n.i);
        else this.ctx.onGroup(n.title, collect(n));
      });
      // label
      const isTLP = this.key === "TLP";
      const lab = svg("text", { class: "lab" + (main ? " main" : ""), "font-size": main ? (isTLP ? 15 : 11) : 8.5 });
      lab.textContent = n.label;
      if (main && !isTLP) {
        lab.setAttribute("transform", `translate(${n.x - 2} ${n.y - 12}) rotate(-38)`);
      } else if (main) {
        lab.setAttribute("x", n.x - 4); lab.setAttribute("y", n.y - 12);
      } else if (n.parentVertical) {
        lab.setAttribute("x", n.x + 7); lab.setAttribute("y", n.y + 3);
      } else {
        lab.setAttribute("x", n.x - 3); lab.setAttribute("y", n.y - 7);
      }
      if (!main) lab.classList.add("minor");
      gt.append(lab);
    };
    const mark = (n) => { for (const k of n.kids) { k.parentVertical = n.vertical && n.depth > 0; mark(k); } };
    mark(root);
    walk(root);
    this.labels = gt;
    this.host.append(s);
    this.fit();
    this.applyHighlight();
  }

  /* ---- highlighting ---- */
  setHits(hits, active) { this.hits = hits; this.active = active; this.applyHighlight(); }

  applyHighlight() {
    if (!this.svg) return;
    const hits = this.hits || new Set();
    const active = this.active;
    let n = 0;
    for (const [i, c] of this.stations) {
      const h = active && hits.has(i);
      if (h) n++;
      c.classList.toggle("hit", h);
      c.classList.toggle("dim", active && !h);
    }
    for (const c of this.g.querySelectorAll("circle.st")) {
      if (c._node.i == null) {
        const any = active && collect(c._node).some((i) => hits.has(i));
        c.classList.toggle("dim", active && !any);
      }
    }
    for (const l of this.lines) l.classList.toggle("dim", active && !l._ids.some((i) => hits.has(i)));
    this.hitCount = n;
    this.ctx.onHitCount && this.ctx.onHitCount(n, this.stations.size);
  }

  select(i) {
    this.g.querySelectorAll(".sel, .rel").forEach((c) => c.classList.remove("sel", "rel"));
    const c = this.stations.get(i);
    if (!c) return;
    c.classList.add("sel");
    for (const j of this.A.P[i].m || []) this.stations.get(j)?.classList.add("rel");
  }

  focus(i) {
    const c = this.stations.get(i);
    if (!c) return;
    const n = c._node;
    const W = this.host.clientWidth, H = this.host.clientHeight;
    this.k = Math.max(this.k, 1.3);
    this.tx = W / 2 - n.x * this.k;
    this.ty = H / 2 - n.y * this.k;
    this.apply();
    this.select(i);
  }

  /* ---- pan & zoom ---- */
  apply() {
    if (!this.g) return;
    this.g.setAttribute("transform", `translate(${this.tx} ${this.ty}) scale(${this.k})`);
    // keep main-station labels legible at any zoom; hide minor labels when zoomed out
    const minorHidden = this.k < 0.55;
    if (this._minorHidden !== minorHidden) {
      this.labels.querySelectorAll(".minor").forEach((t) => (t.style.display = minorHidden ? "none" : ""));
      this._minorHidden = minorHidden;
    }
    const base = this.key === "TLP" ? 15 : 11;
    const fs = Math.min(base * 4, Math.max(base, (base * 0.9) / this.k));
    this.labels.querySelectorAll(".main").forEach((t) => t.setAttribute("font-size", fs));
  }

  fit() {
    const W = this.host.clientWidth || 800, H = this.host.clientHeight || 500;
    const w = this.root.w + 80, h = this.root.h + (this.key === "TLP" ? 80 : 150);
    this.k = Math.min(W / w, H / h, 1.6);
    if (this.k < 0.3) {
      // too big to see whole: fit the width (or a readable minimum) and start at the top
      this.k = Math.min(1, Math.max(W / w, 0.15));
      this.tx = w * this.k < W ? (W - w * this.k) / 2 : 0;
      this.ty = 10;
    } else {
      this.tx = (W - w * this.k) / 2;
      this.ty = Math.max(0, (H - h * this.k) / 2);
    }
    this.apply();
  }

  zoomBy(f, cx, cy) {
    const W = this.host.clientWidth, H = this.host.clientHeight;
    cx = cx ?? W / 2; cy = cy ?? H / 2;
    const k = Math.min(8, Math.max(0.05, this.k * f));
    this.tx = cx - ((cx - this.tx) * k) / this.k;
    this.ty = cy - ((cy - this.ty) * k) / this.k;
    this.k = k;
    this.apply();
  }

  bindPanZoom() {
    const h = this.host;
    const pts = new Map();
    let last = null, pinch = null;
    h.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = h.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        // trackpad pinch arrives as ctrl+wheel
        this.zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else {
        const f = e.deltaMode === 1 ? 16 : 1;
        this.tx -= e.deltaX * f; this.ty -= e.deltaY * f; this.apply();
      }
    }, { passive: false });
    h.addEventListener("dblclick", (e) => {
      const r = h.getBoundingClientRect();
      this.zoomBy(e.shiftKey ? 0.5 : 2, e.clientX - r.left, e.clientY - r.top);
    });
    h.addEventListener("pointerdown", (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.moved = false;
      if (pts.size === 1) last = { x: e.clientX, y: e.clientY };
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: this.k };
      }
    });
    h.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const r = h.getBoundingClientRect();
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoomBy((pinch.k * d) / pinch.d / this.k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        this.moved = true;
        return;
      }
      if (last) {
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) {
          if (!this.moved) { h.setPointerCapture(e.pointerId); h.classList.add("dragging"); hideTip(); }
          this.moved = true;
        }
        if (this.moved) { this.tx += dx; this.ty += dy; last = { x: e.clientX, y: e.clientY }; this.apply(); }
      }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (!pts.size) { last = null; h.classList.remove("dragging"); setTimeout(() => (this.moved = false), 0); }
    };
    h.addEventListener("pointerup", up);
    h.addEventListener("pointercancel", up);
  }
}

function collect(n, out = []) {
  if (n._all) return n._all;
  if (n.i != null) out.push(n.i);
  for (const k of n.kids) collect(k, out);
  n._all = out;
  return out;
}

function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

export function mapLegend(key) {
  const depths = key === "TLP"
    ? [["1–7", 1], ["n.m", 2], ["n.mm", 3], ["n.mmm", 4], ["deeper", 5]]
    : [["chapter / month", 1], ["section / date", 2], ["remark", 3]];
  return depths.map(([l, d]) => `<span style="--c: var(--d${d})"><i></i>${l}</span>`).join("") +
    `<span style="--c: var(--hit)"><b></b>matches search</span>`;
}
