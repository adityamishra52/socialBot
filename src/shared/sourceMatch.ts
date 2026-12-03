// Which of the author's sources fit which part of a book: by the distinctive words they share.
// Used to give each chapter its best-matching material first, and by the Sources tab to show
// where each source fits. No AI call: plain word counting, so it is free and instant.

const STOP = new Set(("a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours "
  + "however therefore thus also may might must shall one two three first second new used using use based study studies chapter section book author").split(" "));

/** Distinctive words of a text with their counts (lower case, 4+ letters, no stop words). */
export function termCounts(text: string, limit = 200_000) {
  const counts = new Map<string, number>();
  for (const word of String(text || "").slice(0, limit).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]{3,}/gu) || []) {
    if (STOP.has(word) || /^\d+$/.test(word)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return counts;
}

/** The `n` most frequent distinctive words. */
export function topTerms(text: string, n = 40) {
  return [...termCounts(text)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([w]) => w);
}

/** How well `text` (or its counted words) fits a source's key words: the share of them it uses, 0..1. */
export function matchScore(sourceTerms: string[], text: string | Map<string, number>) {
  if (!sourceTerms.length) return 0;
  const counts = typeof text === "string" ? termCounts(text) : text;
  return sourceTerms.filter((t) => counts.has(t)).length / sourceTerms.length;
}

/** Sources sorted best match first for `text` (stable for equal scores). */
export function rankSources<T extends { text?: string; label?: string }>(sources: T[] | undefined, text: string): T[] {
  const list = sources || [];
  if (list.length < 2 || !text) return list;
  const wanted = topTerms(text, 30);
  return list.map((s, i) => ({ s, i, score: matchScore(wanted, `${s.label || ""} ${s.text || ""}`) }))
    .sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.s);
}

/**
 * The chapters (1-based) a source fits best, strongest first: those sharing at least `min` of its
 * key words. Pass each chapter's termCounts when matching several sources against one book.
 */
export function chaptersFor(sourceText: string, chapters: (string | Map<string, number>)[], min = 0.25) {
  const terms = topTerms(sourceText, 40);
  if (terms.length < 5) return [];
  return chapters.map((text, i) => ({ n: i + 1, score: matchScore(terms, text) }))
    .filter((c) => c.score >= min).sort((a, b) => b.score - a.score).slice(0, 8).map((c) => ({ chapter: c.n, score: Math.round(c.score * 100) / 100 }));
}
