import { ContinuityInput, ContinuityOutput, ProofInput, ProofOutput } from '@quillgon/core';
import { defineAgent, json } from '../define.js';

export const continuity = defineAgent({
  name: 'continuity',
  task: 'continuity',
  input: ContinuityInput,
  output: ContinuityOutput,
  render: (i) =>
    [
      `## Scene ${i.a.id}: ${i.a.card.title}\n${i.a.prose}`,
      json('Character states at the end of the first scene', i.states),
      `## Scene ${i.b.id}: ${i.b.card.title}\n${i.b.prose}`,
    ].join('\n\n'),
});

/** The same checker with the whole book in front of it: what one scene says against another, and what the book does too often. */
export const proof = defineAgent({
  name: 'continuity',
  task: 'proof',
  input: ProofInput,
  output: ProofOutput,
  maxTokens: 12000,
  tier: 'frontier',
  render: (i) =>
    [
      `## The whole book\nEvery scene of “${i.title}” follows, in order, each under its id. Proofread the whole book, as your instructions describe.`,
      i.people.length ? `## The people, as the author's notes have them\n${i.people.map((x) => `- ${x.name}${x.pronoun ? ` (${x.pronoun})` : ''}${x.role ? `: ${x.role}` : ''}`).join('\n')}` : '',
      ...i.scenes.map((s) => `## Scene ${s.id}${s.title ? `: ${s.title}` : ''}\n${s.prose}`),
    ]
      .filter(Boolean)
      .join('\n\n'),
});
