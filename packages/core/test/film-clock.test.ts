import { describe, expect, it } from 'vitest';
import { recentClock, scriptChecks } from '../src/screenplay.js';

const room = (text: string) => 'INT. CONTROL ROOM - NIGHT\n\n' + text;
const note = (...bodies: string[]) =>
  scriptChecks(bodies.map((body, i) => ({ id: 's' + i, body }))).notes.filter((n) => n.kind === 'continuity');
const line = (count: number) => 'ARI (O.S.)\n(into the mic)\n' + 'wait '.repeat(count).trim();

describe('checking an on-screen clock at a table read', () => {
  it('counts from the latest reading before a draft and respects gaps, new times and jumps', () => {
    const a = { id: 's1', body: room('The clock reads 10:11 AM.\n\n' + line(50)) };
    const b = { id: 's2', body: room('The phone reads 10:11:24 AM.\n\n' + line(80)) };
    const c = { id: 's3', body: room('A train passes.\n\n' + line(31)) };
    const heading = 'INT. TUNNEL - DAY';
    expect(recentClock([a, b, c], heading)).toEqual({ scene: 's2', display: '10:11:24 AM', wordsSince: 111 });
    expect(recentClock([a, b, c], heading + ' - LATER')).toBeUndefined();
    expect(recentClock([a, { ...b, body: '' }, c], heading)).toBeUndefined();
    expect(recentClock([a, c, c, c], heading)).toBeUndefined();
    expect(recentClock([{ ...a, body: room('JO\nThe phone reads 10:11:11 AM.') }], heading)).toBeUndefined();
  });

  it('finds the strongest continuous window even with midnight and intermediate inserts', () => {
    const notes = note(
      room('The phone reads 11:59 PM.\n\n' + line(140)),
      room(line(153) + '\n\nEach view reads 11:59:48 PM.'),
      room('11:59:49 PM.\n\n' + line(62)),
      room('She turns around.\nThe screen changes to 12:00 AM. Nobody moves.'),
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ scene: 's3', line: 4, quote: 'The screen changes to 12:00 AM. Nobody moves.' });
    expect(notes[0].message).toContain('355 spoken words have at most 60 seconds');
  });

  it('uses the widest plausible interval, and counts dialogue only', () => {
    const count = (n: number) => note(room('A clock shows 19:00:58.\n\n' + line(n) + '\n\nThe clock reads 19:01.'));
    expect(count(244)).toEqual([]);
    expect(count(245)[0].message).toContain('245 spoken words have at most 61 seconds');
    expect(note(room('2:33:01 p.m.\n\nA door opens.\n\n' + line(19) + '\n\n2:33:02 p.m.'))).toEqual([]);
    expect(note(room('2:33:01 p.m.\n\n' + line(21) + '\n\n2:33:06 p.m.'))).toHaveLength(1);
  });

  it('follows the current time across devices without mistaking a message or alarm for a clock', () => {
    const a = room("Ben's tablet reads 3:10:55 PM. Snow blows past.\n\n" + line(34));
    expect(recentClock([{ id: 'first', body: a }], 'EXT. STREET - DAY')).toMatchObject({ display: '3:10:55 PM', wordsSince: 34 });
    expect(note(a, room('A wristwatch ticks over to 3:11 PM.'))[0].message).toContain('at most 5 seconds');
    expect(note(a, room('The smartwatch reads 3:11:00 PM.'))).toHaveLength(1);
    expect(note(a, room('A message on his tablet reads 3:11:00 PM.'))).toEqual([]);
    expect(note(a, room('The alarm on her smartwatch reads 3:11:00 PM.'))).toEqual([]);
  });

  it('accepts an explicit time check before a colon and ignores generic inserts', () => {
    const a = room('She checks her watch: 6:35 PM. A bus pulls up.\n\n' + line(300));
    expect(note(a, room('He checks the time on his tablet: 6:35:58 PM.'))[0].message).toContain('at most 58 seconds');
    expect(note(a, room('He checks the time: 6:35:59 PM.'))[0].message).toContain('at most 59 seconds');
    expect(note(a, room('On his tablet: 6:35:59 PM.'))).toEqual([]);
    expect(note(a, room('Their next appointment flashes on her watch: 6:35:59 PM.'))).toEqual([]);
  });

  it('recognises a status-bar time and keeps its seconds without treating a notification as the clock', () => {
    const sample = (text: string) => recentClock([{ id: 'first', body: room(text + '\n\n' + line(34)) }], 'EXT. LOT - NIGHT');
    expect(sample("On the phone's exposed top edge: 10:41:53 PM.")).toEqual({ scene: 'first', display: '10:41:53 PM', wordsSince: 34 });
    expect(sample('Her tablet lights up beside the keys: 1:04 PM.')).toMatchObject({ display: '1:04 PM' });
    expect(note(room('In the screen’s upper right corner: 2:03:59 p.m.\n\n' + line(34)), room('The clock flips to 2:04 PM.'))[0].message).toContain('at most 1 second if continuous');
    for (const s of ['Her phone lights up: 2:04 PM at the station.', 'Her phone lights up: 2:04.',
      'The message on his phone’s top edge: 1:04 PM.', 'On the phone: 2:04 PM.']) expect(sample(s)).toBeUndefined();
  });

  it.each([
    'He arrives by 2:08 PM.', '2:08', '03:15 remaining.', '12:99 PM.', '18:01 PM.',
    'The clock reads 2:08 PM on the replay.', 'A departure screen shows 2:08 PM.',
    'The timer on his watch reads 2:08 PM.', 'The clock shows 2:08 PM and the watch reads 2:10 PM.',
    'LEE\nThe clock reads 2:08 PM.', 'INT. ARENA - 2:08 PM',
  ])('leaves an ambiguous or non-current time alone (%s)', (start) => {
    expect(note(room(start + '\n\n' + line(600) + '\n\n2:09 PM.'))).toEqual([]);
  });

  it('stops at gaps, distant scenes, time jumps and clocks going backwards', () => {
    const a = room('2:11 PM.\n\n' + line(600));
    const b = room('2:12 PM.');
    expect(note(a, b)).toHaveLength(1);
    expect(note(a, '', b)).toEqual([]);
    const unfinished = [a, '', b].map((body, i) => ({ body, id: 's' + i }));
    expect(scriptChecks(unfinished).notes.some((n) => n.kind === 'format')).toBe(true);
    expect(scriptChecks(unfinished, { skipUnwritten: true }).notes.filter((n) => n.kind === 'format' || n.kind === 'continuity')).toEqual([]);
    expect(note(a, room('A man waits.'), room('He dials.'), room('A ring.'), b)).toEqual([]);
    expect(note(a, b.replace('NIGHT', 'FLASHBACK'))).toEqual([]);
    expect(note(a, room('MONTAGE'), b)).toEqual([]);
    expect(note(a, room('2:10 PM.'))).toEqual([]);
    expect(note(a, room('2:18 PM.'))).toEqual([]);
  });
});
