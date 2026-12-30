import type { Job } from './types';

/**
 * What a job is doing, in the author's words. A job reports a stage as it goes; until its
 * first report it is "starting", and then the kind of job says what is happening, with a
 * line on how long that usually takes where the wait is long.
 */
const JOBS: Record<string, { title: string; hint?: string }> = {
  'film-verify': { title: 'Checking story evidence on the current pages' },
  'film-plan': { title: 'Planning the film' },
  'film-write': { title: 'Writing the screenplay', hint: 'Each finished scene is saved. You can stop and resume.' },
  'film-polish': { title: 'Trying the table read notes', hint: 'Winning revisions are saved one scene at a time.' },
  'film-revise': { title: 'Preparing a revision for review' },
  'film-read': { title: 'Reading the script for voice, continuity and payoff' },
  interview: { title: 'Thinking about what to ask' },
  'plot-points': { title: 'Working out the turning points', hint: 'This usually takes a few minutes.' },
  structures: { title: 'Planning three ways to tell the story', hint: 'The longest planning step: often 5 to 10 minutes. You can leave this page; it carries on.' },
  cards: { title: 'Planning the scenes', hint: 'A few minutes for each chapter.' },
  'pick-structure': { title: 'Setting up the structure you chose', hint: 'Working out how each character speaks. About a minute.' },
  critique: { title: 'Checking the plan for weak spots', hint: 'This usually takes a few minutes.' },
  'revise-plan': { title: 'Revising the plan', hint: 'Rewrites the scene plans the check named, then checks again. Often 10 minutes or so.' },
  predictability: { title: 'Checking how easy this scene is to guess' },
  diverge: { title: 'Coming up with ideas', hint: 'About a minute.' },
  expand: { title: 'Growing this idea', hint: 'About a minute.' },
  talk: { title: 'Thinking' },
  write: { title: 'Writing' },
  regenerate: { title: 'Rewriting the scene' },
  'accept-prose': { title: 'Noting what changed in the story' },
  reconcile: { title: 'Noting what changed in the story' },
  style: { title: 'Tidying the wording' },
  propose: { title: 'Suggesting changes' },
  'propose-prose': { title: 'Rewriting the affected text' },
  apply: { title: 'Making the changes' },
  revert: { title: 'Undoing the change' },
  editor: { title: 'Reading for a second draft' },
  redraft: { title: 'Preparing a second draft' },
  portraits: { title: 'Sketching the characters' },
  directions: { title: 'Trying two openings' },
  reader: { title: 'Reading as a test reader' },
  continuity: { title: 'Checking continuity' },
  proof: { title: 'Proofreading the whole book', hint: 'One long read, then a short fix for each scene it names. Often 10 to 20 minutes.' },
  fix: { title: 'Fixing the scene' },
  cover: { title: 'Creating your cover', hint: 'This can take a few minutes.' },
  shape: { title: 'Working out the chapters', hint: 'This usually takes a few minutes.' },
  draft: { title: 'Writing the chapter' },
  revise: { title: 'Revising' },
};

const STAGES: Record<string, string> = {
  'adaptive-trial': 'Trying two voices',
  'adaptive-read': 'Reading the pages without the plan',
  'adaptive-plan': 'Exploring another choice',
  'adaptive-draft': 'Drafting two connected scenes',
  'adaptive-judge': 'Comparing both readings',
  'adaptive-departure': 'Checking a discovery in the draft',
  'adaptive-budget': 'Keeping the first version',
  'film-outline': 'Developing the cast and sequences',
  'film-plan': 'Planning scenes',
  'film-challenge': 'Testing story decisions before drafting',
  'film-resume': 'Resuming the interrupted scene',
  'film-story': 'Checking cause and consequence',
  'film-write': 'Writing the script',
  'film-dialogue': 'Listening to the dialogue',
  'film-continuity': 'Checking the continuity of the cut',
  'film-read': 'Reading the full screenplay',
  'film-judge': 'Comparing versions',
  'film-polish': 'Revising the script',
  queued: 'Waiting its turn',
  write: 'Writing',
  rewrite: 'Rewriting',
  polish: 'Polishing the draft',
  banned: 'Checking your style rules',
  humanise: 'Tidying the wording',
  judge: 'Checking the edit is an improvement',
  extract: 'Noting what changed in the story',
  propose: 'Suggesting changes',
  prose: 'Rewriting the affected text',
  apply: 'Making the changes',
  read: 'Reading as a test reader',
  verdict: 'Thinking about the book as a whole',
  critique: 'Checking the revised plan',
  continuity: 'Checking continuity',
  proof: 'Proofreading the whole book',
  cards: 'Planning the scenes',
  revise: 'Revising the scene plans',
  fix: 'Fixing the scene',
  drafting: 'Writing the chapter',
  saving: 'Checking it against what you said',
  revising: 'Revising',
  generating: 'Creating your cover',
  saved: 'Saved',
};

const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ') : 'Working');

/** The heading for a job's current stage. */
export const stageName = (stage: string, name?: string) => (stage === 'starting' ? JOBS[name ?? '']?.title : STAGES[stage]) ?? JOBS[name ?? '']?.title ?? sentence(stage === 'starting' ? (name ?? '') : stage);

/** How long this usually takes, for a job that has not reported any progress of its own. */
export const jobHint = (job: Pick<Job, 'name' | 'stage' | 'detail'>) => (job.stage === 'starting' && !job.detail ? JOBS[job.name]?.hint : undefined);

/** "1m 05s" */
export const elapsedText = (ms: number) => {
  const secs = Math.floor(ms / 1000);
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s`;
};

/** The screen where a job's work shows up. */
export function jobHome(job: Pick<Job, 'path' | 'about' | 'scene' | 'name'>): { view: string; id?: string } | null {
  const p = job.path ?? '';
  if (p === '/film/write' || p === '/film/plan') return { view: 'build' };
  if (p === '/film/read' || p === '/film/polish') return { view: 'reader' };
  if (p.startsWith('/film/') && job.about?.id) return { view: 'scene', id: String(job.about.id) };
  if (job.scene) return { view: 'scene', id: job.scene };
  if (p.startsWith('/scenes/') && job.about?.id) return { view: 'scene', id: String(job.about.id) };
  if (p.startsWith('/idea')) return { view: 'build', id: 'idea' };
  if (p === '/pipeline/interview') return { view: 'build', id: 'intent' };
  if (p === '/pipeline/propose-plot-points') return { view: 'build', id: 'plot-points' };
  if (p.includes('structure')) return { view: 'build', id: 'structure' };
  if (p.includes('cards')) return { view: 'build', id: 'cards' };
  if (p.startsWith('/pipeline/write')) return { view: 'build', id: 'prose' };
  if (p.startsWith('/quality/reader') || p.startsWith('/critique')) return { view: 'reader' };
  if (p.startsWith('/ripple')) return { view: 'ripple' };
  if (p.startsWith('/covers')) return { view: 'covers' };
  if (p.startsWith('/sessions')) return { view: 'sessions' };
  if (p.startsWith('/life')) return { view: 'build' };
  return null;
}
