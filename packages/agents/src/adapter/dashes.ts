/**
 * No agent ever writes an em dash. The prompts say so; this is the backstop for the ones that
 * slip through. Fields that quote the author's own text back word for word keep it exactly,
 * because the engine matches them against that text.
 */
const VERBATIM = new Set(['find', 'quote', 'quotes', 'verbatim', 'keep', 'evidence', 'opens', 'closes', 'a', 'b']);

/** Rewrite em dashes (and spaced en dashes used as em dashes) as ordinary punctuation. */
export function undash(text: string): string {
  if (!/—|\s–\s/.test(text)) return text;
  return (
    text
      // Cut-off speech or a trailing dash: "I—" becomes "I…".
      .replace(/[ \t]*(?:—|\s–)[ \t]*(?=["”’)\]]|\n|$)/g, '…')
      // A dash opening a line or a quotation is dropped.
      .replace(/(^|\n|["“‘(])[ \t]*(?:—|–\s)[ \t]*/g, '$1')
      // Anywhere else it is a pause: a comma.
      .replace(/[ \t]*(?:—|\s–\s)[ \t]*/g, ', ')
      // Tidy what that leaves next to other punctuation.
      .replace(/,\s*([,.;:!?…])/g, '$1')
      .replace(/([;:!?…])\s*,/g, '$1')
  );
}

/** Undash every string in a parsed agent output, except fields that quote input verbatim. */
export function undashAll<T>(value: T): T {
  if (typeof value === 'string') return undash(value) as T;
  if (Array.isArray(value)) return value.map(undashAll) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = VERBATIM.has(k) ? v : undashAll(v);
    return out as T;
  }
  return value;
}
