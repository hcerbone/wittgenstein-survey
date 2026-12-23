// Rendering of passage cards, the reading drawer and the tooltip.
import { fold } from "./glossary.js";

export const ERA_VARS = ["--e0", "--e1", "--e2", "--e3", "--e4"];

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "html") n.innerHTML = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "style") n.style.cssText = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}

/** Wrap words whose folded form starts with one of the matched terms in <mark>, touching text only. */
export function highlight(html, terms) {
  if (!terms || !terms.length) return html;
  const ts = [...new Set(terms.map(fold))].filter((t) => t.length > 1).sort((a, b) => b.length - a.length);
  if (!ts.length) return html;
  return html.split(/(<[^>]+>)/).map((part) => {
    if (part.startsWith("<")) return part;
    return part.replace(/[\p{L}\p{N}'’-]+/gu, (w) => {
      const f = fold(w);
      return ts.some((t) => f.startsWith(t) || (t.length > 4 && f.includes(t))) ? `<mark>${w}</mark>` : w;
    });
  }).join("");
}

export function refLabel(p) {
  return p.src.key === "TLP" ? `TLP ${p.r}` : p.r;
}

const CLAMP = 900;

/**
 * A passage card. ctx = { archive, terms, onConcept, onSource, onOpen, onMap, similar, depth }
 */
export function card(p, ctx) {
  const A = ctx.archive;
  const era = A.E[p.e];
  const li = el("li", { class: "card" + (ctx.similar ? " similar" : ""), "data-i": p.i });

  const meta = el("div", { class: "meta" },
    el("a", { class: "ref", href: `#/search?m=passage&q=${encodeURIComponent(refLabel(p))}`, title: "Go to this passage",
      onclick: (e) => { e.preventDefault(); ctx.onOpen(p.i); } }, refLabel(p)),
    el("button", { class: "src", title: "Filter by this source", onclick: () => ctx.onSource(p.src.key) }, p.src.short),
    p.u ? el("span", { class: "pub", title: "Section in the published edition" }, p.u) : null,
    p.d ? el("span", {}, p.d) : null,
    el("span", { class: "era", style: `--c: var(${ERA_VARS[p.e]})` }, el("i"), era.name),
    p.l !== "de" && p.src.key !== "TLP" ? el("span", {}, p.l.toUpperCase()) : null,
  );
  li.append(meta);
  if (p.h) li.append(el("div", { class: "section" }, p.h));

  const long = p.plain.length > CLAMP && !ctx.full;
  const de = el("div", { class: "text" + (long ? " clamp" : ""), lang: p.l, html: highlight(p.x, ctx.terms) });
  li.append(de);
  if (p.y) li.append(el("div", { class: "text en", lang: "en", html: highlight(p.y, ctx.terms) }));

  if (p.c.length) {
    li.append(el("div", { class: "tags" }, p.c.map((ci) =>
      el("button", { class: "tag", onclick: () => ctx.onConcept(ci) }, A.C[ci].name))));
  }

  const actions = el("div", { class: "actions" });
  const nest = el("div");
  if (long) {
    actions.append(el("button", { onclick: (e) => { de.classList.toggle("clamp"); e.target.textContent = de.classList.contains("clamp") ? "Show all" : "Show less"; } }, "Show all"));
  }
  if (p.m && p.m.length) {
    const b = el("button", { class: "more", "aria-expanded": "false" }, "More like this");
    b.addEventListener("click", () => toggleNest(b, nest, "more", p.m, "Related passages", ctx));
    actions.append(b);
  }
  if (p.v && p.v.length) {
    const b = el("button", { "aria-expanded": "false", title: "The same remark in other manuscripts or typescripts" }, `Versions · ${p.v.length}`);
    b.addEventListener("click", () => toggleNest(b, nest, "versions", p.v, "Other versions of this remark", ctx));
    actions.append(b);
  }
  actions.append(el("button", { onclick: () => ctx.onOpen(p.i) }, "Read in context"));
  if (ctx.onMap && ctx.mappable(p)) actions.append(el("button", { onclick: () => ctx.onMap(p.i) }, "On the map"));
  if (p.l === "de" && !p.y) {
    const txt = p.plain.slice(0, 1500);
    actions.append(el("a", { href: `https://www.deepl.com/translator#de/en/${encodeURIComponent(txt)}`, target: "_blank", rel: "noopener" }, "Translate ↗"));
  }
  if (p.f) actions.append(el("a", { href: `http://www.wittgensteinsource.org/${p.f}.jpg`, target: "_blank", rel: "noopener", title: "Facsimile page at Wittgenstein Source" }, "Facsimile ↗"));
  li.append(actions, nest);
  return li;
}

function toggleNest(btn, host, kind, ids, label, ctx) {
  const open = btn.getAttribute("aria-expanded") === "true";
  host.querySelectorAll(`[data-kind]`).forEach((n) => n.remove());
  btn.parentElement.querySelectorAll("button[aria-expanded]").forEach((b) => b.setAttribute("aria-expanded", "false"));
  if (open) return;
  btn.setAttribute("aria-expanded", "true");
  const wrap = el("div", { "data-kind": kind });
  wrap.append(el("div", { class: "nest-label" }, label));
  const ol = el("ol", { class: "nest" });
  for (const j of ids) ol.append(card(ctx.archive.P[j], { ...ctx, similar: false, terms: ctx.terms, depth: (ctx.depth || 0) + 1 }));
  wrap.append(ol);
  host.append(wrap);
}

/* ---------------- drawer ---------------- */

export function openDrawer(i, ctx) {
  const A = ctx.archive;
  const p = A.P[i];
  const body = document.getElementById("drawer-body");
  body.innerHTML = "";
  const list = A.bySource.get(p.src.key);
  const pos = list.indexOf(i);

  const nav = el("div", { class: "actions", style: "margin:0 0 1rem" },
    pos > 0 ? el("button", { onclick: () => openDrawer(list[pos - 1], ctx) }, "← Previous") : null,
    pos < list.length - 1 ? el("button", { onclick: () => openDrawer(list[pos + 1], ctx) }, "Next →") : null,
    el("span", { style: "color:var(--muted)" }, `${pos + 1} / ${list.length} in ${p.src.short}`),
  );
  body.append(el("h2", {}, p.src.title), nav);
  const ol = el("ol", { class: "results" });
  ol.append(card(p, { ...ctx, full: true }));
  body.append(ol);

  if (p.src.key === "TLP" && p.p) {
    const par = A.P[A.tlpIndex.get(p.p)];
    if (par) {
      body.append(el("div", { class: "nest-label" }, "Comments on"));
      body.append(el("ol", { class: "nest" }, card(par, ctx)));
    }
    const kids = A.bySource.get("TLP").filter((j) => A.P[j].p === p.r);
    if (kids.length) {
      body.append(el("div", { class: "nest-label" }, `Commented on by · ${kids.length}`));
      body.append(el("ol", { class: "nest" }, kids.map((j) => card(A.P[j], ctx))));
    }
  } else {
    const around = list.slice(Math.max(0, pos - 2), pos).concat(list.slice(pos + 1, pos + 3));
    if (around.length) {
      body.append(el("div", { class: "nest-label" }, "Nearby in the same source"));
      body.append(el("ol", { class: "nest" }, around.map((j) => card(A.P[j], ctx))));
    }
  }
  const d = document.getElementById("drawer");
  d.classList.add("open");
  d.setAttribute("aria-hidden", "false");
  d.scrollTop = 0;
  ctx.onDrawer && ctx.onDrawer(i);
}

export function openDrawerList(title, ids, ctx, hits) {
  const A = ctx.archive;
  const body = document.getElementById("drawer-body");
  body.innerHTML = "";
  body.append(el("h2", {}, title));
  body.append(el("div", { class: "status", style: "padding-top:.2rem" }, `${ids.length} passages` + (hits ? ` · ${hits.size ? [...ids].filter((i) => hits.has(i)).length + " match the search" : ""}` : "")));
  const sorted = hits && hits.size ? [...ids].sort((a, b) => (hits.has(b) - hits.has(a)) || a - b) : ids;
  const ol = el("ol", { class: "results" });
  let n = 0;
  const more = () => {
    for (const j of sorted.slice(n, n + 40)) ol.append(card(A.P[j], ctx));
    n += 40;
    btn.hidden = n >= sorted.length;
  };
  const btn = el("button", { class: "chip", style: "margin-top:1rem", onclick: more }, "Show more");
  body.append(ol, btn);
  more();
  const d = document.getElementById("drawer");
  d.classList.add("open");
  d.setAttribute("aria-hidden", "false");
  d.scrollTop = 0;
}

export function closeDrawer() {
  const d = document.getElementById("drawer");
  d.classList.remove("open");
  d.setAttribute("aria-hidden", "true");
}

/* ---------------- tooltip ---------------- */
const tip = () => document.getElementById("tooltip");
export function showTip(evt, html) {
  const t = tip();
  t.innerHTML = html;
  t.hidden = false;
  const pad = 14;
  const r = t.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - pad;
  t.style.left = x + "px";
  t.style.top = y + "px";
}
export function hideTip() { tip().hidden = true; }

export function tipFor(p, A) {
  const text = (p.y ? p.y : p.x).replace(/<[^>]+>/g, "");
  const short = text.length > 220 ? text.slice(0, 220) + "…" : text;
  return `<div class="meta"><span class="ref">${refLabel(p)}</span><span>${p.src.short}</span>${p.d ? `<span>${p.d}</span>` : ""}</div>${short.replace(/</g, "&lt;")}`;
}
