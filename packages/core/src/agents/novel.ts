import { z } from 'zod';
import { Discovery, Id, TurningLink, SceneCard } from '../schemas/index.js';
import { KnowledgeEvidence, KnowledgeQuestion, Redraft } from './editor.js';

const text = z.string().trim().min(1);
const note = text.max(1600);
export const TrialPages = z.object({
  pages: z.array(z.object({ title: text.max(180), prose: text.max(8000) })).min(2).max(3),
});
export type TrialPages = z.infer<typeof TrialPages>;
export const TrialReading = z.object({
  evidence: z.array(z.object({ page: z.number().int().min(1).max(3), quote: text.max(350), discovery: note })).min(2).max(4),
  let_go: note,
  direction: Discovery,
});
export type TrialReading = z.infer<typeof TrialReading>;

export const Preparation = z.object({ reading: note, links: z.array(TurningLink).max(16) });
export type Preparation = z.infer<typeof Preparation>;
export const StudyOptions = z.object({
  focus: z.string().trim().max(2000).default(''),
  budgetUSD: z.number().min(.01).max(100).default(1),
});
export const ReshapeOptions = StudyOptions.extend({
  budgetUSD: z.number().min(.01).max(100).default(3),
  maxScenes: z.number().int().min(1).max(100).default(6),
  polish: z.boolean().default(true),
});
export type ReshapeOptions = z.infer<typeof ReshapeOptions>;

// The model can propose changes only through these operations. No paths, lock
// fields, state snapshots, file deletion commands or arbitrary project patches.
const SourceQuote = z.object({ scene: Id, quote: text.max(400) });
export const SceneTask = z.object({
  scene: Id, title: text.max(180), pov: Id, characters: z.array(Id).min(1), location: Id,
  time: z.string().max(150), purpose: note, outcome: note, change: note, words: z.number().int().min(50).max(6000),
});
export type SceneTask = z.infer<typeof SceneTask>;
export const ReshapePlan = z.object({
  discovery: note, evidence: SourceQuote, protect: SourceQuote,
  proposal: note, tradeoff: note,
  writes: z.array(SceneTask).max(100),
  placements: z.array(z.object({
    scene: Id, anchor: Id, side: z.enum(['before', 'after']), chapter: text.max(180).nullable(), reason: note,
  })).max(100),
  cuts: z.array(z.object({ scene: Id, into: Id.nullable(), reason: note })).max(100),
  people: z.array(z.object({ id: Id, name: text.max(120), role: note, want: note, speech: note })).max(8),
  places: z.array(z.object({ id: Id, name: text.max(200) })).max(12),
  turns: z.array(z.object({ id: Id, description: note })).max(20),
  retire: z.array(Id).max(100),
});
export type ReshapePlan = z.infer<typeof ReshapePlan>;

export const StructuralReading = z.object({
  effect: note, risks: z.array(note).max(12),
  conflicts: z.array(z.object({ scene: Id, problem: note })).max(20),
  evidence: z.array(KnowledgeEvidence).max(6).optional(),
});
export type StructuralReading = z.infer<typeof StructuralReading>;
const ActionQuestion = z.object({
  scene: Id, character: Id, name: text, fact: Id, statement: text, events: z.array(text).min(1),
});
export type ActionQuestion = z.infer<typeof ActionQuestion>;
export const ActionReading = z.object({
  actions: z.array(z.object({
    scene: Id, character: Id, fact: Id, event: z.number().int().positive(), quote: text.max(750), reason: note,
  })).max(6),
});
export type ActionReading = z.infer<typeof ActionReading>;
export const BookChoice = z.object({
  prefer: z.enum(['A', 'B', 'tie']), reason: note, loss: note,
  a: text.max(320), b: text.max(320),
});
export type BookChoice = z.infer<typeof BookChoice>;

const Brief = z.object({ brief: text, focus: z.string() });
export const NovelContracts = {
  trials: { input: Brief, output: TrialPages },
  discover: { input: Brief.extend(TrialPages.shape), output: TrialReading },
  prepare: { input: Brief.extend({ scenes: z.array(SceneCard).min(2) }), output: Preparation },
  reshape: {
    input: Brief.extend({
      maxScenes: z.number(), scenes: z.array(z.object({ card: SceneCard, editable: z.boolean(), prose: text, chapter: Id })),
    }), output: ReshapePlan,
  },
  rebuild: {
    input: z.object({
      task: SceneTask, original: z.string(), context: text, focus: z.string(), style: z.string(),
      keep: z.string(), proposal: text,
    }), output: Redraft,
  },
  check: { input: z.object({ manuscript: text, obligations: z.string(), proposed: text, knowledge: z.array(KnowledgeQuestion).optional() }), output: StructuralReading },
  inspect: { input: z.object({ pages: text, questions: z.array(ActionQuestion).min(1).max(6) }), output: ActionReading },
  compare: { input: z.object({ a: text, b: text, shared: z.string().optional() }), output: BookChoice },
};
export type NovelAgents = {
  [K in keyof typeof NovelContracts]: (input: z.infer<typeof NovelContracts[K]['input']>) => Promise<z.infer<typeof NovelContracts[K]['output']>>
};
