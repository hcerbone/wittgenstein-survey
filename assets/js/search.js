import MiniSearch from "../vendor/minisearch.js";
import { fold, translations, GLOSS_KEYS } from "./glossary.js";

const STOP = new Set(("der die das den dem des ein eine einer eines einem einen und oder aber ist sind war es er sie wir ich du " +
  "man sich so wie was wenn dann als auch nur noch zu im in an am auf aus bei mit von the a an and or but is are was of to in " +
  "on at by for with from as that this it be").split(" "));

export function stripTags(h) {
  return h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

/** Edit distance with early exit — used for fuzzy matching of names and references. */
export function lev(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Fuzzy score of a query against a label: lower is better, Infinity = no match. */
export function fuzzyLabel(q, label) {
  q = fold(q).trim();
  const l = fold(label);
  if (!q) return Infinity;
  if (l === q) return 0;
  if (l.startsWith(q)) return 1;
  const words = l.split(/[^a-z0-9]+/);
  if (words.some((w) => w.startsWith(q))) return 2;
  if (l.includes(q)) return 3;
  // subsequence (e.g. "rlflw" → "rule-following")
  let k = 0;
  for (const ch of l) if (ch === q[k]) k++;
  if (k === q.length && q.length >= 3) return 5;
  const d = Math.min(...words.map((w) => lev(q, w.slice(0, Math.max(q.length, 3)), 2)));
  if (d <= (q.length > 5 ? 2 : 1)) return 4 + d;
  return Infinity;
}

/** Glossary lookup that forgives a typo: "meening" → meaning → Bedeutung, Sinn. */
function translationsFuzzy(w) {
  const exact = translations(w);
  if (exact.length || w.length < 5) return exact;
  const f = fold(w);
  let best = null, bd = 3;
  for (const k of GLOSS_KEYS) {
    if (Math.abs(k.length - f.length) > 2) continue;
    const d = lev(f, k, 2);
    if (d < bd) { bd = d; best = k; }
  }
  return best && bd <= (f.length > 6 ? 2 : 1) ? [best, ...translations(best)] : [];
}

export class Archive {
  constructor(data) {
    this.data = data;
    this.P = data.passages;
    this.S = data.sources;
    this.C = data.concepts;
    this.E = data.eras;
    this.P.forEach((p, i) => {
      p.i = i;
      p.src = this.S[p.s];
      p.plain = stripTags(p.x) + (p.y ? " " + stripTags(p.y) : "");
      p.folded = null; // lazily
      const rk = p.src.key === "TLP" ? `tlp ${p.r}` : p.r.toLowerCase();
      p.rkey = rk;
      p.rcompact = rk.replace(/[^a-z0-9.]/g, "");
    });
    this.bySource = new Map();
    this.P.forEach((p) => {
      if (!this.bySource.has(p.src.key)) this.bySource.set(p.src.key, []);
      this.bySource.get(p.src.key).push(p.i);
    });
    // published-edition labels: "PI 43", "OC 105", "RPP 1"
    this.pubIndex = new Map();
    this.P.forEach((p) => {
      if (!p.u) return;
      for (const lab of p.u.split(/;\s*/)) {
        const k = fold(lab).replace(/[^a-z0-9]/g, "");
        if (!this.pubIndex.has(k)) this.pubIndex.set(k, []);
        this.pubIndex.get(k).push(p.i);
      }
    });
    this.tlpIndex = new Map(this.P.filter((p) => p.src.key === "TLP").map((p) => [p.r, p.i]));
  }

  buildIndex() {
    this.mini = new MiniSearch({
      fields: ["text", "section", "srcname"],
      idField: "i",
      processTerm: (t) => {
        const f = fold(t);
        return f.length < 2 || STOP.has(f) ? null : f;
      },
      searchOptions: {
        boost: { section: 1.6, srcname: 0.6 },
        prefix: (t) => t.length > 3,
        fuzzy: (t) => (t.length <= 3 ? 0 : t.length <= 5 ? 1 : 0.22),
        weights: { fuzzy: 0.35, prefix: 0.6 },
      },
    });
    const docs = this.P.map((p) => ({ i: p.i, text: p.plain, section: p.h || "", srcname: p.src.short }));
    this.mini.addAll(docs);
  }

  folded(p) {
    return p.folded || (p.folded = fold(p.plain));
  }

  /** Free-text fuzzy search. Returns [{i, score, terms}] */
  searchText(q, { crossLang = true } = {}) {
    const phrases = [...q.matchAll(/"([^"]+)"/g)].map((m) => fold(m[1]).trim()).filter(Boolean);
    const rest = q.replace(/"[^"]*"?/g, " ");
    const words = rest.split(/[\s,;]+/).map((w) => w.trim()).filter((w) => w.length > 1 && !STOP.has(fold(w)));
    const phraseWords = phrases.flatMap((p) => p.split(/\s+/)).filter((w) => w.length > 1 && !STOP.has(w));
    const all = [...words, ...phraseWords];
    if (!all.length && !phrases.length) return [];
    const group = (w) => {
      const tr = crossLang ? translationsFuzzy(w) : [];
      if (!tr.length) return w;
      return { combineWith: "OR", queries: [w, ...tr.map((t) => (t.includes(" ") ? { combineWith: "AND", queries: t.split(" ") } : t))] };
    };
    let res = all.length ? this.mini.search({ combineWith: "AND", queries: all.map(group) }) : [];
    if (res.length < 25 && all.length > 1) {
      // fall back to "any of the words", ranked below the full matches
      const seen = new Set(res.map((r) => r.id));
      const top = res.length ? Math.min(...res.map((r) => r.score)) : Infinity;
      const more = this.mini.search({ combineWith: "OR", queries: all.map(group) }).filter((r) => !seen.has(r.id));
      const scale = more.length && top < Infinity ? Math.min(1, (top * 0.99) / more[0].score) : 1;
      res = res.concat(more.map((r) => ({ ...r, score: r.score * scale })));
    }
    let out = res.map((r) => ({ i: r.id, score: r.score, terms: r.terms }));
    if (phrases.length) {
      out = out.filter((r) => phrases.every((ph) => this.folded(this.P[r.i]).includes(ph)));
    }
    return out;
  }

  /** Reference search: "4.01", "tlp 2.0", "ts-213 12r", "brown book". */
  searchPassage(q) {
    const raw = fold(q).trim();
    if (!raw) return [];
    const out = [];
    const seen = new Set();
    const push = (i, score) => { if (!seen.has(i)) { seen.add(i); out.push({ i, score }); } };

    // Published editions: "PI 43", "OC §105", "pi43"
    const pk = raw.replace(/§/g, "").replace(/[^a-z0-9]/g, "");
    // exact label, including roman sections such as "PI II xi"
    if (this.pubIndex.has(pk)) this.pubIndex.get(pk).forEach((i) => push(i, 100));
    const pm = pk.match(/^([a-z]+?)(\d+)$/);
    const alias = (w) => w.replace(/^pu(?=i*$|$)/, "pi").replace(/^ug/, "oc").replace(/^bgm/, "rfm");
    if (pm && [...this.pubIndex.keys()].some((k) => k.startsWith(alias(pm[1])))) {
      const name = alias(pm[1]);
      const n = +pm[2];
      for (const [k, ids] of this.pubIndex) {
        const m2 = k.match(/^([a-z]+)(\d+)/);
        if (m2 && m2[1] === name && +m2[2] === n) ids.forEach((i) => push(i, 100));
      }
      for (const [k, ids] of this.pubIndex) {
        const m2 = k.match(/^([a-z]+)(\d+)/);
        if (m2 && m2[1] === name && Math.abs(+m2[2] - n) <= 3 && +m2[2] !== n) ids.forEach((i) => push(i, 50 - Math.abs(+m2[2] - n)));
      }
      if (out.length) return out;
    }
    // Tractatus numbers
    const m = raw.match(/^(?:tlp|tractatus)?\s*(\d(?:\.\d*)?)$/);
    if (m) {
      const n = m[1].replace(/\.$/, "");
      if (this.tlpIndex.has(n)) push(this.tlpIndex.get(n), 100);
      for (const i of this.bySource.get("TLP")) {
        const r = this.P[i].r;
        if (r !== n && (r.startsWith(n.includes(".") ? n : n + ".") || r === n)) push(i, 50 - r.length);
      }
      if (out.length) return out;
    }
    // Nachlass sigla
    const compact = raw.replace(/[^a-z0-9.]/g, "");
    if (/^(ms|ts)/.test(compact)) {
      for (const p of this.P) {
        if (p.rcompact === compact) push(p.i, 100);
      }
      for (const p of this.P) {
        if (p.rcompact.startsWith(compact)) push(p.i, 60);
      }
      if (out.length < 5) {
        for (const p of this.P) if (p.rcompact.includes(compact)) push(p.i, 30);
      }
      if (out.length) return out;
    }
    // Source names, optionally followed by a locator: "big typescript 412", "brown book"
    const scored = this.S.map((s) => {
      const label = `${s.short} ${s.title} ${s.key}`;
      return { s, sc: Math.min(fuzzyLabel(raw, s.short), fuzzyLabel(raw, s.title), fuzzyLabel(raw, s.key), fuzzyLabel(raw.split(/\s+\d/)[0], label)) };
    }).filter((x) => x.sc < Infinity).sort((a, b) => a.sc - b.sc);
    if (scored.length) {
      const loc = raw.match(/\s(\d+[a-z]?)\s*$/);
      const best = scored.filter((x) => x.sc === scored[0].sc);
      for (const { s } of best) {
        for (const i of this.bySource.get(s.key)) {
          const p = this.P[i];
          if (loc) {
            const pl = p.r.split(",")[1] || p.r;
            if (!fold(pl).startsWith(loc[1])) continue;
          }
          push(i, 10);
        }
      }
    }
    return out;
  }

  /** Concepts whose name fuzzily matches the query (for the suggestion list). */
  matchConcepts(q) {
    if (!q.trim()) return this.C.map((c, ci) => ({ ci, sc: 0 }));
    return this.C.map((c, ci) => {
      const words = [c.name, c.id, ...translations(q).map(() => "")];
      let sc = Math.min(...words.filter(Boolean).map((w) => fuzzyLabel(q, w)));
      // also match through the glossary: "Regel" → rules
      for (const t of translations(q)) sc = Math.min(sc, fuzzyLabel(t, c.name) + 1);
      return { ci, sc };
    }).filter((x) => x.sc < Infinity).sort((a, b) => a.sc - b.sc || this.C[b.ci].count - this.C[a.ci].count);
  }
}
