import type { ScriptNote } from './screenplay.js';

// Only an on-screen reading can start a window. Times in dialogue, a
// schedule or a countdown are particularly poor evidence of elapsed time.
const time = /\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?:\s*([ap])\.?m\b\.?)?(?![:\d])/gi;
const display = /\b(?:clock|watch|wristwatch|smartwatch|phone|tablet|screen|display|view|dial)\b[^.!?]{0,32}\b(?:reads?|shows?|says?|flashes?|ticks?|changes?|turns?|clicks?|rolls?|flips?|hits?)\s*(?:(?:over )?to)?\s*[:–—-]?\s*$/i;
// "Checks the time on her tablet:" is explicit. "On the tablet:" alone
// could introduce anything from an appointment to a delivery estimate.
const timeCheck = /\b(?:clock|watch|wristwatch|smartwatch|checks? (?:the )?time(?: on (?:his|her|their|the|a) (?:phone|tablet|screen))?)\s*:\s*$/i;
// A close-up can put the time in the status bar without naming the
// clock. Only take an isolated time, with no accompanying notification.
const statusTime = /\b(?:phone|tablet|screen)(?:['’]s (?:exposed |visible )?(?:status bar|top (?:edge|corner)|upper (?:left|right) corner)| lights up(?: (?:on|beside|by|under) [^.!?:]{1,32})?)\s*:\s*$/i;
const skip = /\b(?:alarm|schedule|scheduled|deadline|timetable|departure|arrivals?|timestamp|recorded|appointment|due|countdown|timer|score|ticket|message|email)\b/i;
const cut = /\b(?:flashback|flashforward|montage|intercut|replay|time lapse|time jump|freeze frame|dream|later|earlier|next (?:day|morning|night)|following day|yesterday|tomorrow)\b/i;
export const breaksContinuity = (text: string) => cut.test(text);

function reading(text: string) {
  const [m, second] = text.matchAll(time);
  if (!m || second || skip.test(text)) return;
  const prefix = text.slice(0, m.index);
  const isolated = m[4] && /^[. ]*$/.test(text.slice(m.index + m[0].length));
  if (!display.test(prefix) && !timeCheck.test(prefix) && !(isolated && (!prefix.trim() || statusTime.test(prefix)))) return;
  const h = Number(m[1]);
  if (m[4] && (h < 1 || h > 12)) return;
  const hour = m[4] ? h % 12 + (m[4].toLowerCase() === 'p' ? 12 : 0) : h;
  const seconds = 3600 * hour + 60 * Number(m[2]) + Number(m[3] ?? 0);
  // "Shows 4:01" may be as late as 4:01:59. "Flips to 4:01"
  // catches the instant the minute changes.
  const slack = m[3] || /\b(?:ticks?|changes?|turns?|clicks?|rolls?|flips?|hits?)\b[^.!?]{0,12}$/i.test(prefix) ? 0 : 59;
  return { seconds, slack, label: m[0].trim().replace(/\.$/, '') };
}

/** A table-read question, never a running-time estimate or an automatic
 * cut. Even ignoring action and pauses, would this need over four words
 * per second? Give the actors the most generous plausible interval. */
export function clockCheck(notes: ScriptNote[]) {
  type Mark = { scene: string; position: number; words: number; seconds: number; label: string };
  let marks: Mark[] = [];
  let worst = 0;
  let warning: ScriptNote | undefined;
  function reset() {
    if (warning) notes.push(warning);
    marks = [];
    worst = 0;
    warning = undefined;
  }
  function observe(scene: string, position: number, line: number, text: string, words: number) {
    if (breaksContinuity(text)) { reset(); return; }
    if (!text.includes(':')) return;
    const at = reading(text);
    if (!at) return;
    const last = marks.at(-1);
    let now = at.seconds;
    if (last && last.seconds >= 23 * 3600 && now < 3600) now += 86400;
    if (last && (now + at.slack < last.seconds || position - last.position > 3)) reset();
    marks = marks.filter((m) => position - m.position <= 3 && now - m.seconds <= 300);
    for (const start of marks) {
      const window = now + at.slack - start.seconds;
      const spoken = words - start.words;
      const excess = spoken - 4 * window;
      if (window < 0 || spoken < 20 || excess <= worst) continue;
      worst = excess;
      warning = {
        scene, line, kind: 'continuity', quote: text.slice(0, 180),
        message: 'From ' + start.label + ' in ' + start.scene + ' to ' + at.label + ', ' + spoken +
          ' spoken words have at most ' + window + (window === 1 ? ' second' : ' seconds') +
          ' if continuous. Check the clock inserts, cuts and overlapping speech aloud.',
      };
    }
    if (!marks.length && warning) reset();
    marks.push({ scene, position, words, seconds: now, label: at.label });
  }
  function recent(words: number, heading: string) {
    const prior = marks.at(-1);
    if (!prior || breaksContinuity(heading)) return;
    return { scene: prior.scene, display: prior.label, wordsSince: words - prior.words };
  }
  return { observe, reset, recent };
}
