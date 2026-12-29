import { describe, expect, it } from 'vitest';
import { scriptChecks } from '../src/screenplay.js';

const heading = 'INT. LOCKER ROOM - DAY';
const away = 'EXT. POOL - DAY\n\nKit dives in.';
const moves = [
  "Lee opens the swimmer’s last clean packet of goggles.",
  'She tries the blue pair.',
  'The coach puts his hand out.',
];
const before = [heading, ...moves].join('\n\n');
const after = [heading, ...moves].join('\n\n').replace('Lee opens', 'Lee tears open').replace('’', "'").replace('his hand out.', 'his hand out again.');

function check(...scripts: string[]) {
  return scriptChecks(scripts.map((body, i) => ({ body, id: 's' + i })), { skipUnwritten: true })
    .notes.filter((n) => n.kind === 'repeat');
}

describe('repeated action across a cut', () => {
  it('points to one passage when several distinct actions echo the earlier pages', () => {
    expect(check(before, away, after)).toEqual([{
      kind: 'repeat', scene: 's2', line: 3, quote: after.split('\n')[2], message: expect.stringContaining('s0'),
    }]);
    expect(check(before, away, after.replace('the blue pair', 'two pairs'))).toEqual([]);
    expect(check(before, away, after.replace('last clean', 'unused'))).toEqual([]);
  });

  it('ignores a single recurring gesture, dialogue, printed labels and multiple hits in one line', () => {
    for (const text of [moves.map(() => moves[0]).join('\n\n'), moves.join(' '), moves.join('\n\n').toUpperCase(),
      moves.map((s) => 'LEE\n' + s).join('\n\n')]) {
      const scene = heading + '\n\n' + text;
      expect(check(before, away, scene)).toEqual([]);
      expect(check(scene, away, after)).toEqual([]);
    }
  });

  it('requires a recent return with a matching heading and no gap or marked time jump', () => {
    expect(check(before, after)).toEqual([]);
    expect(check(before, away, after.replace('DAY', 'NIGHT'))).toEqual([]);
    expect(check(before, away, '', after)).toEqual([]);
    expect(check(before, away, away, away, away, after)).toEqual([]);
    expect(check(before, away.replace('DAY', 'FLASHBACK'), after)).toEqual([]);
    expect(check(before, away, after + '\n\nREPLAY')).toEqual([]);
    expect(check(before, away, after + '\n\n' + away)).toEqual([]);
  });
});
