// A small English ↔ German glossary of Wittgenstein's working vocabulary.
// When "both languages" is on, a query word found here also searches its counterparts,
// so "meaning" finds Bedeutung and "Regel" finds rule.
const PAIRS = [
  ["meaning", "bedeutung"], ["meaning", "sinn"], ["sense", "sinn"], ["nonsense", "unsinn"], ["senseless", "sinnlos"],
  ["mean", "meinen"], ["means", "bedeutet"], ["understand", "verstehen"], ["understanding", "verstehen"], ["understood", "verstanden"],
  ["rule", "regel"], ["rules", "regeln"], ["follow", "folgen"], ["obey", "befolgen"],
  ["grammar", "grammatik"], ["grammatical", "grammatisch"], ["syntax", "syntax"],
  ["language", "sprache"], ["language-game", "sprachspiel"], ["languagegame", "sprachspiel"], ["game", "spiel"], ["games", "spiele"], ["chess", "schach"],
  ["use", "gebrauch"], ["usage", "gebrauch"], ["application", "anwendung"], ["apply", "anwenden"],
  ["picture", "bild"], ["image", "bild"], ["representation", "darstellung"], ["represent", "darstellen"], ["depict", "abbilden"], ["model", "modell"],
  ["proposition", "satz"], ["propositions", "satze"], ["sentence", "satz"], ["elementary", "elementar"],
  ["form", "form"], ["logical", "logisch"], ["logic", "logik"], ["structure", "struktur"],
  ["fact", "tatsache"], ["facts", "tatsachen"], ["state of affairs", "sachverhalt"], ["world", "welt"], ["reality", "wirklichkeit"], ["case", "fall"],
  ["object", "gegenstand"], ["objects", "gegenstande"], ["thing", "ding"], ["things", "dinge"], ["name", "name"], ["names", "namen"], ["sign", "zeichen"], ["symbol", "symbol"],
  ["truth", "wahrheit"], ["true", "wahr"], ["false", "falsch"], ["tautology", "tautologie"], ["contradiction", "kontradiktion"],
  ["show", "zeigen"], ["shows", "zeigt"], ["say", "sagen"], ["said", "gesagt"], ["silence", "schweigen"], ["inexpressible", "unaussprechlich"],
  ["negation", "verneinung"], ["inference", "schluss"], ["generality", "allgemeinheit"], ["general", "allgemein"],
  ["mathematics", "mathematik"], ["proof", "beweis"], ["prove", "beweisen"], ["number", "zahl"], ["numbers", "zahlen"], ["equation", "gleichung"],
  ["calculus", "kalkul"], ["calculation", "rechnung"], ["calculate", "rechnen"], ["infinite", "unendlich"], ["infinity", "unendlichkeit"], ["induction", "induktion"],
  ["geometry", "geometrie"], ["space", "raum"], ["arithmetic", "arithmetik"], ["contradiction", "widerspruch"],
  ["thought", "gedanke"], ["thoughts", "gedanken"], ["think", "denken"], ["thinking", "denken"], ["mind", "geist"], ["soul", "seele"], ["consciousness", "bewusstsein"],
  ["expectation", "erwartung"], ["expect", "erwarten"], ["wish", "wunsch"], ["intention", "absicht"], ["intend", "beabsichtigen"],
  ["will", "wille"], ["want", "wollen"], ["order", "befehl"], ["command", "befehl"], ["belief", "glaube"], ["believe", "glauben"],
  ["pain", "schmerz"], ["pains", "schmerzen"], ["private", "privat"], ["experience", "erlebnis"], ["experience", "erfahrung"], ["sensation", "empfindung"],
  ["feeling", "gefuhl"], ["imagination", "vorstellung"], ["imagine", "vorstellen"],
  ["see", "sehen"], ["seeing", "sehen"], ["colour", "farbe"], ["color", "farbe"], ["colours", "farben"], ["red", "rot"], ["green", "grun"], ["visual field", "gesichtsfeld"], ["aspect", "aspekt"],
  ["self", "ich"], ["subject", "subjekt"], ["solipsism", "solipsismus"],
  ["ethics", "ethik"], ["ethical", "ethisch"], ["value", "wert"], ["good", "gut"], ["god", "gott"], ["mystical", "mystische"], ["miracle", "wunder"], ["absolute", "absolut"], ["life", "leben"], ["death", "tod"],
  ["aesthetics", "asthetik"], ["beautiful", "schon"], ["religion", "religion"],
  ["philosophy", "philosophie"], ["philosophical", "philosophisch"], ["method", "methode"], ["problem", "problem"], ["clarification", "klarung"], ["misunderstanding", "missverstandnis"],
  ["metaphysics", "metaphysik"], ["perspicuous", "ubersichtlich"], ["overview", "ubersicht"],
  ["explanation", "erklarung"], ["explain", "erklaren"], ["definition", "definition"], ["ostensive", "hinweisend"], ["point", "zeigen"],
  ["concept", "begriff"], ["concepts", "begriffe"], ["family resemblance", "familienahnlichkeit"], ["similarity", "ahnlichkeit"], ["common", "gemeinsam"],
  ["time", "zeit"], ["memory", "gedachtnis"], ["remember", "erinnern"], ["memory", "erinnerung"], ["past", "vergangenheit"], ["future", "zukunft"], ["present", "gegenwart"],
  ["cause", "ursache"], ["causality", "kausalitat"], ["law of nature", "naturgesetz"], ["hypothesis", "hypothese"], ["probability", "wahrscheinlichkeit"], ["verification", "verifikation"],
  ["know", "wissen"], ["knowledge", "wissen"], ["doubt", "zweifel"], ["certainty", "gewissheit"], ["certain", "gewiss"], ["sure", "sicher"],
  ["behaviour", "benehmen"], ["behavior", "benehmen"], ["training", "abrichtung"], ["reading", "lesen"], ["read", "lesen"], ["learn", "lernen"], ["teach", "lehren"],
  ["word", "wort"], ["words", "worte"], ["sentence", "satz"], ["question", "frage"], ["answer", "antwort"], ["description", "beschreibung"], ["describe", "beschreiben"],
  ["possibility", "moglichkeit"], ["possible", "moglich"], ["necessity", "notwendigkeit"], ["necessary", "notwendig"], ["essence", "wesen"], ["essential", "wesentlich"],
  ["function", "funktion"], ["operation", "operation"], ["variable", "variable"], ["argument", "argument"],
  ["agreement", "ubereinstimmung"], ["interpretation", "deutung"], ["interpret", "deuten"], ["criterion", "kriterium"], ["system", "system"],
  ["speak", "sprechen"], ["speaking", "sprechen"], ["sentence", "satz"], ["tone", "ton"], ["music", "musik"], ["face", "gesicht"],
];

export function fold(s) {
  return s.toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

const MAP = new Map();
function add(a, b) {
  const k = fold(a);
  if (!MAP.has(k)) MAP.set(k, new Set());
  MAP.get(k).add(fold(b));
}
for (const [en, de] of PAIRS) { add(en, de); add(de, en); }
export const GLOSS_KEYS = [...MAP.keys()].filter((k) => !k.includes(" "));

/** Return counterpart terms in the other language (may be multi-word). */
export function translations(term) {
  const t = fold(term);
  const out = new Set();
  const look = (k) => { const s = MAP.get(k); if (s) s.forEach((x) => out.add(x)); };
  look(t);
  // crude plural / inflection folding
  for (const suf of ["s", "es", "en", "n", "e", "er"]) {
    if (t.length > suf.length + 3 && t.endsWith(suf)) look(t.slice(0, -suf.length));
  }
  out.delete(t);
  return [...out];
}
