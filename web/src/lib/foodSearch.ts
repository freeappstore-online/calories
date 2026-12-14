/** Lower-cased, trimmed, accent-folded text for search comparison ("  Crème " -> "creme") */
export function normalizeSearch(s: string): string {
  return s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

/** The words of a name or query, without punctuation */
export function searchWords(s: string): string[] {
  return normalizeSearch(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** A word and what it could be the plural of: "berries" -> berries, berrie, berri, berry */
function forms(word: string): string[] {
  if (word.length < 4 || !word.endsWith("s") || word.endsWith("ss")) return [word];
  return [word, word.slice(0, -1), ...(word.endsWith("es") ? [word.slice(0, -2)] : []), ...(word.endsWith("ies") ? [word.slice(0, -3) + "y"] : [])];
}

/** Same word, ignoring singular or plural */
export function sameWord(a: string, b: string): boolean {
  const other = forms(b);
  return forms(a).some((f) => other.includes(f));
}

/** True when every word of the query appears in one of the fields, in any order; a blank query matches everything */
export function matchesQuery(query: string, ...fields: string[]): boolean {
  if (normalizeSearch(query) === "") return true;
  const words = searchWords(query);
  return (
    words.length > 0 &&
    words.every((w) => fields.some((f) => normalizeSearch(f).includes(w) || searchWords(f).some((n) => sameWord(w, n))))
  );
}
