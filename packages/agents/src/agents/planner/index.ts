import { CardsInput, CardsOutput, CastVoicesInput, CastVoicesOutput, CharacterBio, PlotPointsInput, PlotPointsOutput, sceneBudget, SCENE_WORDS, StructureAlternative, StructureInput, StructureKind } from '@quillgon/core';
import { z } from 'zod';
import { defineAgent, json } from '../define.js';

export const plannerPlotPoints = defineAgent({
  name: 'planner',
  task: 'plot-points',
  input: PlotPointsInput,
  output: PlotPointsOutput,
  render: (i) =>
    [
      '# Task: plot points',
      `Target length: about ${i.target_words.toLocaleString('en')} words.`,
      json('Pinned plot points (fixed; keep ids, build around them)', i.pinned),
      json('Cast so far', i.cast),
      ...(i.discovery ? [json('Approved discoveries from trial pages. Use them to shape the turns while protecting the pinned events', i.discovery)] : []),
      'Propose the turning points that connect these into a whole story.',
    ].join('\n\n'),
});

/** One alternative per call, so the three are written at the same time and independently. */
export const OneStructureInput = StructureInput.extend({ kind: StructureKind });
export const OneStructureOutput = z.object({
  // Bios only: voice sheets are written for the structure the author picks, not for all three.
  alternative: StructureAlternative.extend({ characters: z.array(z.object({ bio: CharacterBio })) }),
  needs_decision: z.array(z.string()).default([]),
});

const KIND_BRIEF: Record<z.infer<typeof StructureKind>, string> = {
  obvious: 'the shape most readers would expect from this premise, done well',
  unexpected: 'a shape that breaks one major expectation (order, point of view, where the climax falls, who the story belongs to); say which one in the rationale',
  wildcard: 'a bolder bet that still honours every hard rule and pinned event',
};

/** The scene budget, in words the planner can act on. */
const scenes = (words: number) => {
  const b = sceneBudget(words);
  return `Scenes: about ${b.ideal} in the whole book (between ${b.min} and ${b.max}), so each runs about ${SCENE_WORDS.ideal.toLocaleString('en')} words. A scene is a whole unit of change with room to build, not a beat: put several beats and a turn in each, and do not split one event across scenes. Sum of scene_count across chapters must fall in that range.`;
};

export const plannerStructure = defineAgent({
  name: 'planner',
  task: 'structure',
  input: OneStructureInput,
  output: OneStructureOutput,
  maxTokens: 32000,
  render: (i) =>
    [
      `# Task: act and chapter structure, one alternative of kind "${i.kind}"`,
      `Write ${KIND_BRIEF[i.kind]}. Other alternatives are being written separately; make this one fully its own kind.`,
      `Target length: about ${i.target_words.toLocaleString('en')} words.`,
      scenes(i.target_words),
      json('Plot points', i.plot_points),
      json('Cast', i.cast),
      i.discovery && json('Approved discoveries. Build the chapters around this tension. Let the people in it alter the course of the story', i.discovery),
      i.avoid.length ? `## Already offered (do not repeat these shapes)\n${i.avoid.map((a) => `- ${a}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
});

export const plannerVoices = defineAgent({
  name: 'planner',
  task: 'voices',
  input: CastVoicesInput,
  output: CastVoicesOutput,
  maxTokens: 16000,
  render: (i) => ['# Task: voice sheets for the cast', json('Characters', i.characters)].join('\n\n'),
});

export const plannerCards = defineAgent({
  name: 'planner',
  task: 'cards',
  input: CardsInput,
  output: CardsOutput,
  // Medium effort: high took three to eight minutes a chapter and sometimes thought through
  // the whole limit without answering. A runaway now fails sooner and retries at low.
  effort: 'medium',
  maxTokens: 24000,
  render: (i) =>
    [
      `# Task: scene cards for chapter ${i.chapter.id}, two alternatives (obvious, unexpected)`,
      `## Chapter\n**${i.chapter.title}** (${i.chapter.scene_count} scenes, about ${i.words_per_scene} words each)\n\n${i.chapter.summary}`,
      `First scene id: s${String(i.first_scene_number).padStart(3, '0')}`,
      json('Plot points', i.plot_points),
      json('Threads', i.threads),
      i.discovery && json('Approved discoveries. Find what the reader needs to experience before later decisions become credible. Keep future knowledge private', i.discovery),
      json('Characters (with what they know at the start of this chapter)', i.characters),
      json('Known locations', i.locations),
      json('Known facts', i.facts),
      i.obligations.length ? json('Open setups awaiting payoff (pay these off; do not drop them)', i.obligations.map((o) => ({ id: o.id, kind: o.kind, description: o.description, set_up_in: o.setup_scene }))) : '',
      json('The last scene cards before this chapter', i.previous_cards),
      i.moves.length
        ? `## What the main characters have done so far\nEach line is one earlier scene. A reader who has seen a character try something will expect it again: do not have them make the same move a third time. If their usual tactic comes up, it fails, costs more than before, or is taken from them, and they must try something they have not tried.\n\n${i.moves.map((m) => `### ${m.name}\n${m.so_far.map((x) => `- ${x}`).join('\n')}`).join('\n\n')}`
        : '',
      i.revise.length ? `## Your last attempt at this chapter had these problems; fix every one\n${i.revise.map((r) => `- ${r}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
});
