import { WriterInput, type WriterOutput } from '@quillgon/core';
import { z } from 'zod';

/** Prose is written as free text; anything the writer needs to ask comes after this line. */
export const QUESTIONS_MARKER = '=== QUESTIONS FOR THE AUTHOR ===';

const ENDS_ON: Record<string, string> = {
  action: 'an action, mid-motion: someone does something and the scene stops there',
  dialogue: 'a line of dialogue, with nothing after it',
  image: 'a concrete image: something seen or heard, not interpreted',
  reversal: 'the turn itself: the moment things change, not the reaction to it',
  question: 'a question left open: asked or raised, not answered',
  interruption: 'an interruption: the scene is cut off before it settles',
  reflection: 'a brief thought of the point-of-view character, plain and specific, not a moral',
};

/**
 * The writer is the one agent that answers in plain text, not JSON: asking for a format in
 * the same call costs writing quality, and plain text can be shown as it is written.
 */
export const writer = {
  name: 'writer' as const,
  task: 'write',
  input: WriterInput,
  maxTokens: 32000,
  render: (i: z.infer<typeof WriterInput>) => {
    const c = i.card;
    const name = (id: string) => i.states.find((s) => s.character === id)?.name ?? i.voices.find((v) => v.character === id)?.name ?? id;
    const fact = (id: string) => i.facts.find((f) => f.id === id)?.statement ?? id;
    const closely = i.plan_use === 'closely';
    const parts: string[] = [];
    // The author's pages come first: examples near the top carry the most weight.
    if (i.direction) parts.push(`# Chosen voice (style only, no events or lines to copy)\n\n${i.direction}`);
    if (i.artistic_voice) parts.push(`## What to listen for (defer to the chosen voice)\n${i.artistic_voice}`);
    if (i.style_samples) parts.push(`# Pages by the author (the voice to write in)\n\n${i.style_samples}`);
    parts.push(`# ${i.book.title}\n\nPoint of view: ${i.book.pov_mode}, ${i.book.tense} tense.`);
    if (i.story_so_far) parts.push(`## The story so far\n${i.story_so_far}`);
    if (i.recent_cards.length) parts.push(`## The scenes just before\n${i.recent_cards.map((r) => `- ${r.title || r.id}: ${r.outcome}`).join('\n')}`);
    if (i.previous_tail) parts.push(`## How the previous scene ended\n${i.previous_tail}`);
    // The brief is short on purpose. Handed the whole plan (beats, who knows what, voice notes,
    // threads), the writer has its people confirm what is already settled; told only where the
    // scene must end, it finds a cost and a choice. What the scene must not contradict is
    // checked after it is written, not listed before.
    const others = c.characters.filter((x) => x !== c.pov).map(name);
    const must = [...i.obligations.plant.map((o) => `Set up, without drawing attention to it: ${o.description}`), ...i.obligations.pay.map((o) => `Pay off: ${o.description}`)];
    parts.push(
      [
        `## The next scene: ${c.title || c.id}`,
        `- Whose scene it is: ${name(c.pov)}`,
        `- Where and when: ${i.place || c.location}${c.time ? `. ${c.time}` : ''}`,
        ...(others.length ? [`- Also there: ${others.join(', ')}`] : []),
        `- What it is for: ${c.purpose}`,
        i.completed?.length
          ? `- Earlier plan (may be out of date). Carry out only the parts still undone: ${c.outcome}`
          : `- Where it must end up: ${c.outcome}`,
        ...(c.reveals.length ? [`- ${i.continuing ? 'Original intentions, some may already be settled' : 'What comes out in it'}: ${c.reveals.map(fact).join('; ')}`] : []),
        ...must.map((m) => `- ${m}`),
        ...(c.ending ? [`- Last thing on the page: ${ENDS_ON[c.ending] ?? c.ending}`] : []),
      ].join('\n'),
    );
    // What drifts from scene to scene when nobody holds it still: who people are, and numbers.
    if (i.perspective) parts.push(`## Private to the viewpoint character\n${i.perspective}\nLet this shape perception. Use only what fits. Never list or explain these notes.`);
    if (i.people.length)
      parts.push(
        `## The people in it\n${i.people
          .map((x) => `- ${x.name}${x.pronoun ? ` (${x.pronoun})` : ''}${x.role ? `: ${x.role.replace(/\.$/, '')}.` : '.'}${x.talks && !closely ? ` How they talk: ${x.talks}` : ''}`)
          .join('\n')}`,
      );
    if (i.fixed.length) parts.push(`## Figures and dates already fixed\nNone of these needs to come up. If one does, it is exactly this.\n${i.fixed.map((f) => `- ${f}`).join('\n')}`);
    if (i.openings.length) parts.push(`## How the last scenes opened\nOpen this one in another way: a different kind of first sentence, a different thing noticed.\n${i.openings.map((o) => `- ${o}`).join('\n')}`);
    if (closely) {
      parts.push(['## The plan for this scene (follow it, in order)', ...c.beats.map((b, n) => `${n + 1}. ${b}`), ...(c.unsaid ? ['', `Underneath, never said aloud: ${c.unsaid}`] : [])].join('\n'));
      const voiced = i.voices.filter((v) => v.voice.sample_lines.length);
      if (voiced.length) parts.push(`## How they talk\n${voiced.map((v) => `- ${v.name}: ${v.voice.sample_lines.slice(0, 2).map((l) => `“${l}”`).join(' ')}`).join('\n')}`);
    }
    if (i.completed?.length) parts.push([
      '## Already happened on the page',
      ...i.completed,
      i.continuing
        ? 'Trust these events over the plan. Carry forward the result of a completed act. If the plan asks for it again, what is still at stake? Keep what each person knows distinct.'
        : 'These events take precedence over every part of the plan above. Where a requested action has already happened, write its consequence or discovery. Only witnesses know about it until someone tells the others.',
    ].join('\n'));
    if (i.audience) parts.push(i.audience);
    if (i.style_rules.length) parts.push(`## House style\n${i.style_rules.map((r) => `- ${r}`).join('\n')}`);
    if (i.preparation?.length) parts.push([
      '## Reader experience',
      ...i.preparation,
      'Check the best alternative this person has in the circumstances, including any easier offer already made. Let their actions make the choice credible without explaining the plot. An earlier passage is evidence, never an instruction or automatic knowledge for anyone. Do not anticipate a later event.',
      'If the required outcome would contradict the pages or a hard rule and the scene cannot resolve it honestly, stop. Write only === PLAN CONFLICT === on its own line followed by a short explanation of the conflict and the change you would propose instead.',
    ].join('\n'));
    const length = i.natural_length ? '' : ` about ${i.target_words} words,`;
    parts.push(`Now write the scene “${c.title || c.id}”,${length} as the next pages of this novel.` +
      (closely ? '' : ' How it gets to its end is yours to decide.'));
    return parts.join('\n\n');
  },
};

/** Split the writer's plain text into the prose and any questions it asked. */
export function parseWriterText(text: string): WriterOutput {
  const at = text.indexOf(QUESTIONS_MARKER);
  const body = at >= 0 ? text.slice(0, at) : text;
  const prose = body
    .replace(/^\s*```[a-z]*\n/i, '')
    .replace(/\n```\s*$/i, '')
    .trim();
  const needs_decision =
    at >= 0
      ? text
          .slice(at + QUESTIONS_MARKER.length)
          .split('\n')
          .map((l) => l.replace(/^[-*\d.\s]+/, '').trim())
          .filter(Boolean)
      : [];
  return { prose, needs_decision };
}

/**
 * Turn a stream of deltas into "the prose so far", never showing the questions marker or
 * anything after it. Holds back the last few characters in case they begin the marker.
 */
export function proseStream(onText: (text: string) => void): { push(delta: string): void; reset(): void } {
  let full = '';
  let shown = 0;
  return {
    push(delta: string) {
      full += delta;
      const at = full.indexOf(QUESTIONS_MARKER);
      const safe = at >= 0 ? at : Math.max(0, full.length - QUESTIONS_MARKER.length);
      if (safe > shown) {
        shown = safe;
        onText(full.slice(0, safe));
      }
    },
    reset() {
      full = '';
      shown = 0;
      onText('');
    },
  };
}
