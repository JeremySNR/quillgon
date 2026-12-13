import { z } from 'zod';
import { Composition, Id, Intent, Portrait, VoiceDirection, CharacterBio, SceneCard } from '../schemas/index.js';

const text = z.string().trim().min(1);
export const EditorOptions = z.object({
  budgetUSD: z.number().min(.01).max(100).default(1),
  maxScenes: z.number().int().min(1).max(20).default(5),
  repetitions: z.boolean().default(true),
  pass: z.enum(['relationships', 'resistance']).optional(),
  focus: z.string().trim().max(2000).default(''),
});
export type EditorOptions = z.infer<typeof EditorOptions>;

export const EditorialInput = z.object({
  options: EditorOptions,
  scenes: z.array(z.object({ id: Id, title: z.string(), prose: text, editable: z.boolean() })),
  voice: z.string(),
  reactions: z.string().optional(),
});
export type EditorialInput = z.infer<typeof EditorialInput>;

export const Intervention = z.object({
  title: text,
  problem: text,
  solution: text,
  tradeoff: text,
  // Every element in this set is reviewed, previewed and applied together.
  changes: z.array(z.object({
    scene: Id,
    evidence: text,
    keep: text,
    change: text,
    cut: text,
  })).min(1).max(20),
});
export type Intervention = z.infer<typeof Intervention>;
export const EditorialLetter = z.object({
  strengths: text,
  repetitions: z.array(z.object({ scenes: z.array(Id).min(2), move: text, advice: text })).max(5),
  decisions: z.array(z.string()).max(5),
  proposals: z.array(Intervention).max(3),
});
export type EditorialLetter = z.infer<typeof EditorialLetter>;

export const RedraftInput = z.object({
  card: SceneCard,
  prose: text,
  assignment: Intervention,
  notes: z.string(),
  context: z.string(),
  style: z.string(),
  words: z.number(),
});
export const Redraft = z.object({
  prose: text,
  purpose: text,
  outcome: text,
  beats: z.array(text).min(1).max(8),
  summary: text,
});
export type Redraft = z.infer<typeof Redraft>;

export const KnowledgeQuestion = z.object({
  scene: Id,
  character: Id,
  name: text,
  fact: Id,
  statement: text,
  actor: text.optional(),
  sources: z.array(Id),
});
export type KnowledgeQuestion = z.infer<typeof KnowledgeQuestion>;
export const KnowledgeEvidence = z.object({
  scene: Id,
  character: Id,
  fact: Id,
  source: Id,
  quote: text,
  reason: text,
});
export const EditorialCheckInput = z.object({
  knowledge: z.array(KnowledgeQuestion).optional(),
  manuscript: text,
  originals: z.array(z.object({ scene: Id, prose: text })),
  proposals: z.array(Intervention),
  notes: z.string(),
});
export const EditorialCheck = z.object({
  evidence: z.array(KnowledgeEvidence).optional(),
  effect: text,
  remaining: z.array(z.string()),
  conflicts: z.array(z.object({ scene: Id, problem: text })),
});
export type EditorialCheck = z.infer<typeof EditorialCheck>;

export const PortraitInput = z.object({ cast: z.array(CharacterBio).min(1) });
export const PortraitOutput = z.object({ portraits: z.array(Portrait).min(1) });
export const DirectionsInput = z.object({
  opening: SceneCard,
  cast: z.array(z.object({ name: z.string(), role: z.string() })),
  style: z.string(),
  viewpoint: z.string(),
});
export const DirectionsOutput = z.object({ choices: z.array(VoiceDirection).length(2) });

export const Passage = z.object({
  link: text.max(100),
  scene: Id,
  first: z.number().int(),
  last: z.number().int(),
  opens: text,
  closes: text,
  replace: z.string().trim().max(12000),
  reason: text.max(1000),
});
export type Passage = z.infer<typeof Passage>;
export const PassagePlan = z.object({ reading: text, patches: z.array(Passage).max(16) });
export type PassagePlan = z.infer<typeof PassagePlan>;
export const PassageReview = z.object({
  restore: z.array(z.object({ id: z.number().int(), problem: text })).max(16),
});
export const PassageInput = z.object({
  manuscript: text, maxChanges: z.number().int().positive(), maxWords: z.number().int().positive(),
  maxScenes: z.number().int().positive(), focus: z.string(), voice: z.string(),
  pass: EditorOptions.shape.pass,
});

export const CompositionInput = z.object({
  title: z.string(), genre: z.string(), words: z.number(), pov: z.string(), tense: z.string(),
  intent: Intent.omit({ notes: true }),
  cast: z.array(CharacterBio.pick({ id: true, name: true, role: true })),
  scenes: z.array(SceneCard.pick({ id: true, title: true, pov: true, characters: true, purpose: true, outcome: true })).min(1),
});
export const EditorialContracts = {
  composition: { input: CompositionInput, output: Composition },
  passages: { input: PassageInput, output: PassagePlan },
  joins: { input: z.object({ manuscript: text }), output: PassageReview },
  letter: { input: EditorialInput, output: EditorialLetter },
  redraft: { input: RedraftInput, output: Redraft },
  assess: { input: EditorialCheckInput, output: EditorialCheck },
  portraits: { input: PortraitInput, output: PortraitOutput },
  directions: { input: DirectionsInput, output: DirectionsOutput },
};
export type EditorialAgents = {
  [K in keyof typeof EditorialContracts]: (input: z.infer<typeof EditorialContracts[K]['input']>) => Promise<z.infer<typeof EditorialContracts[K]['output']>>
};
