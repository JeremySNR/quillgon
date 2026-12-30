import { DEFAULT_AGENT_TIERS, modelForTier, type AgentName, type ModelTier } from '../schemas/index.js';
import type { Project } from '../project.js';
import { sceneOrder } from '../project.js';
import type { GraphStore } from '../store.js';
import { writerContext } from '../context.js';
import { filmScale, filmSettings } from './film-plan.js';
import { BUDGET } from '../scope.js';

const TOKENS_PER_WORD = 1.35;

export interface EstimateLine {
  stage: string;
  agent: AgentName;
  model: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface Estimate {
  lines: EstimateLine[];
  total_usd: number;
  /** Extra calls in the planned workflow. In direct fiction this covers writing too. */
  adaptive_remaining_usd?: number;
  scenes_to_write: number;
  words_to_write: number;
}

/**
 * Price a full first draft from the structure, before writing starts. Rough by design:
 * per-scene context size and output length from the target word count, priced per agent tier.
 */
export function estimate(p: Project): Estimate {
  const tierOf = (a: AgentName): ModelTier => p.book.agents[a] ?? DEFAULT_AGENT_TIERS[a];
  // The scene writer may have a model of its own (book.models.writer).
  const cfg = (a: AgentName) => (a === 'writer' && p.book.models.writer ? p.book.models.writer : modelForTier(p.book.models, tierOf(a)));
  const line = (stage: string, agent: AgentName, calls: number, inTok: number, outTok: number): EstimateLine => {
    const c = cfg(agent);
    const cost = c.provider === 'codex' ? 0 : (calls * (inTok * (c.price_in ?? 0) + outTok * (c.price_out ?? 0))) / 1e6;
    return { stage, agent, model: c.model || (c.provider === 'codex' ? 'Codex account default' : 'Unspecified model'), calls, input_tokens: calls * inTok, output_tokens: calls * outTok, cost_usd: Math.round(cost * 100) / 100 };
  };
  const order = sceneOrder(p);
  if (p.book.kind === 'screenplay') {
    const { pages, dialogue_pass, two_takes, story_check } = filmSettings(p.book);
    const scale = filmScale(pages);
    const remaining = order.length ? order.filter((s) => !p.scenes.get(s)?.prose?.body.trim()).length : scale.scenes;
    const lines: EstimateLine[] = [];
    if (!order.length) {
      lines.push(line('film treatment', 'planner', 1, 1900, scale.sequences > 1 ? 11500 : 4700));
      lines.push(line('scene plans', 'planner', scale.sequences, 4500, 5000));
      if (story_check) lines.push(line('audience questions', 'reader', 1, 4700 + scale.scenes * 140, Math.min(2600, 280 + pages * 30)));
      if (scale.sequences > 1 || story_check) lines.push(line('story and continuity pass', 'planner', 1, (story_check ? 6500 : 4700) + scale.scenes * 140, scale.sequences > 1 ? 7900 : 1900));
    }
    if (remaining) {
      lines.push(line('Fountain drafts', 'writer', remaining, 2800, 1300));
      lines.push(line('length corrections (estimated)', 'writer', Math.ceil(remaining / 2), 3300, 1300));
      if (two_takes) {
        lines.push(line('second takes and length corrections', 'writer', Math.ceil(remaining * 1.5), 3000, 1300));
        lines.push(line('blind scene comparisons', 'judge', 2 * remaining, 2300, 450));
      }
      if (dialogue_pass) {
        lines.push(line('table reads', 'reader', remaining, 3600, 1000));
        const linked = new Set<string>();
        if (story_check) for (const id of order) {
          const film = p.scenes.get(id)?.card.film;
          if (film?.callbacks?.length) linked.add(id);
          for (const q of film?.story ?? []) { linked.add(id); linked.add(q.setup); }
        }
        const observed = order.length
          ? order.filter((id) => linked.has(id) && !p.scenes.get(id)?.prose?.body.trim()).length
          : story_check ? Math.min(remaining, 2 * (Math.min(12, Math.ceil(pages / 6)) + (scale.sequences > 1 ? 6 : 0))) : 0;
        if (observed) lines.push(line('story evidence and rechecks (estimated)', 'reader', observed + Math.ceil(observed / 5), 1550, 300));
        const retries = Math.ceil(remaining / (story_check ? 8 : 15));
        lines.push(line('scene corrections (estimated)', 'writer', retries, 3700, 1300));
        lines.push(line('fresh scene reads (estimated)', 'reader', retries, 3600, 1000));
        lines.push(line('correction comparisons (estimated)', 'judge', retries * 2, 2300, 450));
        lines.push(line('blind edit comparisons', 'judge', 2 * remaining, 2100, 350));
      }
    }
    return { lines, total_usd: Math.round(lines.reduce((n, l) => n + l.cost_usd, 0) * 100) / 100, scenes_to_write: remaining, words_to_write: 0 };
  }
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  const planned = chapters.reduce((n, c) => n + (c.scenes.length || c.planned_scenes || 0), 0) || Math.max(1, Math.round(p.book.target_words / 1500));
  const wordsPerScene = p.book.target_words / planned;
  const sceneOut = Math.round(wordsPerScene * TOKENS_PER_WORD);
  const unwritten = !chapters.length ? planned : order.filter((s) => !p.scenes.get(s)!.prose).length + chapters.filter((c) => !c.scenes.length).reduce((n, c) => n + (c.planned_scenes || 2), 0);
  const lines: EstimateLine[] = [];
  const chaptersWithoutCards = chapters.filter((c) => !c.scenes.length).length;
  if (!chapters.length) {
    lines.push(line('plot points', 'planner', 1, 4000, 3000));
    lines.push(line('structure (3 alternatives)', 'planner', 3, 8000, 5000));
    lines.push(line('voice sheets', 'planner', 1, 3000, 2500));
  }
  if (chaptersWithoutCards || !chapters.length) {
    const n = chaptersWithoutCards || Math.max(1, Math.round(planned / 3));
    lines.push(line('scene cards (2 alternatives per chapter)', 'planner', n, 12000, 6000));
  }
  if (unwritten) {
    // Measure the writer's real context on scenes that have cards; fall back to a formula.
    const sample = order.filter((s) => !p.scenes.get(s)!.prose).slice(0, 5);
    const measured = sample.map((s) => Math.round(JSON.stringify(writerContext(p, s, null)).length / 4) + 1500); // + prompts
    const ctx = measured.length ? Math.round(measured.reduce((a, b) => a + b, 0) / measured.length) + sceneOut : 6000 + sceneOut * 2 + 3000;
    const factsCtx = Math.min(p.factGlossary.facts.length, BUDGET.facts) * 25;
    lines.push(line('prose', 'writer', unwritten, ctx, sceneOut));
    // Price the configured maximum. Repairs can finish early and skip comparisons.
    const rounds = unwritten * p.style.sheet.repair_passes;
    if (rounds) {
      lines.push(line('line edit', 'humaniser', rounds, sceneOut + 3000, 900));
      lines.push(line('judging the edit', 'judge', rounds * 2, sceneOut * 2 + 2500, 150));
    }
    lines.push(line('extraction', 'extractor', unwritten, sceneOut + 3500 + factsCtx, 1500));
  }
  // The reader sees one scene plus a fixed window of its log, so this is linear in scenes.
  lines.push(line('reader run', 'reader', unwritten || order.length, sceneOut + 400 * BUDGET.readerWindow + 1500, 500));
  const total = lines.reduce((n, l) => n + l.cost_usd, 0);
  return { lines, total_usd: Math.round(total * 100) / 100, scenes_to_write: unwritten, words_to_write: Math.round(unwritten * wordsPerScene) };
}

export interface CostSummary {
  total_usd: number;
  calls: number;
  /** Seconds spent waiting on models (calls made at once overlap, so this can exceed the clock). */
  seconds: number;
  by_agent: Record<string, { calls: number; cost_usd: number; input_tokens: number; output_tokens: number; seconds: number }>;
}

export function costSummary(store: GraphStore): CostSummary {
  const text = store.readReport('costs.jsonl') ?? '';
  const out: CostSummary = { total_usd: 0, calls: 0, seconds: 0, by_agent: {} };
  const secs = (ms: number) => Math.round(ms / 100) / 10;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as { agent: string; cost_usd: number; input_tokens: number; output_tokens: number; ms?: number };
    out.total_usd += r.cost_usd;
    out.calls++;
    const a = (out.by_agent[r.agent] ??= { calls: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0, seconds: 0 });
    a.seconds = secs(a.seconds * 1000 + (r.ms ?? 0));
    out.seconds = secs(out.seconds * 1000 + (r.ms ?? 0));
    a.calls++;
    a.cost_usd += r.cost_usd;
    a.input_tokens += r.input_tokens;
    a.output_tokens += r.output_tokens;
  }
  out.total_usd = Math.round(out.total_usd * 10000) / 10000;
  return out;
}
