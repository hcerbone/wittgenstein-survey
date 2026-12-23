import { Archive, fuzzyLabel } from "./search.js";
import { card, el, openDrawer, openDrawerList, closeDrawer, refLabel, ERA_VARS } from "./ui.js";
import { TreeMap, mapLegend } from "./map.js";
import { Timeline } from "./timeline.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const state = {
  view: "search",
  mode: "text",
  q: "",
  eras: new Set(),
  concepts: new Set(),
  sources: new Set(),
  similar: false,
  cross: true,
  mapSrc: "TLP",
  lines: "sources",
};

let A, results = [], hits = new Set(), active = false, terms = [], rendered = 0;
let treemap, timeline, indexReady = false;

/* ------------------------------------------------------------------ boot */

async function boot() {
  // A local build with the late writings (git-ignored) takes precedence when present.
  // Only probed when served from this machine, so a published copy never looks for it.
  const isLocal = ["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname);
  let res = isLocal ? await fetch("data/archive.local.json").catch(() => null) : null;
  if (!res || !res.ok) res = await fetch("data/archive.json");
  A = new Archive(await res.json());
  readHash();
  buildChrome();
  treemap = new TreeMap($("#map-canvas"), ctx());
  timeline = new Timeline($("#tl-canvas"), ctx());
  $("#loading").classList.add("done");
  setTimeout(() => $("#loading").remove(), 400);
  // indexing takes a moment; let the page paint first
  setTimeout(() => {
    A.buildIndex();
    indexReady = true;
    update();
  }, 30);
  route();
}

function ctx() {
  return {
    archive: A,
    terms,
    onConcept: (ci) => { state.concepts.add(ci); state.q = state.mode === "concept" ? "" : state.q; setQ(); update(); closeDrawer(); showView("search"); },
    onSource: (key) => { state.sources.add(key); update(); closeDrawer(); showView("search"); },
    onOpen: (i) => openDrawer(i, { ...ctx(), onDrawer: (j) => { if (state.view === "map") treemap.select(j); } }),
    onMap: (i) => goMap(i),
    mappable: () => true,
    onStation: (i) => { treemap.select(i); openDrawer(i, { ...ctx(), onDrawer: (j) => treemap.select(j) }); },
    onGroup: (title, ids) => openDrawerList(title, ids, ctx(), active ? hits : null),
    onBin: (title, ids) => openDrawerList(title, ids, ctx(), active ? hits : null),
    onRow: (row) => {
      if (row.concept) state.concepts.add(row.key); else state.sources.add(row.key);
      update();
    },
    onHitCount: (n, total) => {
      $("#map-hint").textContent = active
        ? `${n} of ${total} remarks on this map match · drag to pan · pinch or ⌘-scroll to zoom · click a station to read`
        : `${total} remarks · drag to pan · pinch or ⌘-scroll to zoom · double-click to zoom in · click a station to read`;
    },
  };
}

/* ------------------------------------------------------------------ chrome */

function buildChrome() {
  // era chips
  const ec = $("#era-chips");
  A.E.forEach((e, ei) => {
    const b = el("button", { class: "chip", "aria-pressed": state.eras.has(ei) ? "true" : "false", disabled: e.empty || null, title: `${e.span} — ${e.blurb}${e.empty ? " Not included: these transcriptions are not openly licensed." : ""}`, style: `--c: var(${ERA_VARS[ei]})` },
      el("i"), e.name, el("span", { class: "ct" }, e.empty ? "—" : e.count.toLocaleString()));
    b.addEventListener("click", () => {
      state.eras.has(ei) ? state.eras.delete(ei) : state.eras.add(ei);
      b.setAttribute("aria-pressed", state.eras.has(ei));
      update();
    });
    ec.append(b);
  });

  // modes
  $$(".querybar .modes button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  setMode(state.mode, true);

  const q = $("#q");
  q.value = state.q;
  let t;
  q.addEventListener("input", () => {
    state.q = q.value;
    renderSuggest();
    clearTimeout(t);
    t = setTimeout(update, state.mode === "text" ? 160 : 60);
  });
  q.addEventListener("focus", renderSuggest);
  q.addEventListener("blur", () => setTimeout(() => ($("#suggest").hidden = true), 150));
  q.addEventListener("keydown", suggestKeys);
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== q && !/input|select|textarea/i.test(document.activeElement.tagName)) {
      e.preventDefault(); q.focus(); q.select();
    }
    if (e.key === "Escape") closeDrawer();
  });

  $("#expand-similar").checked = state.similar;
  $("#expand-similar").addEventListener("change", (e) => { state.similar = e.target.checked; update(); });
  $("#cross-lang").checked = state.cross;
  $("#cross-lang").addEventListener("change", (e) => { state.cross = e.target.checked; update(); });
  $("#drawer-close").addEventListener("click", closeDrawer);

  // map
  const sel = $("#map-source");
  const first = ["TLP", "Ts-227a", "Ts-213", "Ts-212", "Ts-310", "Ms-175"].filter((k) => A.bySource.has(k));
  const order = [...first, ...A.S.map((s) => s.key).filter((k) => !first.includes(k))];
  for (const k of order) {
    const s = A.S.find((x) => x.key === k);
    sel.append(el("option", { value: k }, `${s.title}${k !== "TLP" ? ` (${k})` : ""} · ${s.count}`));
  }
  sel.value = state.mapSrc;
  sel.addEventListener("change", () => { state.mapSrc = sel.value; drawMap(); writeHash(); });
  $$(".zoom button").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.zoom === "fit") treemap.fit(); else treemap.zoomBy(b.dataset.zoom === "in" ? 1.4 : 1 / 1.4);
  }));

  // timeline
  $$("[data-lines]").forEach((b) => b.addEventListener("click", () => {
    state.lines = b.dataset.lines;
    $$("[data-lines]").forEach((x) => x.setAttribute("aria-selected", x === b));
    timeline.setMode(state.lines);
    writeHash();
  }));
  $$("[data-lines]").forEach((x) => x.setAttribute("aria-selected", x.dataset.lines === state.lines));

  // infinite scroll
  new IntersectionObserver((es) => { if (es[0].isIntersecting) renderMore(); }, { rootMargin: "800px" }).observe($("#sentinel"));

  // view links keep the current query in the URL
  $$("a[data-view], .mark").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    showView(a.dataset.view || "search");
  }));
  window.addEventListener("hashchange", () => { readHash(); syncControls(); route(); update(); });
  buildAbout();
}

function setMode(m, quiet) {
  state.mode = m;
  $$(".querybar .modes button").forEach((b) => b.setAttribute("aria-selected", b.dataset.mode === m));
  const ph = {
    text: "Search words, in German or English — fuzzy",
    passage: "A reference: 4.0312 · Ts-213,12r · Brown Book",
    concept: "A concept: meaning, rules, Bild, colour…",
  }[m];
  $("#q").placeholder = ph;
  if (!quiet) { renderSuggest(); update(); $("#q").focus(); }
}

function setQ() { $("#q").value = state.q; }

function syncControls() {
  setQ();
  setMode(state.mode, true);
  $$("#era-chips .chip").forEach((b, ei) => b.setAttribute("aria-pressed", state.eras.has(ei)));
  $("#expand-similar").checked = state.similar;
  $("#cross-lang").checked = state.cross;
  $("#map-source").value = state.mapSrc;
}

/* ------------------------------------------------------------------ suggestions */

let sugIdx = -1, sugItems = [];

function renderSuggest() {
  const box = $("#suggest");
  const q = state.q.trim();
  sugItems = [];
  if (state.mode === "concept") {
    sugItems = A.matchConcepts(q).filter((x) => !state.concepts.has(x.ci)).slice(0, 12).map(({ ci }) => ({
      k: "concept", v: A.C[ci].name, n: A.C[ci].count, act: () => { state.concepts.add(ci); state.q = ""; setQ(); update(); renderSuggest(); },
    }));
  } else if (state.mode === "passage" && q) {
    const srcs = A.S.map((s) => ({ s, sc: Math.min(fuzzyLabel(q, s.short), fuzzyLabel(q, s.title), fuzzyLabel(q, s.key)) }))
      .filter((x) => x.sc < Infinity).sort((a, b) => a.sc - b.sc).slice(0, 4);
    sugItems = srcs.map(({ s }) => ({ k: s.key, v: s.title, n: s.count, act: () => { state.sources.add(s.key); state.q = ""; setQ(); update(); } }));
    for (const r of A.searchPassage(q).slice(0, 8)) {
      const p = A.P[r.i];
      sugItems.push({ k: refLabel(p), v: (p.y || p.x).replace(/<[^>]+>/g, "").slice(0, 120), act: () => openDrawer(p.i, ctx()) });
    }
  } else if (state.mode === "text" && q.length > 2) {
    // offer concepts that match what's being typed
    sugItems = A.matchConcepts(q).filter((x) => x.sc <= 2 && !state.concepts.has(x.ci)).slice(0, 3).map(({ ci }) => ({
      k: "concept", v: A.C[ci].name, n: A.C[ci].count, act: () => { state.concepts.add(ci); state.q = ""; setQ(); update(); },
    }));
  }
  box.innerHTML = "";
  sugIdx = -1;
  if (!sugItems.length || document.activeElement !== $("#q")) { box.hidden = true; return; }
  for (const [k, it] of sugItems.entries()) {
    box.append(el("button", { onmousedown: (e) => { e.preventDefault(); it.act(); box.hidden = true; }, "data-k": k },
      el("span", { class: "k" }, it.k), el("span", { class: "v" }, it.v), it.n != null ? el("span", { class: "n" }, it.n.toLocaleString()) : null));
  }
  box.hidden = false;
}

function suggestKeys(e) {
  const box = $("#suggest");
  if (box.hidden || !sugItems.length) { if (e.key === "Enter") update(); return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    sugIdx = (sugIdx + (e.key === "ArrowDown" ? 1 : -1) + sugItems.length) % sugItems.length;
    [...box.children].forEach((b, k) => b.classList.toggle("on", k === sugIdx));
  } else if (e.key === "Enter") {
    const it = sugItems[sugIdx >= 0 ? sugIdx : state.mode === "concept" ? 0 : -1];
    if (it) { e.preventDefault(); it.act(); box.hidden = true; }
  } else if (e.key === "Escape") box.hidden = true;
}

/* ------------------------------------------------------------------ search */

function passesFilters(p) {
  if (state.eras.size && !state.eras.has(p.e)) return false;
  if (state.sources.size && !state.sources.has(p.src.key)) return false;
  for (const ci of state.concepts) if (!p.c.includes(ci)) return false;
  return true;
}

function compute() {
  const q = state.q.trim();
  terms = [];
  let base;
  if (q && state.mode === "text") {
    if (!indexReady) return { pending: true };
    base = A.searchText(q, { crossLang: state.cross });
    terms = [...new Set(base.slice(0, 200).flatMap((r) => r.terms))];
  } else if (q && state.mode === "passage") {
    base = A.searchPassage(q);
  } else {
    base = A.P.map((p) => ({ i: p.i, score: 0 }));
    if (state.concepts.size) {
      const cs = [...state.concepts];
      base.forEach((r) => { const p = A.P[r.i]; r.score = -cs.reduce((s, ci) => s + Math.max(0, p.c.indexOf(ci)), 0); });
      base.sort((a, b) => b.score - a.score || A.P[a.i].t - A.P[b.i].t);
    } else {
      base.sort((a, b) => A.P[a.i].t - A.P[b.i].t || a.i - b.i);
    }
  }
  let out = base.filter((r) => passesFilters(A.P[r.i]));
  active = !!(q && state.mode !== "concept") || state.eras.size > 0 || state.concepts.size > 0 || state.sources.size > 0;
  if (state.similar && active) {
    const have = new Set(out.map((r) => r.i));
    const expanded = [];
    out.forEach((r, k) => {
      expanded.push(r);
      if (k < 30) {
        let added = 0;
        for (const j of A.P[r.i].m) {
          if (added >= 3) break;
          if (have.has(j)) continue;
          have.add(j);
          expanded.push({ i: j, similar: true, from: r.i });
          added++;
        }
      }
    });
    out = expanded;
  }
  hits = new Set(out.map((r) => r.i));
  return { list: out };
}

function update() {
  if (!A) return;
  const r = compute();
  if (r.pending) { $("#status").textContent = "Indexing…"; return; }
  results = r.list;
  renderResults();
  treemap && treemap.setHits(hits, active);
  timeline && timeline.setHits(hits, active);
  renderActive();
  writeHash();
}

function renderActive() {
  const box = $("#active-filters");
  box.innerHTML = "";
  for (const ci of state.concepts) {
    box.append(el("button", { class: "chip", title: "Remove", onclick: () => { state.concepts.delete(ci); update(); renderSuggest(); } }, `# ${A.C[ci].name}`, el("b", {}, "×")));
  }
  for (const k of state.sources) {
    const s = A.S.find((x) => x.key === k);
    box.append(el("button", { class: "chip", title: "Remove", onclick: () => { state.sources.delete(k); update(); } }, s.short, el("b", {}, "×")));
  }
}

function renderResults() {
  const ol = $("#results");
  ol.innerHTML = "";
  rendered = 0;
  const q = state.q.trim();
  const n = results.filter((r) => !r.similar).length;
  const ns = results.length - n;
  const bits = [];
  if (q && state.mode !== "concept") bits.push(`${state.mode === "passage" ? "reference" : "words"} “${esc(q)}”`);
  if (state.eras.size) bits.push([...state.eras].map((e) => A.E[e].name).join(" + "));
  if (!active) bits.push("everything, in chronological order");
  $("#status").innerHTML = `<em>${n.toLocaleString()}</em> passage${n === 1 ? "" : "s"}${ns ? ` + <em>${ns}</em> similar` : ""} · ${bits.join(" · ")}`;
  if (!active) ol.append(intro());
  if (!results.length) {
    ol.append(el("li", { class: "empty" }, state.mode === "passage" ? "No passage with that reference. Try 4.0312, Ts-213,12r, or a title like Brown Book." : "Nothing found. Try fewer words, the other language, or turn off an era."));
    return;
  }
  renderMore();
}

function renderMore() {
  const ol = $("#results");
  if (rendered >= results.length || state.view !== "search") return;
  const c = { ...ctx(), terms };
  const frag = document.createDocumentFragment();
  for (const r of results.slice(rendered, rendered + 30)) frag.append(card(A.P[r.i], { ...c, similar: r.similar }));
  rendered += 30;
  ol.append(frag);
}

function intro() {
  const tries = [
    ["words", "Bedeutung Gebrauch"], ["words", "language-game"], ["words", "\"die Welt ist\""],
    ["passage", "4.0312"], A.data.meta.local ? ["passage", "PI 43"] : ["passage", "Brown Book"], ["concept", "rules"],
  ];
  return el("li", { class: "intro" },
    el("p", {}, `${A.P.length.toLocaleString()} remarks, from the Notes on Logic (1913) through the Tractatus and the Big Typescript to ${A.data.meta.local ? "the Investigations and On Certainty (1951)" : "the Brown Book (1936)"}. Search in either language; misspellings are forgiven. Every passage can open onto the passages most like it.`),
    el("div", { class: "try" }, "Try", tries.map(([m, q]) => el("button", {
      onclick: () => {
        if (m === "concept") { setMode("concept", true); const ci = A.C.findIndex((c) => c.id === q); state.concepts.add(ci); state.q = ""; }
        else { setMode(m === "words" ? "text" : m, true); state.q = q; }
        setQ(); update();
      },
    }, q))));
}

/* ------------------------------------------------------------------ views */

function showView(v) {
  if (location.hash.split("?")[0] !== `#/${v}`) {
    state.view = v;
    writeHash(true);
  }
  route();
}

function route() {
  const v = state.view;
  $$(".view").forEach((s) => (s.hidden = s.id !== `view-${v}`));
  $$(".views a").forEach((a) => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("#querybar").hidden = v === "about";
  if (v === "map") drawMap();
  if (v === "timeline") { timeline.mode = state.lines; timeline.render(); $("#tl-hint").textContent = "Each station is a month (sources) or quarter (concepts) of writing, sized by number of remarks; the filled core shows how many match your search. Click a station to read it, a line's name to filter by it."; }
  if (v === "search" && rendered === 0) renderMore();
}

function drawMap() {
  if (treemap.key !== state.mapSrc) treemap.render(state.mapSrc);
  $("#map-legend").innerHTML = mapLegend(state.mapSrc);
  treemap.setHits(hits, active);
}

function goMap(i) {
  const p = A.P[i];
  state.mapSrc = p.src.key;
  $("#map-source").value = p.src.key;
  closeDrawer();
  showView("map");
  requestAnimationFrame(() => treemap.focus(i));
}

/* ------------------------------------------------------------------ url state */

function writeHash(push) {
  const ps = new URLSearchParams();
  if (state.q) ps.set("q", state.q);
  if (state.mode !== "text") ps.set("m", state.mode);
  if (state.eras.size) ps.set("era", [...state.eras].map((e) => A.E[e].id).join(","));
  if (state.concepts.size) ps.set("c", [...state.concepts].map((c) => A.C[c].id).join(","));
  if (state.sources.size) ps.set("s", [...state.sources].join(","));
  if (state.similar) ps.set("sim", "1");
  if (!state.cross) ps.set("x", "0");
  if (state.view === "map" && state.mapSrc !== "TLP") ps.set("src", state.mapSrc);
  if (state.view === "timeline" && state.lines !== "sources") ps.set("lines", state.lines);
  const qs = ps.toString();
  const h = `#/${state.view}${qs ? "?" + qs : ""}`;
  if (h === location.hash) return;
  if (push) location.hash = h;
  else history.replaceState(null, "", h);
}

function readHash() {
  const [path, qs] = location.hash.replace(/^#\/?/, "").split("?");
  state.view = ["search", "map", "timeline", "about"].includes(path) ? path : "search";
  const ps = new URLSearchParams(qs || "");
  state.q = ps.get("q") || "";
  state.mode = ["text", "passage", "concept"].includes(ps.get("m")) ? ps.get("m") : "text";
  state.eras = new Set((ps.get("era") || "").split(",").map((id) => A.E.findIndex((e) => e.id === id)).filter((x) => x >= 0));
  state.concepts = new Set((ps.get("c") || "").split(",").map((id) => A.C.findIndex((c) => c.id === id)).filter((x) => x >= 0));
  state.sources = new Set((ps.get("s") || "").split(",").filter((k) => A.bySource.has(k)));
  state.similar = ps.get("sim") === "1";
  state.cross = ps.get("x") !== "0";
  if (ps.get("src") && A.bySource.has(ps.get("src"))) state.mapSrc = ps.get("src");
  else if (state.view === "map") state.mapSrc = state.mapSrc || "TLP";
  if (ps.get("lines")) state.lines = ps.get("lines") === "concepts" ? "concepts" : "sources";
}

/* ------------------------------------------------------------------ about */

function buildAbout() {
  const v = $("#view-about");
  const rows = A.S.map((s) => `<tr><td class="src-key">${s.key}</td><td>${s.title}</td><td>${s.kind}</td><td>${yr(s.years[0])}${yr(s.years[1]) !== yr(s.years[0]) ? "–" + yr(s.years[1]) : ""}</td><td class="num">${s.count}</td></tr>`).join("");
  const eras = A.E.map((e, ei) => `<tr><td><span class="chip" style="--c:var(${ERA_VARS[ei]})"><i></i>${e.name}</span></td><td>${e.span}</td><td>${e.blurb}</td><td class="num">${e.empty ? "—" : e.count}</td></tr>`).join("");
  v.innerHTML = `
    <h2>About this survey</h2>
    <p>Wittgenstein left behind some 20,000 pages of notebooks, manuscripts and typescripts. This site is a way of looking across part of them at once: to find a remark by its words or its number, to see where in his life an idea appears and comes back, and to move from one remark to the others most like it.</p>
    <h3>How it works</h3>
    <p><b>Words</b> search is fuzzy: misspellings and partial words still match, and German endings are folded. With <i>both languages</i> on, common terms are also looked up in translation, so <i>meaning</i> finds <i>Bedeutung</i>. Put a phrase in quotation marks to require it exactly. <b>Passage</b> search takes Tractatus numbers (<i>4.0312</i>, or <i>4.0</i> for the whole branch), Nachlass sigla (<i>Ts-213,12r</i>) or titles. <b>Concept</b> search uses a hand-made bilingual lexicon of ${A.C.length} recurring themes to tag every remark.</p>
    <p><b>More like this</b> lists the remarks closest in vocabulary and theme, computed ahead of time over the whole corpus with weighted word overlap plus the concept tags, which carry the comparison across German and English. <b>Versions</b> are near-identical remarks: Wittgenstein copied, cut and re-typed his remarks from notebook to manuscript to typescript, and these links follow one remark along that path.</p>
    <p>The <b>Map</b> draws a text as a subway map, after David Stern's <a href="https://tractatus.lib.uiowa.edu" target="_blank" rel="noopener">University of Iowa Tractatus Map</a>: the seven main propositions run along a horizontal trunk, and each deeper level of comment turns a right angle. The same layout is applied to the chapters and sections of the Big Typescript and its source cuttings, and to the months and days of the notebooks. The <b>Timeline</b> lays every source, or every concept, along one axis of years.</p>
    <h3>Eras</h3>
    <table><thead><tr><th>Era</th><th>Years</th><th></th><th>Remarks</th></tr></thead><tbody>${eras}</tbody></table>
    <h3>Sources</h3>
    <table><thead><tr><th>Siglum</th><th>Title</th><th>Kind</th><th>Date</th><th>Remarks</th></tr></thead><tbody>${rows}</tbody></table>
    <h3>Texts and licences</h3>
    <p>Nachlass transcriptions: <a href="http://hdl.handle.net/11509/153" target="_blank" rel="noopener">WAB XML transcriptions of Wittgenstein's Nachlass, open subset</a>, by the Wittgenstein Archives at the University of Bergen, licensed <a href="https://creativecommons.org/licenses/by-nc/3.0/" target="_blank" rel="noopener">CC BY-NC 3.0</a>. © The Master and Fellows of Trinity College, Cambridge; University of Bergen, Bergen. Shown here in a normalised linear reading (deletions dropped, the later of alternative readings kept); consult the facsimiles for anything that matters.</p>
    <p>Tractatus: the German text of 1921 and the Ogden–Ramsey translation of 1922, both in the public domain, taken from Kevin C. Klement's <a href="https://people.umass.edu/klement/tlp/" target="_blank" rel="noopener">side-by-side-by-side edition</a>.</p>
    ${A.data.meta.local
      ? `<p><b>This is a local build.</b> The late writings (1936–51) come from WAB's <a href="https://wab.uib.no/transform/wab.php?modus=opsjoner" target="_blank" rel="noopener">Interactive Dynamic Presentation</a> of the Bergen Nachlass Edition. WAB licenses these transcriptions for academic, non-commercial use only, without redistribution, so this copy is for personal use and must not be published. Section numbers in the published editions (PI, OC, RPP…) are WAB's.</p>`
      : `<p>The late writings (the Investigations, On Certainty, and the rest) are not openly licensed and so are not included in the public build; <code>python3 scripts/build_data.py --late</code> makes a local copy that includes them.</p>`}
    <p>The site is non-commercial, as the Nachlass licence requires. Data built ${A.data.meta.built}.</p>
  `;
}

function yr(t) { return Math.floor(t + 1e-6); }
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

boot().catch((e) => {
  console.error(e);
  $("#loading").innerHTML = `<span>Could not load the archive (${esc(String(e.message || e))}). Serve this folder over HTTP: <code>python3 -m http.server</code></span>`;
});
