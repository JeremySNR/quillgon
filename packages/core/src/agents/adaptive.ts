import { z } from 'zod';
import { Id, SceneEnding, type BookKind, type FictionForm, type SceneCard } from '../schemas/index.js';

/** A reading has no access to the outline, names of the versions or the
 * intended effect. A reader can decline to predict, or like both passages. */
const note = z.string().trim().max(500);
const quote = z.string().trim().min(8).max(240);
export const AudienceRead = z.object({
  passage: quote, strength: note, impression: note, expectation: note, drift: note,
});
export type AudienceRead = z.infer<typeof AudienceRead>;
export const PageVote = z.object({
  a: quote, b: quote,
  winner: z.enum(['a', 'b', 'tie', 'neither']),
  reason: note.min(1),
  /** Transfer a technique, never the trial's facts. */
  voice: note, risk: note,
});
export type PageVote = z.infer<typeof PageVote>;
export interface PairInput {
  kind: BookKind;
  purpose: 'voice' | 'sequence' | 'repair' | 'benchmark';
  /** Optional open recommendation for a whole work, separate from writing decisions. */
  question?: 'open' | 'craft';
  before: string;
  a: string;
  b: string;
}

/** Narrow edits to unwritten directions. IDs, locations, facts, obligations,
 * actors, links and the exit into the rest of the work are not model output. */
export const Route = z.object({
  changes: z.array(z.object({
    id: Id, purpose: note.min(1), outcome: note.min(1), unsaid: note,
    beats: z.array(note.min(1)).max(10),
  })).max(4),
  reason: note.min(1),
});
export type Route = z.infer<typeof Route>;
export interface RouteInput {
  kind: BookKind;
  before: string;
  cards: SceneCard[];
  after: string;
  /** Exact requirements and event descriptions, including the protected exit. */
  fixed: string[];
  questions: string[];
  original: string;
  retry?: string[];
}
export const RouteCheck = z.object({
  safe: z.boolean(), passage: quote, reason: note.min(1),
});
export type RouteCheck = z.infer<typeof RouteCheck>;
export const Departure = z.object({
  safe: z.boolean(), passage: quote, reason: note.min(1),
  outcome: note, time: note, ending: z.union([SceneEnding, z.literal('')]),
});
export type Departure = z.infer<typeof Departure>;

/** Test one possible knowledge leak against the actual prose. The
 * observer gets no story plan or information about future revelations. */
export const Testimony = z.object({
  stance: z.enum(['knows', 'guess', 'bluff', 'repeats', 'unclear', 'absent']),
  passage: note, basis: note,
  listeners: z.array(z.object({ id: Id, passage: quote })).max(6),
});
export type Testimony = z.infer<typeof Testimony>;
export interface TestimonyInput {
  pages: string;
  speaker: string;
  claim: string;
  people: { id: string; name: string; aliases: string[] }[];
}
/** A brief and the writer's own pages, with no machine-generated directions. */
export interface FictionInput {
  form: FictionForm;
  brief: string;
  chapters: string[];
}
export interface AdaptiveAgents {
  fiction?(input: FictionInput, onText?: (text: string) => void): Promise<string>;
  testimony?(input: TestimonyInput): Promise<Testimony>;
  trial(input: { kind: BookKind; approach: 'close' | 'counterpoint'; pins: string[] }): Promise<string>;
  compare(input: PairInput): Promise<PageVote>;
  observe(input: { kind: BookKind; pages: string; memory: string }): Promise<AudienceRead>;
  develop(input: RouteInput): Promise<Route>;
  verify(input: { kind: BookKind; before: string; pages: string; fixed: string[]; after: string; questions: string[] }): Promise<RouteCheck>;
  reconcile(input: { before: string; after: string; fixed: string[]; card: SceneCard; pages: string; differences: string[] }): Promise<Departure>;
}
