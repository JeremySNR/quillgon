import type {
  Book,
  Chapter,
  Notebook,
  Question,
  Story,
  Session,
  MarginNote,
  Change,
  CharacterBio,
  CharacterVoice,
  ContinuityIssue,
  Contradiction,
  Fact,
  Impact,
  ImpactResult,
  Intent,
  PlotPoint,
  ProseMeta,
  ReaderReport,
  ProofReport,
  RippleData,
  RippleItem,
  SceneCard,
  StateSnapshot,
  Structure,
  StructureOutput,
  CardsOutput,
  SyncReport,
  SyncState,
  Thread,
  Timeline,
  Estimate,
  CostSummary,
  ExtractionResult,
  InterviewState,
  VoiceReport,
  Obligation,
  ObligationIssue,
  IdeaBoard,
  IdeaItem,
  StyleSheet,
  StyleViolation,
  StyleReport,
  Fingerprint,
  RuleSuggestion,
  Critique,
  CritiqueOutput,
  ShapeFinding,
  Predictability,
  TwistCheck,
} from '@quillgon/core';

export type {
  Book,
  Change,
  CharacterBio,
  CharacterVoice,
  ContinuityIssue,
  Contradiction,
  Fact,
  Impact,
  ImpactResult,
  Intent,
  PlotPoint,
  ProseMeta,
  ReaderReport,
  ProofReport,
  RippleData,
  RippleItem,
  SceneCard,
  StateSnapshot,
  Structure,
  StructureOutput,
  CardsOutput,
  SyncReport,
  SyncState,
  Thread,
  Timeline,
  Estimate,
  CostSummary,
  ExtractionResult,
  InterviewState,
  VoiceReport,
  Obligation,
  ObligationIssue,
  IdeaBoard,
  IdeaItem,
  StyleSheet,
  StyleViolation,
  StyleReport,
  Fingerprint,
  RuleSuggestion,
  Critique,
  CritiqueOutput,
  ShapeFinding,
  Predictability,
  TwistCheck,
  Notebook,
  Question,
  Story,
  Session,
  MarginNote,
  Chapter,
};

export interface SceneSummary {
  id: string;
  card: SceneCard;
  act: string;
  chapter: string;
  index: number;
  words: number;
  excerpt: string;
  sync: SyncState;
  contradictions: Contradiction[];
  issues: ContinuityIssue[];
  engagement: number | null;
  style: { enforced: number; guided: number; checked_at: string } | null;
  /** Open margin notes from the ghostwriter (life stories). */
  notes: number;
}

export interface CharacterEntry {
  id: string;
  bio: CharacterBio;
  voice: CharacterVoice;
  state: Record<string, StateSnapshot>;
}

/** Which speech recogniser dictation would use (packages/server/src/dictation.ts). */
export interface DictationStatus {
  ready: boolean;
  provider: 'openai' | 'local' | 'offline' | null;
  model: string;
  local: boolean;
  reason?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  started: string;
  ended: string | null;
  minutes: number;
  speaker: string;
  turns: number;
  summary: string;
}

/** Life stories only (null for a novel). */
export interface LifeSnapshot {
  stories: Story[];
  sessions: SessionSummary[];
  questions: Question[];
  notebook: Notebook;
}

export interface Snapshot {
  dir: string;
  life: LifeSnapshot | null;
  film?: ReturnType<import('@quillgon/core').Screenplay['summary']> | null;
  mode: 'offline' | 'live';
  dictation: DictationStatus;
  book: Book;
  compositionSource?: string;
  hasDiscovery?: boolean;
  hasPreparation?: boolean;
  intent: Intent;
  structure: Structure;
  scenes: SceneSummary[];
  unplaced: string[];
  plotPoints: PlotPoint[];
  threads: Thread[];
  obligations: Obligation[];
  obligationIssues: ObligationIssue[];
  idea: IdeaBoard;
  characters: CharacterEntry[];
  timeline: Timeline;
  locations: { id: string; name: string; description: string; near: string[] }[];
  facts: { id: string; statement: string }[];
  style: { samples: string; banned: string; sheet: StyleSheet };
  critique: { ran_at: string; findings: number } | null;
  issues: { severity: 'error' | 'warning'; file: string; path: string; message: string }[];
  continuity: { mechanical: ContinuityIssue[]; model: ContinuityIssue[]; ran_at: string | null };
  /** The system's own last week: failed, lowered and slow model calls, and what it repaired or fixed itself. */
  health: {
    calls: number;
    failed: HealthEvent[];
    lowered: HealthEvent[];
    slow: HealthEvent[];
    repairs: HealthEvent[];
    fixes: HealthEvent[];
    counts: { failed: number; lowered: number; slow: number; repairs: number; fixes: number };
  };
  voice: { ran_at: string; warnings: number } | null;
  reader: { id: string; pageStatus?: ReaderReport['pageStatus']; ran_at: string; mode: 'prose' | 'outline'; mean: number; predictions: number; confusions: number; boredom: { from: string; to: string; scenes: string[] }[] } | null;
  ripple: { id: string; description: string; state: string; round: number; cap: number; counts: Record<string, number> } | null;
  proposals: string[];
  branches: { current: string; all: string[] };
  costs: CostSummary;
  estimate: Estimate;
  directForm?: import('@quillgon/core').FictionForm | null;
  totals: { words: number; scenes: number; byStatus: Record<string, number>; bySync: Record<string, number> };
}

export interface SceneDetail {
  id: string;
  card: SceneCard;
  prose: { meta: ProseMeta; body: string } | null;
  facts: { facts: Fact[]; contradictions: Contradiction[]; unattributed?: string[] } | null;
  sync: SyncReport;
  prev: string | null;
  next: string | null;
  states: { character: string; before: StateSnapshot | null; after: StateSnapshot | null }[];
  /** The ghostwriter's margin notes (life stories). */
  notes: MarginNote[];
}

export interface HealthEvent {
  ts: string;
  agent?: string;
  scene?: string;
  message: string;
}

export interface Job {
  id: string;
  name: string;
  /** `stopped`: you asked it to stop and it did, keeping what was finished. */
  state: 'running' | 'done' | 'error' | 'stopped' | 'gone';
  stage: string;
  detail: string;
  /** The scene being worked on right now, and how far through a run of items the job is. */
  scene?: string;
  done?: number;
  total?: number;
  /** It can be stopped between items; and whether that has been asked. */
  stoppable?: boolean;
  stopping?: boolean;
  /** When the server started it (ms since the epoch). */
  started?: number;
  /** The API path that started it ("/pipeline/propose-cards") and the request's short fields. */
  path?: string;
  about?: Record<string, string | number | boolean>;
  result?: unknown;
  error?: string;
}

export interface Commit {
  hash: string;
  date: string;
  message: string;
  body: string;
}
