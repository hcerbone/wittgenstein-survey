#!/usr/bin/env python3
"""
Build the static data files for the Wittgenstein survey site.

Sources (downloaded into .cache/ on first run):
  * WAB XML transcriptions of Wittgenstein's Nachlass, open subset (CC BY-NC 3.0)
    http://hdl.handle.net/11509/153  — The Wittgenstein Archives at the University of Bergen
  * Tractatus Logico-Philosophicus, German text + Ogden/Ramsey translation (public domain),
    taken from Kevin C. Klement's side-by-side edition: https://people.umass.edu/klement/tlp/

Outputs (into data/):
  * archive.json — sources, eras, concepts and every passage with tags + precomputed neighbours

Run:  python3 scripts/build_data.py            → data/archive.json (public build)
      python3 scripts/build_data.py --late     → data/archive.local.json (adds the late writings)

The --late build fetches transcriptions of the late writings (1936–51) from WAB's public reading
interface, the Interactive Dynamic Presentation (https://wab.uib.no/transform/wab.php). WAB licenses
those transcriptions only for academic, non-commercial use with no redistribution (CLARIN
ACA-NC-NORED), so the local file is git-ignored and must not be published.
"""
from __future__ import annotations

import html
import json
import math
import re
import sys
import unicodedata
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy import sparse

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
OUT = ROOT / "data"

WAB_ZIP_URL = "https://repo.clarino.uib.no/xmlui/bitstream/handle/11509/153/WS.zip?sequence=1&isAllowed=y"
TLP_URL = "https://people.umass.edu/klement/tlp/tlp.html"

TEI = "{http://www.tei-c.org/ns/1.0}"
XML_ID = "{http://www.w3.org/XML/1998/namespace}id"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"

# ---------------------------------------------------------------------------
# Curated metadata
# ---------------------------------------------------------------------------

ERAS = [
    {"id": "early", "name": "Early", "span": "1913–1921",
     "blurb": "Logic, the picture theory, and the limits of what can be said: Notes on Logic and the Tractatus.",
     "from": 1913.0, "to": 1925.0},
    {"id": "return", "name": "Return", "span": "1929–1931",
     "blurb": "Back in Cambridge: the Lecture on Ethics, verification, grammar, and the first large typescripts.",
     "from": 1929.0, "to": 1932.0},
    {"id": "middle", "name": "Big Typescript", "span": "1932–1933",
     "blurb": "Philosophy as grammatical investigation: understanding, meaning, rules, and mathematics, gathered into Ts-213.",
     "from": 1932.0, "to": 1934.0},
    {"id": "transitional", "name": "Brown Book", "span": "1934–1937",
     "blurb": "Language-games, family resemblance, and the first drafts of the Investigations.",
     "from": 1934.0, "to": 1937.5},
    {"id": "late", "name": "Late", "span": "1937–1951",
     "blurb": "The Investigations, the remarks on the philosophy of psychology and on mathematics, On Certainty and Remarks on Colour.",
     "from": 1937.5, "to": 1951.5},
]

SOURCES = {
    "TLP":      {"title": "Tractatus Logico-Philosophicus", "short": "Tractatus", "kind": "Published", "years": [1914.5, 1921.6], "lang": "de/en"},
    "Ts-201a1": {"title": "Notes on Logic (version 1)", "short": "Notes on Logic I", "kind": "Typescript", "years": [1913.75, 1914.15]},
    "Ts-201a2": {"title": "Notes on Logic (version 2)", "short": "Notes on Logic II", "kind": "Typescript", "years": [1914.08, 1914.16]},
    "Ms-139a":  {"title": "Lecture on Ethics (manuscript)", "short": "Lecture on Ethics", "kind": "Manuscript", "years": [1929.83, 1929.88]},
    "Ts-207":   {"title": "Lecture on Ethics (typescript)", "short": "Lecture on Ethics (Ts)", "kind": "Typescript", "years": [1929.88, 1929.92]},
    "Ts-212":   {"title": "Cuttings from Ts-208, 210, 211", "short": "Ts-212 cuttings", "kind": "Typescript", "years": [1930.33, 1932.66]},
    "Ms-155":   {"title": "Pocket notebook (source for MSS 111–112)", "short": "Notebook Ms-155", "kind": "Notebook", "years": [1931.6, 1931.88]},
    "Ms-153a":  {"title": "Anmerkungen (source for MSS 110–112)", "short": "Anmerkungen", "kind": "Notebook", "years": [1931.4, 1931.92]},
    "Ms-153b":  {"title": "Notebook (continuation of Ms-153a)", "short": "Notebook Ms-153b", "kind": "Notebook", "years": [1931.89, 1932.16]},
    "Ms-154":   {"title": "Notebook (source for Ms-113)", "short": "Notebook Ms-154", "kind": "Notebook", "years": [1932.32, 1932.4]},
    "Ms-114":   {"title": "Philosophische Grammatik (Band X)", "short": "Philosophische Grammatik", "kind": "Manuscript", "years": [1932.4, 1933.99]},
    "Ms-156a":  {"title": "Notebook (source for Ts-219 and Ms-114)", "short": "Notebook Ms-156a", "kind": "Notebook", "years": [1932.42, 1933.91]},
    "Ts-213":   {"title": "The Big Typescript", "short": "Big Typescript", "kind": "Typescript", "years": [1933.21, 1933.29]},
    "Ms-115":   {"title": "Philosophische Bemerkungen (Band XI)", "short": "Philosophische Bemerkungen", "kind": "Manuscript", "years": [1933.95, 1936.85]},
    "Ms-141":   {"title": "Early German version of the Brown Book", "short": "Brown Book (German draft)", "kind": "Manuscript", "years": [1933.75, 1934.83]},
    "Ms-148":   {"title": "Notebook C4", "short": "Notebook C4", "kind": "Notebook", "years": [1934.75, 1935.41]},
    "Ms-150":   {"title": "Notebook C6", "short": "Notebook C6", "kind": "Notebook", "years": [1934.92, 1935.41]},
    "Ts-310":   {"title": "The Brown Book", "short": "Brown Book", "kind": "Typescript (dictation)", "years": [1934.75, 1935.41]},
    "Ms-149":   {"title": "Notebook C5 (continuation of C4)", "short": "Notebook C5", "kind": "Notebook", "years": [1935.41, 1936.41]},
    "Ms-152":   {"title": "Notebook C8 (source for Ms-115, Ms-142)", "short": "Notebook C8", "kind": "Notebook", "years": [1936.58, 1936.99]},
}

# Concept lexicon. Patterns are matched against accent-folded, lower-cased text,
# so write them without umlauts (ä→a, ö→o, ü→u, ß→ss). German and English side by side,
# which is what lets one concept gather remarks across languages.
CONCEPTS = [
    ("meaning", "Meaning & sense", r"\bbedeut|\bsinn(?!lich)|\bsinnlos|\bunsinn|\bmeaning|\bsense\b|\bsenseless|\bnonsens|\bmeinen\b|\bgemeint"),
    ("understanding", "Understanding", r"\bversteh|\bverstand(?!e)|\bunderstand|\bunderstood"),
    ("rules", "Rules & rule-following", r"\bregel|\brule|\bfolgen\b|\bbefolg|\bfollow(?:s|ed|ing)? (?:a|the) rule"),
    ("grammar", "Grammar", r"\bgrammat|\bsyntax|\bsyntakt"),
    ("language-games", "Language-games", r"sprachspiel|language[- ]game|\bspiel\b|\bspiele\b|\bgame\b|\bgames\b|\bschach|\bchess"),
    ("use", "Use & application", r"\bgebrauch|\bverwend|\banwend|\buse of\b|\bthe use\b|\bits use\b|\bapplication|\bapply"),
    ("picture", "Picture & representation", r"\bbild\b|\bbilde[rs]?\b|\babbild|\bdarstell|\bpicture|\brepresent|\bmodell|\bmodel\b"),
    ("proposition", "Proposition & sentence", r"\bsatz\b|\bsatze[sn]?\b|\bsatzes\b|\belementarsatz|\bproposition|\bsentence"),
    ("logical-form", "Logical form", r"logische[nrs]? form|logical form|\bform der abbildung|\bform of representation|\bform der wirklichkeit"),
    ("facts", "Facts & states of affairs", r"\btatsache|\bsachverhalt|\bsachlage|\bfact\b|\bfacts\b|atomic fact|state of affairs|\bwelt\b|\bthe world\b"),
    ("objects", "Objects & names", r"\bgegenstand|\bgegenstande|\bobject|\bding\b|\bdinge\b|\bname\b|\bnamen\b|\bnames\b|\bbenenn|\bnaming"),
    ("truth", "Truth & truth-functions", r"\bwahr\b|\bwahre[nrs]?\b|\bwahrheit|\bfalsch|\btrue\b|\btruth|\bfalse\b|\btautolog|\bkontradikt|\bcontradict"),
    ("saying-showing", "Saying & showing", r"\bzeig(?:t|en)\b|\bshow[ns]?\b|\bshowing\b|\bunsagbar|\bunaussprech|\binexpress|\bschweigen|\bsilent|\bsilence|\bsagen lasst|\bbe said\b"),
    ("logic", "Logic & logical constants", r"\blogik\b|\blogic\b|\bverneinung|\bnegation|\bnegat|\bkonstante|\bconstant|\bschluss|\binference|\bfolger|\bdisjunk|\bimplikat"),
    ("mathematics", "Mathematics & proof", r"\bmathemat|\bbeweis|\bproof|\bprove|\bzahl|\bnumber|\barithmet|\bgleichung|\bequation|\bkalkul|\bcalculus|\brechn|\bcalculat|\bgeometr|\bmengenlehre|\bset theory"),
    ("infinity", "Infinity & generality", r"\bunendlich|\binfinit|\balle zahlen|\ball numbers|\ballgemeinheit|\bgenerality|\binduktion|\binduction"),
    ("thought", "Thought & mind", r"\bgedanke|\bdenken|\bdenkt|\bgedacht|\bthought|\bthink|\bmind\b|\bgeist\b|\bseele|\bsoul\b|\bbewusstsein|\bconscious"),
    ("expectation", "Intention, wish & expectation", r"\berwart|\bexpect|\bwunsch|\bwish|\babsicht|\bintend|\bintention|\bwollen\b|\bwille\b|\bwillen\b|\bbefehl|\bcommand"),
    ("inner", "Inner experience & privacy", r"\bschmerz|\bpain|\bprivat|\bprivate|\berlebnis|\bexperienc|\bempfind|\bsensation|\bgefuhl|\bfeeling|\bvorstell|\bimagin|\bimage\b"),
    ("seeing", "Seeing, colour & aspect", r"\bsehen\b|\bsieht|\bgesehen|\bsee\b|\bseeing|\bseen\b|\bfarbe|\bcolou?r|\brot\b|\bred\b|\bgrun\b|\bgreen\b|\bgesichtsfeld|\bvisual|\baspekt|\baspect"),
    ("self", "Self, subject & solipsism", r"\bsolipsis|\bsubjekt|\bsubject\b|\bdas ich\b|\bthe i\b|\bthe self\b|\bmetaphysical subject|\bich-|\bego\b"),
    ("ethics", "Ethics, value & the mystical", r"\bethi|\bwert\b|\bwerte\b|\bvalue|\babsolut|\bgood\b|\bgut\b|\bmystisch|\bmystical|\bgott\b|\bgod\b|\bwunder|\bmiracle|\bsinn des lebens|\bmeaning of life|\breligio|\bbeauty|\bschonheit|\basthetik|\baesthetic"),
    ("philosophy", "Philosophy & method", r"\bphilosoph|\bmethode|\bmethod|\bklarung|\bclarif|\bmissverstand|\bmisunderstand|\bproblem|\bmetaphysi|\buebersicht|\bubersicht|\bperspicu"),
    ("explanation", "Explanation & ostension", r"\berklar|\bexplan|\bexplain|\bhinweisend|\bostensi|\bdefinition|\bdefinier|\bdefin(?:e|ed|ing)\b|\bzeigen auf|\bpoint(?:ing)? to"),
    ("concepts", "Concepts & family resemblance", r"\bbegriff|\bconcept|\bfamilienahnlich|\bfamily resemblanc|\bverwandtschaft|\bkinship|\bgemeinsam|\bin common|\bahnlichkeit|\bsimilarit"),
    ("time", "Time & memory", r"\bzeit\b|\bzeitlich|\btime\b|\bgedachtnis|\bmemory|\berinner|\bremember|\bvergangen|\bthe past\b|\bzukunft|\bfuture|\bgegenwart|\bpresent moment"),
    ("causality", "Causality & laws of nature", r"\bursach|\bcause|\bcausal|\bkausal|\bnaturgesetz|\blaws? of nature|\bhypothes|\bwahrscheinlich|\bprobab|\bverifi|\bexperiment"),
    ("knowledge", "Knowledge, doubt & certainty", r"\bwissen\b|\bweiss\b|\bknow\b|\bknows\b|\bknowledge|\bzweifel|\bdoubt|\bgewiss|\bcertain|\bglaub|\bbelie[fv]|\bsicher\b|\bsure\b"),
    ("behaviour", "Behaviour, training & reading", r"\bbenehm|\bbehavio|\babricht|\btrain(?:ing|ed)?\b|\bleseb|\blesen\b|\breading\b|\breads\b|\blernen|\blearn|\bunterricht|\bteach"),
]

STOP = set("""
der die das den dem des ein eine einer eines einem einen und oder aber nicht ist sind war waren wird werden wurde
sein seine seiner seinen seinem es er sie wir ich du ihr ihn ihm ihnen man sich so wie was wer wenn dann als auch
nur noch schon doch ja nein mit von zu zum zur im in an am auf aus bei nach vor fur uber unter durch um ob da dass
daß damit dies diese dieser dieses diesen diesem jene jener jenes kann konnen konnte muss mussen musste soll sollte
will wollen hat haben hatte hatten gibt etwa also hier dort wo wieder sehr mehr ganz kein keine keinen keiner etwas
alle alles jeder jede jedes andere anderen anderer anderes einmal immer nun denn weil sondern wohl gar heisst heißt
the a an and or but not is are was were be been being of to in on at by for with from as that this these those it its
he she we they you i me my our their his her them us if then than so such what which who whom whose when where why how
all any each every some no nor too very can could would should may might must shall will do does did done have has
had having there here into out up down over under again further once also only just more most other same own s t
one two say says said let case way like now yes etc z b d h u s w ja
""".split())


def fold(s: str) -> str:
    s = s.lower().replace("ß", "ss")
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c))


SUFFIXES = ["ungen", "ung", "heit", "keit", "ingly", "ing", "ness", "ments", "ment", "ions", "ion",
            "ern", "end", "ens", "est", "ies", "ied", "ed", "es", "en", "er", "em", "ly", "e", "n", "s"]


def stem(w: str) -> str:
    for suf in SUFFIXES:
        if len(w) - len(suf) >= 4 and w.endswith(suf):
            return w[: -len(suf)]
    return w


WORD = re.compile(r"[a-z]+")


def tokens(text: str) -> list[str]:
    return [stem(w) for w in WORD.findall(fold(text)) if len(w) > 2 and w not in STOP]


# ---------------------------------------------------------------------------
# Downloads
# ---------------------------------------------------------------------------

def fetch(url: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 10_000:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"  downloading {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "wittgenstein-survey-build/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        dest.write_bytes(r.read())
    return dest


# ---------------------------------------------------------------------------
# Nachlass (TEI) → linear, normalised text
# ---------------------------------------------------------------------------

SKIP_TAGS = {"del", "note", "fw", "pb", "gap", "surface", "graphic", "milestone", "figDesc"}
SKIP_SEG_TYPES = ("wabmarks", "edcom", "mark-ref", "content_table-number")


def local(tag: str) -> str:
    return tag.split("}", 1)[-1]


def esc(s: str) -> str:
    return html.escape(s, quote=False)


class Linear:
    """Walk a TEI <ab> and produce limited HTML (only <em>) of the normalised reading text."""

    def __init__(self):
        self.out: list[str] = []
        self.heading = None  # ("head"|"subhead", text)

    def text(self, s):
        if s:
            self.out.append(esc(s))

    def walk(self, el):
        tag = local(el.tag)
        typ = el.get("type", "") or ""
        if tag in SKIP_TAGS:
            self.text(el.tail)
            return
        if tag == "seg" and (typ.startswith(SKIP_SEG_TYPES) or "wabmarks" in typ or "series-number" in typ
                             or (el.get("ana") or "").startswith("wabmarks")):
            self.text(el.tail)
            return
        if tag == "seg" and typ == "notation":
            self.out.append(" [figure] ")
            self.text(el.tail)
            return
        if tag in ("figure", "formula", "table"):
            # keep cell text for tables, mark figures
            if tag == "figure":
                self.out.append(" [figure] ")
                self.text(el.tail)
                return
        if tag == "lb":
            if not (el.get("rend") or "").startswith("shyphen"):
                self.out.append(" ")
            self.text(el.tail)
            return
        if tag in ("choice", "corr") and len(el):
            kids = list(el)
            regs = [k for k in kids if local(k.tag) in ("reg", "expan")]
            pick = regs[-1] if regs else kids[-1]
            if tag == "corr" and not regs and not any(local(k.tag) == "orig" for k in kids):
                # plain editorial correction wrapper → keep everything
                self.text(el.text)
                for k in kids:
                    self.walk(k)
            else:
                self.walk_inner(pick)
            self.text(el.tail)
            return
        if tag == "seg" and typ in ("head", "subhead"):
            start = len(self.out)
            self.text(el.text)
            for k in el:
                self.walk(k)
            self.heading = (typ, re.sub(r"\s+", " ", strip_tags("".join(self.out[start:]))).strip())
            self.text(el.tail)
            return
        if tag == "cell":
            self.out.append(" ")
        emph = tag == "emph" and any(k in (el.get("rend") or "") for k in ("us", "space", "uw"))
        if emph:
            self.out.append("<em>")
        self.text(el.text)
        for k in el:
            self.walk(k)
        if emph:
            self.out.append("</em>")
        if tag in ("item", "row"):
            self.out.append(" ")
        self.text(el.tail)

    def walk_inner(self, el):
        """Walk an element's content but not its tail (the parent emits the tail)."""
        self.text(el.text)
        for k in el:
            self.walk(k)


def strip_tags(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s))


def tidy_html(s: str) -> str:
    s = s.replace("​", "").replace("\xa0", " ")
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"<em>\s*</em>", "", s)
    s = re.sub(r"\s+([.,;:!?)\]”’])", r"\1", s)
    s = re.sub(r"([(\[„“‘])\s+", r"\1", s)
    s = re.sub(r"(?:\s*\[figure\]\s*)+", " [figure] ", s)
    return s.strip()


def parse_date(ana: str):
    """'field:X_date:19320527' or 'date:19330319?-19330415?' → (start_frac_year, end_frac_year, label)"""
    m = re.search(r"date:([0-9?]{4,9})(?:-([0-9?]{4,9}))?", ana or "")
    if not m:
        return None

    def conv(s):
        approx = "?" in s
        s = s.replace("?", "")
        if len(s) < 4:
            return None, approx, None
        y = int(s[:4])
        mo = int(s[4:6]) if len(s) >= 6 and s[4:6] != "00" else None
        d = int(s[6:8]) if len(s) >= 8 and s[6:8] != "00" else None
        mo_ = min(max(mo or 6, 1), 12)
        d_ = min(max(d or 15, 1), 28)
        return y + (mo_ - 1) / 12 + (d_ - 1) / 365, approx, (y, mo, d)

    a, approx_a, pa = conv(m.group(1))
    if a is None:
        return None
    b, approx_b, pb = (conv(m.group(2)) if m.group(2) else (a, approx_a, pa))
    if b is None:
        b, pb = a, pa
    MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    def lab(p, with_day=True):
        y, mo, d = p
        if d: d = min(d, [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(mo or 1) - 1])
        if mo and d and with_day:
            return f"{d} {MON[mo-1]} {y}"
        if mo:
            return f"{MON[mo-1]} {y}"
        return str(y)

    if pa == pb:
        label = lab(pa)
    elif pa[0] == pb[0] and pa[1] and pb[1] and pa[1] != pb[1] and (pa[2] in (None, 1) and pb[2] in (None, 28, 29, 30, 31)):
        label = f"{MON[pa[1]-1]}–{MON[pb[1]-1]} {pa[0]}"
    elif pa[0] == pb[0] and pa[1] == pb[1]:
        label = lab(pa, with_day=False)
    else:
        label = f"{lab(pa, False)} – {lab(pb, False)}"
    if approx_a or approx_b:
        label = "c. " + label
    return a, b, label


def parse_nachlass(xml_path: Path, key: str) -> list[dict]:
    tree = ET.parse(xml_path)
    body = tree.getroot().find(f"{TEI}text/{TEI}body")
    out = []
    chapter = section = None
    last_page = None
    for ab in body.iter(f"{TEI}ab"):
        # table-of-contents entries in Ts-213 / Ts-212
        if any(local(e.tag) == "list" and (e.get("type") or "").startswith("content") for e in ab.iter()):
            continue
        for pb in ab.iter(f"{TEI}pb"):
            last_page = pb.get("facs")
        lin = Linear()
        lin.walk_inner(ab)
        h = tidy_html("".join(lin.out))
        plain = strip_tags(h).strip()
        if lin.heading:
            kind, text = lin.heading
            text = text.strip(" .")
            if kind == "head":
                chapter, section = text, None
            else:
                section = text
            if len(plain) - len(lin.heading[1]) < 25:
                continue  # the remark *is* the heading
        if len(re.sub(r"\W", "", plain)) < 12:
            continue
        n = ab.get("n") or ""
        ref = re.sub(r"et.*$", "", n)  # first location only
        d = parse_date(ab.get("ana", ""))
        facs = None
        first_pb = ab.find(f".//{TEI}pb")
        if first_pb is not None:
            facs = first_pb.get("facs")
        elif last_page:
            facs = last_page
        out.append({
            "src": key,
            "ref": ref,
            "full_ref": n,
            "lang": ab.get(XML_LANG) or "de",
            "date": d,
            "section": " · ".join(x for x in (chapter, section) if x) or None,
            "html": h,
            "facs": facs.replace("_", ",", 1) if facs else None,
        })
    return out


# ---------------------------------------------------------------------------
# Tractatus
# ---------------------------------------------------------------------------

def clean_tlp_html(s: str) -> str:
    s = re.sub(r'<em[^>]*>', "<em>", s)
    s = re.sub(r'<span class="overlined">(.*?)</span>', r'<span class="ol">\1</span>', s, flags=re.S)
    s = re.sub(r"<var>(.*?)</var>", r"<i>\1</i>", s, flags=re.S)
    s = re.sub(r"<sub>(.*?)</sub>", r"<sub>\1</sub>", s, flags=re.S)
    # drop all other tags but keep allowed ones
    s = re.sub(r"</?(?!em\b|/em\b|i\b|/i\b|sub\b|/sub\b|sup\b|/sup\b|span class=\"ol\"|/span\b)[a-zA-Z][^>]*>", " ", s)
    s = re.sub(r"<a [^>]*>|</a>", "", s)
    return tidy_html(s)


def parse_tlp(path: Path) -> list[dict]:
    t = path.read_text(encoding="utf-8", errors="replace")
    rows = re.findall(
        r'<tr class="tlpdepth(\d)"><td class="pnum" id="p([0-9.]+)">.*?</td>\s*<td class="ger">(.*?)</td>\s*<td class="ogd">(.*?)</td>',
        t, flags=re.S)
    out = []
    seen = set()
    for depth, num, ger, ogd in rows:
        if num in seen:
            continue
        seen.add(num)
        out.append({
            "src": "TLP", "ref": num, "full_ref": num, "lang": "de",
            "date": None, "section": None,
            "html": clean_tlp_html(ger), "en": clean_tlp_html(ogd), "facs": None,
        })
    return out


def tlp_key(n: str):
    whole, _, frac = n.partition(".")
    return (int(whole), frac)


def tlp_parent(n: str):
    if "." not in n:
        return None
    whole, frac = n.split(".")
    frac = frac[:-1]
    while frac.endswith("0"):
        frac = frac[:-1]
    return f"{whole}.{frac}" if frac else whole


# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Late writings (local-only build): WAB Interactive Dynamic Presentation
# ---------------------------------------------------------------------------

IDP_URL = "https://wab.uib.no/transform/transformer.php"

LATE_SOURCES = {
    "Ms-142":  {"title": "Philosophische Untersuchungen (first version)", "short": "Early Investigations", "kind": "Manuscript", "years": [1936.83, 1937.4]},
    "Ts-222":  {"title": "Cuttings on mathematics (RFM I)", "short": "RFM I cuttings", "kind": "Typescript", "years": [1938.0, 1938.9]},
    "Ms-122":  {"title": "Philosophische Bemerkungen (Band XVIII)", "short": "Band XVIII", "kind": "Manuscript", "years": [1939.8, 1940.25]},
    "Ms-125":  {"title": "Notebook on mathematics (RFM IV)", "short": "Ms-125 mathematics", "kind": "Manuscript", "years": [1941.95, 1942.5]},
    "Ms-127":  {"title": "Mathematik und Logik", "short": "Mathematik und Logik", "kind": "Manuscript", "years": [1943.15, 1944.25]},
    "Ms-129":  {"title": "Manuscript of 1944 (Investigations material)", "short": "Ms-129 (1944)", "kind": "Manuscript", "years": [1944.6, 1944.95]},
    "Ts-227a": {"title": "Philosophische Untersuchungen", "short": "Investigations", "kind": "Typescript", "years": [1944.5, 1946.5]},
    "Ts-229":  {"title": "Remarks on the Philosophy of Psychology I", "short": "RPP I", "kind": "Typescript", "years": [1947.0, 1947.9]},
    "Ts-232":  {"title": "Remarks on the Philosophy of Psychology II", "short": "RPP II", "kind": "Typescript", "years": [1948.0, 1948.9]},
    "Ms-137":  {"title": "Notebook R (Last Writings I)", "short": "Notebook R", "kind": "Manuscript", "years": [1948.3, 1949.3]},
    "Ms-138":  {"title": "Notebook S (Last Writings I)", "short": "Notebook S", "kind": "Manuscript", "years": [1949.0, 1949.4]},
    "Ms-144":  {"title": "Investigations, so-called Part II (manuscript)", "short": "Investigations Part II", "kind": "Manuscript", "years": [1949.3, 1949.6]},
    "Ms-169":  {"title": "Notebook no. 2 (Last Writings II)", "short": "Notebook no. 2", "kind": "Notebook", "years": [1948.8, 1949.5]},
    "Ms-170":  {"title": "Notebook no. 3 (Last Writings II)", "short": "Notebook no. 3", "kind": "Notebook", "years": [1949.4, 1949.8]},
    "Ms-171":  {"title": "Notebook (Last Writings II)", "short": "Ms-171 notebook", "kind": "Notebook", "years": [1949.6, 1950.2]},
    "Ms-172":  {"title": "Notebook (On Certainty, Remarks on Colour II)", "short": "Ms-172 notebook", "kind": "Notebook", "years": [1949.8, 1950.3]},
    "Ms-173":  {"title": "Notebook no. 5 (Remarks on Colour III)", "short": "Notebook no. 5", "kind": "Notebook", "years": [1950.2, 1950.4]},
    "Ms-174":  {"title": "Notebook no. 7 (On Certainty)", "short": "Notebook no. 7", "kind": "Notebook", "years": [1950.3, 1950.6]},
    "Ms-175":  {"title": "Notebook no. 1 (On Certainty)", "short": "Notebook no. 1", "kind": "Notebook", "years": [1950.25, 1951.0]},
    "Ms-176":  {"title": "Notebook no. 6.1 (On Certainty, Remarks on Colour I)", "short": "Notebook no. 6.1", "kind": "Notebook", "years": [1950.9, 1951.3]},
    "Ms-177":  {"title": "Notebook no. 6.2 (On Certainty)", "short": "Notebook no. 6.2", "kind": "Notebook", "years": [1951.2, 1951.33]},
}

PUB_NAMES = {"PU": "PI", "ÜG": "OC", "BGM": "RFM", "RC": "ROC", "VB": "CV"}


def pub_labels(raw: str) -> list[str]:
    """WAB's 'published in work' text → short labels: 'PI 43', 'PI II xi', 'RPP I 1', 'ROC III 110', 'LW II'."""
    out = []
    for part in raw.rstrip(")").split(";"):
        bits = [b.strip() for b in part.split(":") if b.strip()]
        if not bits:
            continue
        work = PUB_NAMES.get(bits[0], bits[0])
        if work in ("CV", "VBB"):
            continue  # Culture and Value: no section numbers
        vol, app, sec = None, None, None
        for b in bits[1:]:
            if m := re.fullmatch(r"(?:Part\s+)?([IVX]+)", b):
                vol = m.group(1)
            elif m := re.fullmatch(r"App\s+([IVX]+)", b):
                app = m.group(1)
            elif m := re.fullmatch(r"Section\s+([0-9]+|[ivx]+)(?:-\w+)?", b):
                sec = m.group(1)
        if sec is None and vol is None:
            continue  # title pages, mottos, prefaces
        lab = " ".join(x for x in (work, vol, f"App.{app}" if app else None, sec) if x)
        if lab not in out:
            out.append(lab)
    return out


def fetch_idp(key: str) -> Path:
    import time
    import urllib.parse
    dest = CACHE / "idp" / f"{key}.html"
    if dest.exists() and dest.stat().st_size > 5_000:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    form = {"modus": "wab", "xsl": "/var/www/transform/xsl/wab-transform.xsl", "interactive": "yes",
            "xml": f"/prosjekt/wab/0/0-rest/{key}.xml", "visning": "norm", "lb": "excl", "handwriting": "on",
            "del": "show", "global-variants": "hide", "sectionmarks": "off", "nomarkcorr": "off",
            "nomarkpagebreak": "off", "secretTextInCode": "off", "show_vdline": "off", "use_LaTex": "hide",
            "sm": "show", "sigla": "show", "sort-date": "hide",
            "seg-cod": "plain", "seg-VB": "plain", "seg-not": "plain", "seg-publ": "plain"}
    # The IDP drops any remark carrying a section mark that isn't explicitly set to "show".
    for m in ("nomark slash backslash bar xx dash cross latcross ast qm slashqm backslashqm tick dobslash "
              "dobbackslash brokenslash o oslash obackslash qmrev zigzag int f k s uuml v z A C L LL U X barmisc").split():
        form["sm-" + m] = "show"
    print(f"  fetching {key} from WAB IDP…")
    req = urllib.request.Request(IDP_URL, data=urllib.parse.urlencode(form).encode(), headers={
        "User-Agent": "wittgenstein-survey-build/1.0",
        "Referer": "https://wab.uib.no/transform/wab.php?modus=opsjoner",
        "Content-Type": "application/x-www-form-urlencoded"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=900) as r:
                body = r.read()
            break
        except Exception as e:  # WAB's server sometimes drops long chunked responses
            if attempt == 3:
                raise
            print(f"    retrying {key} ({e.__class__.__name__})…")
            time.sleep(5 * (attempt + 1))
    if len(body) < 5_000:
        raise RuntimeError(f"WAB IDP returned an unexpected response for {key}: {body[:200]!r}")
    dest.write_bytes(body)
    time.sleep(1.5)  # be gentle with WAB's server
    return dest


def parse_idp(path: Path, key: str) -> list[dict]:
    from bs4 import BeautifulSoup, NavigableString, Tag

    soup = BeautifulSoup(path.read_text(encoding="utf-8", errors="replace"), "html.parser")
    out = []
    for tab in soup.select("table.mainAB"):
        head = tab.find("div", style=re.compile("FFCC66"))
        body = tab.find("div", class_="text-override")
        if head is None or body is None:
            continue
        siglum = head.find("a").get_text(strip=True)
        htxt = head.get_text(" ", strip=True)
        dm = re.search(r"date:\s*([0-9.?]+(?:-[0-9.?]+)?)", htxt)
        pubs = pub_labels(htxt.split("published in work:", 1)[1] if "published in work:" in htxt else "")
        # page boxes, deletions, editorial superscripts
        for sp in body.find_all("span", style=re.compile(r"font-size:\s*8pt")):
            t = sp.find_parent("table")
            (t or sp).decompose()
        for el in body.find_all(style=re.compile("line-through")):
            el.decompose()
        for el in body.find_all("sup"):
            el.decompose()
        # alternatives "a || b": keep the last reading (innermost first)
        for alt in reversed(body.find_all("span", style=re.compile("FFFFCC77"))):
            parts, cur = [], []
            for ch in list(alt.children):
                if isinstance(ch, Tag) and ch.name == "span" and "#006600" in (ch.get("style") or "") and "||" in ch.get_text():
                    parts.append(cur); cur = []
                else:
                    cur.append(ch)
            parts.append(cur)
            keep = parts[-1] if len(parts) > 1 else parts[0]
            keepset = set(map(id, keep))
            for ch in list(alt.children):
                if id(ch) not in keepset:
                    ch.extract()
            alt.unwrap()
        # underline → emphasis
        bits = []

        def walk(n):
            for ch in n.children:
                if isinstance(ch, NavigableString):
                    bits.append(esc(str(ch)))
                elif isinstance(ch, Tag):
                    if ch.name == "br":
                        bits.append(" ")
                        continue
                    style = ch.get("style") or ""
                    em = "border-bottom" in style
                    if em:
                        bits.append("<em>")
                    walk(ch)
                    if em:
                        bits.append("</em>")
                    if ch.name in ("td", "div", "p", "tr"):
                        bits.append(" ")

        walk(body)
        h = tidy_html("".join(bits))
        plain = strip_tags(h)
        if len(re.sub(r"\W", "", plain)) < 12:
            continue
        lang_div = tab.find("div", class_="ab-style")
        date = parse_date("date:" + dm.group(1).replace(".", "")) if dm else None
        out.append({
            "src": key, "ref": re.sub(r"et.*$", "", siglum), "full_ref": siglum,
            "lang": (lang_div.get("lang") if lang_div else None) or "de",
            "date": date, "section": None, "html": h,
            "facs": re.sub(r"\[\d+\]$", "", re.sub(r"et.*$", "", siglum)),
            "pub": "; ".join(pubs) or None,
        })
    return out


VERSION_SIM = 0.6


def main():
    late = "--late" in sys.argv
    print("Fetching sources…")
    zpath = fetch(WAB_ZIP_URL, CACHE / "wab_open.zip")
    tpath = fetch(TLP_URL, CACHE / "klement_tlp.html")
    xdir = CACHE / "wab_xml"
    if not xdir.exists():
        with zipfile.ZipFile(zpath) as z:
            z.extractall(xdir)

    passages: list[dict] = []
    print("Parsing Tractatus…")
    tlp = parse_tlp(tpath)
    tlp.sort(key=lambda p: tlp_key(p["ref"]))
    nums = {p["ref"] for p in tlp}
    for p in tlp:
        par = tlp_parent(p["ref"])
        while par and par not in nums:
            par = tlp_parent(par)
        p["parent"] = par
    passages += tlp
    print(f"  {len(tlp)} propositions")

    print("Parsing Nachlass…")
    order = sorted(SOURCES, key=lambda k: SOURCES[k]["years"][0])
    for key in order:
        if key == "TLP":
            continue
        f = next(xdir.rglob(f"{key}_OA.xml"))
        items = parse_nachlass(f, key)
        passages += items
        print(f"  {key:9s} {len(items):5d} remarks")

    if late:
        print("Adding the late writings (local-only)…")
        SOURCES.update(LATE_SOURCES)
        for key in LATE_SOURCES:
            items = parse_idp(fetch_idp(key), key)
            passages += items
            print(f"  {key:9s} {len(items):5d} remarks")
        order = sorted(SOURCES, key=lambda k: SOURCES[k]["years"][0])

    # --- time placement -----------------------------------------------------
    by_src = defaultdict(list)
    for i, p in enumerate(passages):
        by_src[p["src"]].append(i)
    for key, idxs in by_src.items():
        y0, y1 = SOURCES[key]["years"]
        n = len(idxs)
        for j, i in enumerate(idxs):
            p = passages[i]
            interp = y0 + (y1 - y0) * (j + 0.5) / n
            d = p["date"]
            if d:
                a, b, _ = d
                # spread remarks sharing one date range evenly inside it, keeping order
                t = a if a == b else None
                p["t"] = t if t is not None else None
                p["dlabel"] = d[2]
                p["_range"] = (a, b)
            else:
                p["t"] = interp
                p["dlabel"] = ("1914–1918 (pub. 1921)" if key == "TLP" else None)
                p["_range"] = None
        # spread ranges: consecutive remarks with the same range share it evenly
        j = 0
        while j < n:
            p = passages[idxs[j]]
            if p["t"] is not None:
                j += 1
                continue
            rng = p["_range"]
            k = j
            while k < n and passages[idxs[k]]["t"] is None and passages[idxs[k]]["_range"] == rng:
                k += 1
            span = k - j
            for q in range(j, k):
                a, b = rng
                passages[idxs[q]]["t"] = a + (b - a) * (q - j + 0.5) / span
            j = k

    def era_of(t):
        for ei, e in enumerate(ERAS):
            if e["from"] <= t < e["to"]:
                return ei
        return 0 if t < 1929 else (4 if t >= 1937.5 else 3)

    for p in passages:
        p["era"] = era_of(p["t"])

    # --- concepts -----------------------------------------------------------
    print("Tagging concepts…")
    cpat = [re.compile(c[2]) for c in CONCEPTS]
    plains = []
    for p in passages:
        plain = strip_tags(p["html"]) + (" " + strip_tags(p["en"]) if p.get("en") else "")
        plains.append(plain)
        f = fold(plain)
        scores = []
        for ci, rx in enumerate(cpat):
            hits = len(rx.findall(f))
            if hits:
                scores.append((hits, ci))
        scores.sort(reverse=True)
        p["concepts"] = [ci for _, ci in scores[:5]]
        p["_cscore"] = {ci: h for h, ci in scores}

    # --- similarity ---------------------------------------------------------
    print("Computing similarity…")
    docs = [tokens(t) for t in plains]
    df = Counter()
    for d in docs:
        df.update(set(d))
    N = len(docs)
    vocab = {w: i for i, w in enumerate(w for w, c in df.items() if 2 <= c <= N * 0.25)}
    V = len(vocab)
    C = len(CONCEPTS)
    rows, cols, vals = [], [], []
    for di, d in enumerate(docs):
        tf = Counter(w for w in d if w in vocab)
        vec = {}
        for w, c in tf.items():
            vec[vocab[w]] = (1 + math.log(c)) * math.log(N / df[w])
        norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
        for j, v in vec.items():
            rows.append(di); cols.append(j); vals.append(v / norm)
        # concept features bridge German ↔ English
        cs = passages[di]["_cscore"]
        cn = math.sqrt(sum(v * v for v in cs.values())) or 1.0
        for ci, h in cs.items():
            rows.append(di); cols.append(V + ci); vals.append(0.45 * h / cn)
    X = sparse.csr_matrix((vals, (rows, cols)), shape=(N, V + C), dtype=np.float32)
    # re-normalise rows
    rn = np.sqrt(np.asarray(X.multiply(X).sum(axis=1)).ravel())
    rn[rn == 0] = 1
    X = sparse.diags(1 / rn) @ X
    XT = X.T.tocsc()
    ntok = np.array([len(d) for d in docs])
    dkey = [" ".join(d[:8]) for d in docs]  # crude fingerprint for near-identical remarks
    tsets = [set(d) for d in docs]
    lex = X[:, :V]
    lexT = lex.T.tocsc()

    for start in range(0, N, 400):
        end = min(N, start + 400)
        S = (X[start:end] @ XT).toarray()
        L = (lex[start:end] @ lexT).toarray()  # lexical-only similarity, for "versions"
        for r in range(end - start):
            i = start + r
            S[r, i] = -1
            L[r, i] = -1
            p = passages[i]
            versions = []
            order_ = np.argsort(-L[r])[:80]
            if ntok[i] >= 6:
                # a "version" is the same remark copied elsewhere: high cosine, or one text
                # (≥ 8 words) almost wholly contained in the other — fragments and expansions
                vs = []
                for j in order_:
                    j = int(j)
                    if L[r, j] <= 0.2 or ntok[j] < 6 or j == i:
                        continue
                    a, b = tsets[i], tsets[j]
                    small = min(len(a), len(b))
                    contain = len(a & b) / small if small else 0
                    if L[r, j] >= VERSION_SIM or (small >= 8 and contain >= 0.8):
                        vs.append((max(L[r, j], contain), j))
                vs.sort(reverse=True)
                versions = [j for _, j in vs[:8]]
            vset = set(versions)
            order_ = np.argsort(-S[r])[:60]
            more = []
            per_src = Counter()
            seen_keys = {dkey[i]}
            for j in order_:
                j = int(j)
                if j in vset or S[r, j] <= 0.05:
                    continue
                q = passages[j]
                if q["src"] == p["src"] and abs(j - i) <= 1:
                    continue
                if per_src[q["src"]] >= 4:
                    continue
                # skip near-copies of something already listed
                if dkey[j] in seen_keys:
                    continue
                seen_keys.add(dkey[j])
                per_src[q["src"]] += 1
                more.append(j)
                if len(more) >= 10:
                    break
            p["versions"] = versions
            p["more"] = more
        print(f"  {end}/{N}", end="\r")
    print()

    # --- write --------------------------------------------------------------
    src_counts = Counter(p["src"] for p in passages)
    era_counts = Counter(p["era"] for p in passages)
    con_counts = Counter(c for p in passages for c in p["concepts"])
    data = {
        "meta": {
            "built": __import__("datetime").date.today().isoformat(),
            "count": len(passages),
            "credits": [
                {"what": "Nachlass transcriptions", "who": "The Wittgenstein Archives at the University of Bergen (WAB)",
                 "license": "CC BY-NC 3.0", "url": "http://hdl.handle.net/11509/153",
                 "rights": "© The Master and Fellows of Trinity College, Cambridge; University of Bergen, Bergen"},
                {"what": "Tractatus: German text and Ogden/Ramsey translation (public domain)",
                 "who": "via Kevin C. Klement's side-by-side edition", "license": "Public domain",
                 "url": "https://people.umass.edu/klement/tlp/"},
            ],
        },
        "eras": [dict(e, count=era_counts.get(i, 0), empty=era_counts.get(i, 0) == 0) for i, e in enumerate(ERAS)],
        "sources": [dict(key=k, **SOURCES[k], count=src_counts.get(k, 0)) for k in order],
        "concepts": [{"id": c[0], "name": c[1], "count": con_counts.get(i, 0)} for i, c in enumerate(CONCEPTS)],
        "passages": [],
    }
    src_index = {k: i for i, k in enumerate(order)}
    for p in passages:
        row = {
            "s": src_index[p["src"]],
            "r": p["ref"],
            "l": p["lang"],
            "t": round(p["t"], 3),
            "e": p["era"],
            "x": p["html"],
            "c": p["concepts"],
            "m": p["more"],
        }
        if p.get("versions"): row["v"] = p["versions"]
        if p.get("en"): row["y"] = p["en"]
        if p.get("dlabel"): row["d"] = p["dlabel"]
        if p.get("section"): row["h"] = p["section"]
        if p.get("facs"): row["f"] = p["facs"]
        if p.get("full_ref") and p["full_ref"] != p["ref"]: row["n"] = p["full_ref"]
        if p.get("parent"): row["p"] = p["parent"]
        if p.get("pub"): row["u"] = p["pub"]
        data["passages"].append(row)

    OUT.mkdir(exist_ok=True)
    path = OUT / ("archive.local.json" if late else "archive.json")
    data["meta"]["local"] = late
    if late:
        data["meta"]["credits"].append({
            "what": "Late writings (1936–51), local copy for personal use",
            "who": "The Wittgenstein Archives at the University of Bergen (WAB), Interactive Dynamic Presentation",
            "license": "Academic, non-commercial, no redistribution (CLARIN ACA-NC-NORED)",
            "url": "https://wab.uib.no/transform/wab.php?modus=opsjoner"})
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)}  ({path.stat().st_size/1e6:.1f} MB, {len(passages)} passages)")


if __name__ == "__main__":
    sys.exit(main())
