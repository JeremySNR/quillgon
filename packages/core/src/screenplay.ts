import { clockCheck } from './film-clock.js';
import { actionRepeats } from './film-repeats.js';

/**
 * One typesetter for the writer's length feedback, desktop proof and PDF.
 * Units are Courier cells (10 per inch) and lines (6 per inch) inside the
 * 6 x 9 inch live area on a US Letter sheet. Title matter never enters it.
 * No filesystem imports: the desktop uses the same code as the server.
 */
export const SCRIPT_ROWS = 54;
export const SCRIPT_COLS = 60;
export const SCRIPT_METRICS = {
  heading: [0, SCRIPT_COLS],
  action: [0, SCRIPT_COLS],
  character: [25, 35],
  dialogue: [10, 35],
  parenthetical: [16, 20],
  transition: [0, SCRIPT_COLS],
  more: [25, 35],
} as const;

export type ScriptKind = keyof typeof SCRIPT_METRICS;
export type ScriptElement = { kind: Exclude<ScriptKind, 'more'>; text: string };
export type ScriptBlock = { elements: ScriptElement[]; line: number };
export type ScriptScene = { id: string; body: string };
export type ScriptLine = { scene: string; kind: ScriptKind; row: number; col: number; text: string };
export type ScriptLayout = { pages: ScriptLine[][]; rows: number };

const slug = /^(?:INT\.?\/EXT|EXT\.?\/INT|I\/E|INT|EXT|EST)(?:\.|\s)\s*\S/i;
const forcedHeading = /^\.[\p{L}\p{N}]/u;
const character = (s: string) => {
  const name = s.replace(/\s*\(.*\)$/, '');
  return s.startsWith('@') || (/\p{L}/u.test(name) && name.toUpperCase() === name && !/[!?.:]$/.test(name));
};
const parenthetical = (s: string) => /^\(.+\)$/.test(s);
export function isSlugLine(text: string) {
  return slug.test(text.trim()) || forcedHeading.test(text.trim());
}

export function cueName(cue: string) {
  return cue.replace(/\s*(?:\([^()]*\)\s*)+$/, '').trim().toUpperCase();
}

// A poster set in capitals can look exactly like a cue followed by
// dialogue. Require an explicit introduction in action and an all-caps
// block. An author's @ cue or a performance direction wins.
function printedText(prior: ScriptBlock | undefined, lines: string[], start: number) {
  const intro = prior?.elements.at(-1);
  if (intro?.kind !== 'action' || !/\b(?:poster|sign|notice|placard|billboard|banner|label|screen|display|inscription|title card)(?:\s+(?:reads|says|shows))?\s*:$/i.test(intro.text)) return false;
  const first = lines[start];
  if (first.startsWith('@') || first.includes('(') || !/\s/.test(first)) return false;
  for (let i = start; lines[i]; i++) {
    if (lines[i] !== lines[i].toUpperCase() || parenthetical(lines[i]) || isSlugLine(lines[i])) return false;
  }
  return true;
}

/** The Fountain subset Quillgon writes. A dialogue run is a single unbreakable group
 * for short turns. Blank lines are semantic, indentation is not. */
export function scriptBlocks(body: string): ScriptBlock[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n').map((s) => s.trim());
  const blocks: ScriptBlock[] = [];
  for (let i = 0; i < lines.length;) {
    const line = i + 1;
    const first = lines[i++];
    if (!first) continue;
    const elements: ScriptElement[] = [];
    if (isSlugLine(first)) {
      elements.push({ kind: 'heading', text: first.replace(/^\./, '').toUpperCase() });
    } else if (first.startsWith('>') || (first === first.toUpperCase() && /(?:\bTO:|^FADE OUT[.:]|^FADE TO BLACK[.:])$/.test(first))) {
      elements.push({ kind: 'transition', text: first.replace(/^>\s*/, '') });
    } else if (lines[i] && !first.startsWith('!') && character(first) && !printedText(blocks.at(-1), lines, i - 1)) {
      elements.push({ kind: 'character', text: first.replace(/^@/, '').trim() });
      while (lines[i]) {
        const text = lines[i++];
        elements.push({ kind: parenthetical(text) ? 'parenthetical' : 'dialogue', text });
      }
    } else {
      elements.push({ kind: 'action', text: first.replace(/^!/, '') });
      while (lines[i] && !isSlugLine(lines[i])) elements.push({ kind: 'action', text: lines[i++].replace(/^!/, '') });
    }
    blocks.push({ line, elements });
  }
  return blocks;
}

/** Keep the same interpretation in other Fountain editors. Only supply
 * a missing forced-action marker. The saved source remains untouched. */
export function fountainScene(body: string) {
  if (!body.includes(':')) return body;
  const lines = body.split(/(\r\n?|\n)/);
  for (const { elements, line } of scriptBlocks(body)) {
    if (elements.length < 2 || elements[0].kind !== 'action') continue;
    const index = 2 * (line - 1); // The separators are retained, including mixed CRLF and LF.
    const first = lines[index].trim();
    if (!first.startsWith('!') && character(first)) lines[index] = lines[index].replace(/^(\s*)/, '$1!');
  }
  return lines.join('');
}

export function wrapCells(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  if (!Number.isInteger(width) || width < 1) throw new RangeError('A line needs a positive whole number of cells.');
  for (let word of text.normalize('NFC').trim().split(/\s+/)) {
    // Only break a word that cannot fit even on a fresh line. Prefer an
    // existing hyphen inside a compound. Keep double dashes together
    // when choosing a break and never add punctuation to a URL or sign.
    if (word.length > width) {
      const chars = Array.from(word);
      let at = 0;
      while (at + width < chars.length) {
        const space = line ? width - line.length - 1 : width;
        let cut = at + space;
        while (cut > at + 1 && (chars[cut - 1] !== '-' || chars[cut - 2] === '-' || chars[cut] === '-')) cut--;
        if (cut <= at + 1) {
          if (line) {
            lines.push(line);
            line = '';
            continue;
          }
          cut = at + width;
        }
        lines.push((line ? line + ' ' : '') + chars.slice(at, cut).join(''));
        line = '';
        at = cut;
      }
      word = chars.slice(at).join('');
    }
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = '';
    }
    if (word) line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

type Row = Omit<ScriptLine, 'row' | 'scene'>;
function wrapElement(element: ScriptElement): Row[] {
  const { kind, text } = element;
  const [left, width] = SCRIPT_METRICS[kind];
  return wrapCells(text, width).map((s) => ({ kind, text: s, col: kind === 'transition' ? SCRIPT_COLS - s.length : left }));
}

/** Number of lines to keep with a heading, or with a cue and its direction. */
function firstLines(lines: Row[]) {
  if (lines[0]?.kind === 'action') return Math.min(3, lines.length);
  if (lines[0]?.kind !== 'character') return Math.min(2, lines.length);
  if (lines.length <= 7) return lines.length;
  // Save room for at least two lines of speech, one possible direction and
  // (MORE). Otherwise a heading can be left alone when the next block moves.
  const first = lines.findIndex((r) => r.kind === 'dialogue');
  const second = lines.findIndex((r, i) => i > first && r.kind === 'dialogue');
  return second < 0 ? lines.length : Math.min(lines.length, second + 2);
}

export function layoutScreenplay(scenes: readonly ScriptScene[]): ScriptLayout {
  const pages: ScriptLine[][] = [];
  let row = 0;
  const page = () => { pages.push([]); row = 0; };
  const put = (scene: string, lines: Row[]) => {
    for (const item of lines) {
      if (row === SCRIPT_ROWS || !pages.length) page();
      pages[pages.length - 1].push({ ...item, row: row++, scene });
    }
  };
  for (const { id, body } of scenes) {
    const blocks = scriptBlocks(body).map((block) => block.elements.flatMap(wrapElement)).filter((b) => b.length);
    for (let i = 0; i < blocks.length; i++) {
      let lines = blocks[i];
      const kind = lines[0].kind;
      const heading = kind === 'heading';
      const gap = row ? (heading ? 2 : 1) : 0;
      const keep = heading ? lines.length + 1 + firstLines(blocks[i + 1] ?? []) :
        kind === 'transition' ? lines.length : firstLines(lines);
      if (row && row + gap + keep > SCRIPT_ROWS) page();
      else row += gap;

      if (kind === 'character') {
        const cue = lines.filter((r) => r.kind === 'character').map((r) => r.text).join(' ');
        const cont = wrapElement({ kind, text: cue.replace(/\s*\(CONT['’]?D\)$/i, '') + " (CONT'D)" });
        while (lines.length > SCRIPT_ROWS - row) {
          const available = SCRIPT_ROWS - row - 1; // (MORE)
          const last = lines.findLastIndex((r) => r.kind === 'dialogue');
          const max = Math.min(available, last - 1);
          let split = max;
          const first = lines.findIndex((r) => r.kind === 'dialogue');
          const min = Math.max(first + 2, lines.findIndex((r, k) => k > first && r.kind === 'dialogue') + 1);
          // Prefer a full stop. Keep a direction with the line it qualifies.
          while (split >= min && (lines[split - 1].kind !== 'dialogue' || !/[.?!]["'”’)]?$/.test(lines[split - 1].text))) split--;
          if (split < min) {
            split = max;
            while (split >= min && lines[split - 1].kind !== 'dialogue') split--;
          }
          // An invalid, page-long cue or direction still has to make progress.
          if (split < min || split <= cont.length) {
            if (row) { page(); continue; }
            break;
          }
          put(id, lines.slice(0, split));
          put(id, [{ kind: 'more', col: SCRIPT_METRICS.more[0], text: '(MORE)' }]);
          page();
          lines = [...cont, ...lines.slice(split)];
        }
      } else if (kind === 'action') {
        while (lines.length > SCRIPT_ROWS - row) {
          const space = SCRIPT_ROWS - row;
          const cut = lines.length === space + 1 ? space - 1 : space;
          if (cut >= 2) {
            put(id, lines.slice(0, cut));
            lines = lines.slice(cut);
          }
          page();
        }
      }
      put(id, lines);
    }
  }
  return { pages, rows: pages.length ? (pages.length - 1) * SCRIPT_ROWS + row : 0 };
}

export function scriptLength(layout: ScriptLayout, target: number) {
  const pages = layout.pages.length;
  const delta = pages - target;
  return { pages, target, delta, remaining: Math.max(0, target * SCRIPT_ROWS - layout.rows), rows: layout.rows };
}

export interface ScriptNote {
  scene: string;
  line: number;
  kind: 'format' | 'voice' | 'rhythm' | 'exposition' | 'repeat' | 'continuity' | 'story';
  message: string;
  quote: string;
}

/** Formatting errors are separate from craft observations. A callback, a monologue
 * or a long volley might be the best part of a scene. Never cut one by rule. */
export function scriptChecks(scenes: readonly ScriptScene[], { skipUnwritten = false } = {}) {
  const notes: ScriptNote[] = [];
  const voices = new Map<string, { turns: number; words: number; longest: number }>();
  const heard = new Map<string, { cue: string; scene: string }>();
  const turns: number[] = [];
  let dialogueWords = 0;
  let actionWords = 0;
  let headings = 0;
  const clock = clockCheck(notes);
  const checkReturn = actionRepeats(notes);
  for (const [position, { body, id }] of scenes.entries()) {
    const blocks = scriptBlocks(body);
    checkReturn(id, blocks);
    if (!blocks.length) {
      clock.reset();
      if (skipUnwritten) continue;
    }
    const source = body.split(/\r\n?|\n/);
    let lastSpeaker = '';
    let quick: string[] = [];
    const note = (kind: ScriptNote['kind'], line: number, message: string, quote: string) =>
      notes.push({ kind, scene: id, line, message, quote: quote.slice(0, 180) });
    const first = blocks[0]?.elements[0];
    if (first?.kind !== 'heading' && !(/^FADE IN:$/i.test(first?.text ?? '') && blocks[1]?.elements[0].kind === 'heading'))
      note('format', 1, 'Open the scene with a location and time, e.g. INT. DEPOT - NIGHT.', first?.text ?? '');
    if (/\x60\x60\x60|^\s*(?:#{1,6} |(?:Title|Author|Credit):|={3,}\s*$|\*\*|(?:INT|EXT)\. .+\*\*)/im.test(body))
      note('format', 1, 'Remove title matter, Markdown or forced page breaks from the scene.', first?.text ?? '');
    for (const { line, elements } of blocks) {
      const { kind, text } = elements[0];
      if (kind === 'heading') {
        headings++;
        if (!/\s[-–—]\s*\S+/.test(text) && slug.test(text)) note('format', line, 'Check the time of day in this heading.', text);
      }
      if (kind !== 'character') {
        lastSpeaker = '';
        quick = [];
        elements.forEach((e, i) => clock.observe(id, position, line + i, e.text, dialogueWords));
        if (kind === 'action') {
          const action = elements.map((e) => e.text).join(' ');
          actionWords += words(action);
          // Allow production labels and words actually visible in the shot.
          const forced = source[line - 1].trimStart().startsWith('!');
          const label = forced || /^(?:FADE IN|SUPER|TITLE CARD|INSERT|INTERCUT|ON SCREEN|ON THE SCREEN|TEXT|CLOSE ON|SOUND|SFX|ANGLE ON|MONTAGE|END MONTAGE|LATER):/i.test(text);
          if (!label && /^[A-Z][A-Z .'-]{0,29}(?:\s*\((?:V\.O\.|O\.S\.|O\.C\.)\))?:(?:\s|$)/.test(text))
            note('format', line, 'Remove the colon and put the speaker on a separate line above their dialogue.', text);
          if (!forced && (text.startsWith('@') || /^[A-Z][A-Z .'-]{0,29}\s*\((?:V\.O\.|O\.S\.|O\.C\.)\)$/i.test(text))) note('format', line, 'Give this cue a spoken line directly beneath it.', text);
          if (!forced && parenthetical(text)) note('format', line, 'Attach the parenthetical to its speaker and dialogue.', text);
          if (wrapCells(action, SCRIPT_COLS).length > 6) note('rhythm', line, 'Can this action break at a change of image?', action);
        }
        continue;
      }
      const cue = cueName(text);
      const speech = elements.filter((e) => e.kind === 'dialogue').map((e) => e.text).join(' ');
      if (!speech || !cue || elements.at(-1)?.kind === 'parenthetical') note('format', line, 'A character cue or direction needs a spoken line beneath it.', text);
      if (text.endsWith(':')) note('format', line, 'Remove the colon from the cue.', text);
      if (/^["“].+["”]$/.test(speech)) note('voice', line, 'Is this speaker quoting someone? Ordinary dialogue needs no quotation marks.', speech);
      if (lastSpeaker && lastSpeaker === cue) note('rhythm', line, 'The same speaker has two consecutive cues. Should the thought continue under one cue?', text);
      lastSpeaker = cue;
      const n = words(speech);
      const v = voices.get(cue) ?? { turns: 0, words: 0, longest: 0 };
      v.turns++; v.words += n; v.longest = Math.max(v.longest, n);
      voices.set(cue, v);
      dialogueWords += n;
      turns.push(n);
      if (n > 90) note('rhythm', line, 'Check what holds the listener here. A long turn needs a reason.', speech);
      if (/\b(?:as (?:we (?:all )?know|you (?:already )?know)|let me get this straight|what you(?:'|’)re (?:really )?saying is|the (?:real|true) meaning of|at the end of the day|what (?:really )?matters is)\b/i.test(speech))
        note('exposition', line, 'Is this for the listener or the audience? Try letting a decision carry it.', speech);
      if (n <= 6 && quick.at(-1) !== cue) quick.push(cue);
      else quick = [];
      if (quick.length === 8 && new Set(quick).size === 2)
        note('rhythm', line, 'Eight short volleys. Check that each speaker is listening and the pressure changes.', speech);
      if (n < 5) continue;
      const key = speech.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const other = heard.get(key);
      if (other) note(other.cue === cue ? 'repeat' : 'voice', line, other.cue === cue
        ? 'Already said by ' + cue + ' in ' + other.scene + '. Does the echo pay off?'
        : 'Also said by ' + other.cue + ' in ' + other.scene + '. Check for interchangeable voices.', speech);
      heard.set(key, { cue, scene: id });
    }
  }
  clock.reset();
  turns.sort((a, b) => a - b);
  const mid = Math.floor(turns.length / 2);
  const rhythm = {
    turns: turns.length,
    quick: turns.filter((n) => n <= 3).length,
    long: turns.filter((n) => n >= 30).length,
    median: turns.length ? (turns[mid] + turns[Math.floor((turns.length - 1) / 2)]) / 2 : 0,
    p90: turns[Math.floor((turns.length - 1) * 0.9)] ?? 0,
  };
  return { notes, rhythm, voices: Array.from(voices, ([cue, v]) => ({ cue, ...v })).sort((a, b) => b.words - a.words), dialogueWords, actionWords, headings };
}

function words(text: string) {
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/** Give the next scene a measurement while there is still a choice of
 * where to put a clock insert. No assumption about real time or overlap. */
export function recentClock(previous: ScriptScene[], heading: string) {
  const nearby = previous.slice(-3);
  if (!nearby.some((s) => /\d:\d\d/.test(s.body))) return;
  const clock = clockCheck([]);
  let spoken = 0;
  for (const [position, { body, id }] of nearby.entries()) {
    if (!body.trim()) clock.reset();
    for (const { line, elements } of scriptBlocks(body)) {
      if (elements[0].kind === 'character') {
        for (const e of elements) if (e.kind === 'dialogue') spoken += words(e.text);
      } else elements.forEach((e, i) => clock.observe(id, position, line + i, e.text, spoken));
    }
  }
  return clock.recent(spoken, heading);
}
