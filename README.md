# Wittgenstein Survey

**Live site: https://hcerbone.github.io/wittgenstein-survey/**

A minimal static site for surveying Wittgenstein's writings: search by **words** (fuzzy, German or English), by **passage** (Tractatus numbers, Nachlass sigla, titles) or by **concept**; filter by **era**; open any remark onto the ones **most like it**; and see texts drawn as **subway maps** in the manner of David Stern's [University of Iowa Tractatus Map](https://tractatus.lib.uiowa.edu).

## Run it

```bash
python3 scripts/serve.py
```

Then open http://127.0.0.1:8417. There's no build step for the site itself: it's plain HTML, CSS and ES modules, with [MiniSearch](https://github.com/lucaong/minisearch) vendored in `assets/vendor/`. Any static host (GitHub Pages, Netlify) will serve it as-is.

## Rebuild the data

```bash
python3 scripts/build_data.py
```

This downloads the sources into `.cache/` and writes `data/archive.json` (~6.4 MB, ~9,600 passages). It needs `numpy` and `scipy`. The script:

- parses the Bergen TEI XML into a normalised linear reading (deletions dropped, the later of two alternative readings kept, section marks removed);
- takes the Tractatus's German text and the Ogden translation from Klement's edition, with each proposition's parent in the decimal tree;
- dates each remark and assigns it to an era;
- tags concepts using the bilingual lexicon `CONCEPTS` (edit it to add or refine themes);
- precomputes for every remark its **versions** (the same remark copied into other manuscripts) and its **more like this** neighbours: TF-IDF over stemmed words plus concept features, so the comparison works across German and English.

## Layout

```
index.html               page shell
assets/css/style.css     design tokens, light/dark
assets/js/app.js         state, URL routing, results, wiring
assets/js/search.js      index, fuzzy text / reference / concept search
assets/js/glossary.js    EN↔DE vocabulary for cross-language search
assets/js/ui.js          cards, drawer, tooltip
assets/js/map.js         Stern-style tree maps (Tractatus, Big Typescript, notebooks)
assets/js/timeline.js    archive timeline: sources or concepts as lines
scripts/build_data.py    data pipeline
scripts/serve.py         local server (no caching)
```

## Sources and licences

- Nachlass: [WAB XML transcriptions, open subset](http://hdl.handle.net/11509/153), Wittgenstein Archives at the University of Bergen, **CC BY-NC 3.0**. © The Master and Fellows of Trinity College, Cambridge; University of Bergen. This subset covers 19 items from 1913 to 1937, including the Big Typescript, the Brown Book, Notes on Logic and the Lecture on Ethics. **The site must stay non-commercial and keep this attribution.**
- Tractatus: German text (1921) and Ogden/Ramsey translation (1922), public domain, from Kevin C. Klement's [side-by-side edition](https://people.umass.edu/klement/tlp/).
- The late writings (*Philosophical Investigations*, *On Certainty*, …) are not openly licensed, so the public build leaves them out.

## Local build with the late writings

```bash
python3 scripts/build_data.py --late
```

This also fetches 21 late items (1936–51), including the *Investigations* typescript (Ts-227a), the remarks on the philosophy of psychology, the *Last Writings* notebooks and the *On Certainty* notebooks. It gets them from WAB's public [Interactive Dynamic Presentation](https://wab.uib.no/transform/wab.php?modus=opsjoner) and writes `data/archive.local.json`. When the site is served from `localhost`/`127.0.0.1` it loads that file instead of `archive.json`. Each remark carries its section number in the published edition, so passage search accepts `PI 43`, `OC 105`, `RPP 1`.

WAB licenses these transcriptions for **academic, non-commercial use only, with no redistribution** (CLARIN ACA-NC-NORED). `archive.local.json` is git-ignored. **Don't publish it**, and don't deploy the folder by uploading it wholesale while that file is in it. Deploying from git is safe.
