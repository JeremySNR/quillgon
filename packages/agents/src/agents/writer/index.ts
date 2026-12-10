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
    const parts: string[] = [];
    // The author's pages come first: examples near the top carry the most weight.
    if (i.style_samples) parts.push(`# Pages by the author (the voice to write in)\n\n${i.style_samples}`);
    parts.push(`# The manuscript: ${i.book.title}\n\nPoint of view: ${i.book.pov_mode}, ${i.book.tense} tense.`);
    if (i.story_so_far) parts.push(`## The story so far\n${i.story_so_far}`);
    if (i.recent_cards.length) parts.push(`## The scenes just before\n${i.recent_cards.map((r) => `- ${r.title || r.id}: ${r.outcome}`).join('\n')}`);
    if (i.previous_tail) parts.push(`## How the previous scene ended\n${i.previous_tail}`);
    parts.push(
      [
        `## The next scene: ${c.title || c.id}`,
        `- POV: ${c.pov}`,
        `- Where: ${c.location}`,
        `- When: ${c.time}`,
        `- Purpose: ${c.purpose}`,
        `- Characters present: ${c.characters.join(', ')}`,
        `- Reveals (exactly these): ${c.reveals.join(', ') || 'nothing new'}`,
        `- Who speaks of what: ${c.mentions.map((m) => `${m.character} → ${m.fact}`).join('; ') || 'none'}`,
        `- Outcome: ${c.outcome}`,
        ...(c.unsaid ? [`- What stays unsaid (play it, never state it): ${c.unsaid}`] : []),
        ...(c.ending ? [`- Ends on: ${ENDS_ON[c.ending] ?? c.ending}`] : []),
        '',
        'Beats, in order:',
        ...c.beats.map((b, n) => `${n + 1}. ${b}`),
      ].join('\n'),
    );
    if (i.facts.length) parts.push(`## Facts in play\n${i.facts.map((f) => `- \`${f.id}\`: ${f.statement}`).join('\n')}`);
    parts.push(
      `## Where everyone stands as the scene opens\n${i.states
        .map((s) =>
          s.snapshot
            ? `- **${s.name}** knows: ${s.snapshot.knows.join(', ') || 'nothing yet'}; wants: ${s.snapshot.wants || 'none'}; feels: ${Object.entries(s.snapshot.feels).map(([k, v]) => `${v} toward ${k}`).join(', ') || 'none'}; at: ${s.snapshot.location ?? 'unknown'}`
            : `- **${s.name}**: first appearance`,
        )
        .join('\n')}`,
    );
    parts.push(
      `## Voices\n${i.voices
        .map((v) => `### ${v.name}\nPatterns: ${v.voice.speech_patterns.join('; ')}\nSample lines: ${v.voice.sample_lines.map((l) => `“${l}”`).join(' ')}\nNot their way of talking: ${v.voice.avoid.join('; ')}\n${v.voice.notes}`)
        .join('\n\n')}`,
    );
    if (i.threads.length) parts.push(`## Threads this scene touches\n${i.threads.map((t) => `- ${t.title || t.id} (${t.kind}): ${t.description}`).join('\n')}`);
    const ob = i.obligations;
    if (ob.plant.length) parts.push(`## Plant in this scene (setups the book must later pay off)\n${ob.plant.map((o) => `- [${o.kind}] ${o.description}`).join('\n')}`);
    if (ob.pay.length) parts.push(`## Pay off in this scene\n${ob.pay.map((o) => `- [${o.kind}] ${o.description}`).join('\n')}`);
    if (ob.keep_open.length) parts.push(`## Still open (keep alive, do not resolve)\n${ob.keep_open.map((o) => `- ${o.description}`).join('\n')}`);
    if (i.style_rules.length) parts.push(`## Style sheet (checked by code)\n${i.style_rules.map((r) => `- ${r}`).join('\n')}`);
    if (i.similar_scenes.length) parts.push(`## Ground already covered elsewhere in the book\n${i.similar_scenes.map((s) => `- ${s.id}: ${s.summary}`).join('\n')}`);
    parts.push(`Now write the scene “${c.title || c.id}”, about ${i.target_words} words, as the next pages of this manuscript.`);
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
