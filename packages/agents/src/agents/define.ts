import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ZodType } from 'zod';
import { isLifeBook, type AgentName, type Book, type Intent, type ModelConfig, type ModelTier } from '@quillgon/core';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface AgentDef<I, O> {
  name: AgentName;
  /** Distinguishes jobs within one agent (planner.structures, reviser.card…). */
  task: string;
  input: ZodType<I>;
  output: ZodType<O>;
  render(input: I): string;
  maxTokens?: number;
  /** Tier for this task when the book has not routed the agent itself; else the agent's default. */
  tier?: ModelTier;
  /** Reasoning effort for this task, used with `tier` (a book's own routing keeps its tier's effort). */
  effort?: ModelConfig['effort'];
}

export function defineAgent<I, O>(def: AgentDef<I, O>): AgentDef<I, O> {
  return def;
}

/** Built-in prompt for an agent; a project may override it with prompts/<agent>.md. */
export const FILM_AGENTS: readonly AgentName[] = ['planner', 'writer', 'reader', 'reviser', 'judge'];
export function builtinPrompt(name: AgentName | 'shared' | 'shared-life', film = false): string {
  if (film && FILM_AGENTS.includes(name as AgentName)) return fs.readFileSync(path.join(here, 'screenplay', name + '.md'), 'utf8');
  const file = name === 'shared' || name === 'shared-life' ? path.join(here, `${name}.md`) : path.join(here, name, 'prompt.md');
  return fs.readFileSync(file, 'utf8');
}

export function loadPrompt(name: AgentName, projectDir?: string, film = false): string {
  if (projectDir) {
    const override = path.join(projectDir, 'prompts', `${name}.md`);
    if (fs.existsSync(override)) return fs.readFileSync(override, 'utf8');
  }
  return builtinPrompt(name, film);
}

/** The intent and its hard rules always go in the system prompt. */
export function intentBlock(intent: Intent, book?: Pick<Book, 'kind' | 'life' | 'title'> & Partial<Pick<Book, 'genre'>>, opts: { notes?: boolean } = {}): string {
  const lines = [book?.kind === 'screenplay' ? `# Film: ${book.title}` : '# This book'];
  const life = book && isLifeBook(book);
  if (book?.kind === 'screenplay' && book.genre) lines.push('Genre: ' + book.genre);
  if (life) {
    lines.push(`A ${book.kind === 'memoir' ? 'memoir' : 'life story'}${book.title ? `, "${book.title}"` : ''}, written for ${book.life.audience === 'family' ? 'family and friends' : 'publication'}.`);
    if (intent.premise) lines.push(`What it is really about: ${intent.premise}`);
  } else if (intent.premise) lines.push(`Premise: ${intent.premise}`);
  if (intent.themes.length) lines.push(`Themes: ${intent.themes.join('; ')}`);
  if (intent.tone) lines.push(`Tone: ${intent.tone}`);
  if (intent.ending_type) lines.push(`Ending: ${intent.ending_type}`);
  if (intent.hard_rules.length) {
    lines.push('', life ? '## Hard rules and topics off limits (never break these)' : '## Hard rules (never break these)');
    for (const r of intent.hard_rules) lines.push(`- ${r}`);
  }
  // The author's own ideas and notes, for the agents that plan: options to build from, not rules.
  if (opts.notes && intent.notes.trim()) {
    lines.push('', "## The author's notes and kept ideas", 'Ideas the author wants considered. They are not rules: use the strongest of them, and build scenes from them rather than leaving them out. Where a note is tentative ("possible", "may"), you may use it, change it or leave it.', '', intent.notes.trim());
  }
  return lines.join('\n');
}

export const json = (label: string, v: unknown) => `## ${label}\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\``;
