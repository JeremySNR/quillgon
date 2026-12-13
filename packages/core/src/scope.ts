import type { ReaderLogEntry } from './agents/contracts.js';
import { cosine, LocalEmbedder } from './embed.js';
import type { Project } from './project.js';
import { sceneOrder } from './project.js';

/**
 * Context budgets. Prompts must grow with the scene, not with the book: at novel length
 * the fact glossary, the reader's log and the style samples would otherwise dominate
 * every call (see scripts/scale-check.ts).
 */
export const BUDGET = {
  /** Facts sent to the extractor, planner and reviser once the glossary outgrows this. */
  facts: 80,
  /** Characters of style samples sent to the writer. */
  styleSamples: 6000,
  /** Samples per writing call when the file holds more than fit. */
  sampleCount: 4,
  /** Words of the previous scene the writer sees: its ending, to join on to. */
  previousTailWords: 260,
  /** Characters of the writer's "story so far". */
  storySoFar: 5000,
  /** Reader log entries shown in full; older ones are folded into a summary. */
  readerWindow: 6,
};

const embedder = new LocalEmbedder(256);
const vectors = new Map<string, number[]>();
const vec = (text: string) => {
  let v = vectors.get(text);
  if (!v) {
    if (vectors.size > 20000) vectors.clear();
    vectors.set(text, (v = embedder.embedOne(text)));
  }
  return v;
};

/**
 * The facts worth sending for a task: every fact the task names (`must`), then the
 * glossary ranked by similarity to `query`, up to `limit`. Small glossaries go whole.
 * `prefer` facts (e.g. ones no scene has revealed yet) get a ranking boost.
 */
export function relevantFacts(p: Project, opts: { must?: Iterable<string>; query: string; limit?: number; prefer?: Set<string> }) {
  const all = p.factGlossary.facts;
  const limit = opts.limit ?? BUDGET.facts;
  if (all.length <= limit) return all;
  const must = new Set(opts.must ?? []);
  const picked = all.filter((f) => must.has(f.id));
  const room = limit - picked.length;
  if (room <= 0) return picked;
  // Queries are one-off (they include scene text): embed them uncached; cache fact vectors only.
  const q = embedder.embedOne(opts.query);
  const ranked = all
    .filter((f) => !must.has(f.id))
    .map((f) => ({ f, score: cosine(q, vec(`${f.id.replace(/-/g, ' ')} ${f.statement}`)) + (opts.prefer?.has(f.id) ? 0.15 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, room)
    .map((x) => x.f);
  const keep = new Set([...picked, ...ranked].map((f) => f.id));
  return all.filter((f) => keep.has(f.id)); // glossary order, for stable prompts
}

/** Facts no scene reveals yet: the planner most needs these to place reveals. */
export function unrevealedFacts(p: Project): Set<string> {
  const revealed = new Set([...p.scenes.values()].flatMap((s) => s.card.reveals));
  return new Set(p.factGlossary.facts.map((f) => f.id).filter((id) => !revealed.has(id)));
}

/** Cut text to about n characters at a paragraph (or word) boundary. */
export function clip(text: string, n: number): string {
  if (text.length <= n) return text;
  const cut = text.slice(0, n);
  const para = cut.lastIndexOf('\n\n');
  return (para > n * 0.5 ? cut.slice(0, para) : cut.slice(0, cut.lastIndexOf(' '))).trimEnd() + '\n\n[…]';
}

/**
 * The book before this scene, compressed: each earlier chapter as its title and summary,
 * then this chapter's earlier scenes as their planned outcomes (the three scenes right
 * before are sent as cards separately). Deterministic, from the graph: no model call.
 * When it is over budget, the oldest chapters go first.
 */
export function storySoFar(p: Project, sceneId: string, maxChars = BUDGET.storySoFar, past?: (id: string) => string): string {
  const chapters = p.structure.acts.flatMap((a) => a.chapters.map((c) => ({ ...c, act: a.title || a.id })));
  const ci = chapters.findIndex((c) => c.scenes.includes(sceneId));
  if (ci < 0) return '';
  const order = sceneOrder(p);
  const recent = new Set(order.slice(Math.max(0, order.indexOf(sceneId) - 3), order.indexOf(sceneId)));
  const lines: string[] = [];
  for (const c of chapters.slice(0, ci)) {
    const outcomes = past
      ? c.scenes.filter((s) => !recent.has(s) && p.scenes.get(s)?.prose).map(past).filter(Boolean).join(' ')
      : c.scenes.map((s) => p.scenes.get(s)?.card.outcome).filter(Boolean).join(' ');
    // Recent pages have their own section. A chapter synopsis may still promise an abandoned outcome.
    if (past && !outcomes) continue;
    lines.push(`- ${c.title || c.id}: ${(past ? outcomes : c.summary || outcomes) || '(no summary)'}`);
  }
  const here = chapters[ci];
  const before = here.scenes.slice(0, here.scenes.indexOf(sceneId)).filter((s) => !recent.has(s));
  if (before.length) lines.push(`- ${here.title || here.id}, so far: ${before.map((s) => past?.(s) || p.scenes.get(s)?.card.outcome || p.scenes.get(s)?.card.title).filter(Boolean).join(' ')}`);
  let out = lines.join('\n');
  while (out.length > maxChars && lines.length > 1) {
    lines.shift();
    out = `- (earlier chapters omitted)\n${lines.join('\n')}`;
  }
  return out.length > maxChars ? clip(out, maxChars) : out;
}

/** The end of a scene: its last paragraphs, up to about n words. What the next scene joins on to. */
export function tail(text: string, words = BUDGET.previousTailWords): string {
  const paras = text.trim().split(/\n\s*\n/);
  const out: string[] = [];
  let n = 0;
  for (let i = paras.length - 1; i >= 0; i--) {
    const w = paras[i].split(/\s+/).length;
    if (out.length && n + w > words) break;
    out.unshift(paras[i]);
    n += w;
  }
  return (out.length < paras.length ? '[…]\n\n' : '') + out.join('\n\n');
}

/** A samples file as separate samples: by heading where it has them, else in runs of paragraphs. */
export function splitSamples(raw: string): string[] {
  const text = raw.trim();
  if (!text) return [];
  const byHeading = text.split(/\n(?=#{1,3} )/).map((s) => s.trim()).filter(Boolean);
  if (byHeading.length >= 4) return byHeading;
  const out: string[] = [];
  let cur = '';
  for (const para of text.split(/\n\s*\n/)) {
    if (cur && cur.length + para.length > 1400) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${para}` : para;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * The author's pages for one writing call. A small file goes whole. A large one is cut to
 * a few samples, chosen from those least like the scene in subject (samples that match the
 * scene's content get copied, not learned from) and rotated by scene and draft, so the
 * writer is never anchored on the same pages twice running.
 */
export function pickSamples(raw: string, query: string, rotate: number, maxChars = BUDGET.styleSamples, n = BUDGET.sampleCount): string {
  if (raw.length <= maxChars) return raw.trim();
  const parts = splitSamples(raw);
  if (parts.length <= n) return clip(raw, maxChars);
  const q = embedder.embedOne(query);
  const ranked = parts.map((text, i) => ({ text, i, sim: cosine(q, vec(text)) })).sort((a, b) => a.sim - b.sim);
  const pool = ranked.slice(0, Math.max(n, Math.ceil(parts.length * 0.6)));
  const picked: typeof pool = [];
  let size = 0;
  for (let k = 0; k < pool.length && picked.length < n; k++) {
    const s = pool[(((rotate % pool.length) + pool.length) % pool.length + k) % pool.length];
    if (picked.length && size + s.text.length > maxChars) continue;
    picked.push(s);
    size += s.text.length;
  }
  return clip(picked.sort((a, b) => a.i - b.i).map((s) => s.text).join('\n\n'), maxChars);
}

/**
 * How many scenes a book of this length should have. A scene is a unit of change, and one that
 * changes something real needs room: under ~1,200 words a scene is a beat, and a book of beats
 * reads as a summary. About 2,000 words each, never fewer than 1,300 or more than 3,000.
 */
export const SCENE_WORDS = { ideal: 2000, min: 1300, max: 3000 };

export function sceneBudget(targetWords: number): { ideal: number; min: number; max: number } {
  const ideal = Math.max(1, Math.round(targetWords / SCENE_WORDS.ideal));
  return { ideal, min: Math.max(1, Math.ceil(targetWords / SCENE_WORDS.max)), max: Math.max(ideal, Math.floor(targetWords / SCENE_WORDS.min)) };
}

/**
 * Scene counts per chapter brought inside the budget, keeping their proportions: a planner
 * that splits the book into seventy short scenes gets about twenty fuller ones instead.
 * Counts already in range are left alone.
 */
export function fitSceneCounts(counts: number[], targetWords: number, cap = 8): number[] {
  const total = counts.reduce((n, c) => n + c, 0);
  const b = sceneBudget(targetWords);
  if (!counts.length || (total >= b.min && total <= b.max)) return counts;
  const want = Math.max(b.ideal, counts.length);
  // Largest-remainder rounding, so the total lands on the budget exactly; every chapter keeps at least one.
  const raw = counts.map((c) => (c / total) * want);
  const out = raw.map((r) => Math.min(cap, Math.max(1, Math.floor(r))));
  let left = want - out.reduce((n, c) => n + c, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && k < order.length * cap; k++) {
    const i = order[k % order.length].i;
    if (out[i] < cap) (out[i]++, left--);
  }
  for (let k = 0; left < 0 && k < order.length * cap; k++) {
    const i = order[order.length - 1 - (k % order.length)].i;
    if (out[i] > 1) (out[i]--, left++);
  }
  return out;
}

/** Target length per scene, the same everywhere: the book's target over its planned scenes. */
export function wordsPerScene(p: Project): number {
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  const planned = chapters.reduce((n, c) => n + (c.scenes.length || c.planned_scenes || 1), 0);
  return Math.round(p.book.target_words / Math.max(planned, 1) / 50) * 50 || 1200;
}

export interface ReaderMemory {
  scenes_read: number;
  predictions: string[];
  open_confusions: { id: string; text: string }[];
}

/**
 * The reader's memory for the next scene: the latest entries in full, and from everything
 * older only what still matters (predictions, confusions not yet resolved). Keeps the
 * reader's cost linear in the book's length rather than quadratic.
 */
export function readerWindow(log: ReaderLogEntry[], window = BUDGET.readerWindow): { recent: ReaderLogEntry[]; earlier: ReaderMemory | null } {
  if (log.length <= window) return { recent: log, earlier: null };
  const older = log.slice(0, log.length - window);
  const resolved = new Set(log.flatMap((e) => e.resolved_confusions));
  return {
    recent: log.slice(-window),
    earlier: {
      scenes_read: older.length,
      predictions: [...new Set(older.flatMap((e) => e.predictions))].slice(-15),
      open_confusions: older.flatMap((e) => e.confusions).filter((c) => !resolved.has(c.id)).slice(-10),
    },
  };
}
