import { describe, expect, it } from 'vitest';
import { checkWord, weekIndex, weeksSinceStart, isPangram, keepsCounting, maxScore, rankIndex, scoreWord, type Puzzle, type PuzzleSet } from './game';

const p: Puzzle = {
  id: 1,
  center: 'k',
  outer: 'dgimno',
  answers: ['dink', 'kind', 'king', 'kingdom', 'kimono'],
};

describe('scoring', () => {
  it('scores 4-letter words as 1 point', () => expect(scoreWord('kind', p)).toBe(1));
  it('scores longer words 1 point per letter', () => expect(scoreWord('kimono', p)).toBe(6));
  it('adds the pangram bonus', () => {
    expect(isPangram('kingdom', p)).toBe(true);
    expect(scoreWord('kingdom', p)).toBe(7 + 7);
  });
  it('sums the max score', () => expect(maxScore(p)).toBe(1 + 1 + 1 + 14 + 6));
});

describe('checkWord', () => {
  const none = new Set<string>();
  it('accepts answers, case-insensitively', () =>
    expect(checkWord('KING', p, none)).toEqual({ ok: true, word: 'king', score: 1, pangram: false }));
  it('rejects short words', () => expect(checkWord('kin', p, none)).toEqual({ ok: false, reason: 'too-short' }));
  it('rejects letters outside the puzzle', () =>
    expect(checkWord('kinks', p, none)).toEqual({ ok: false, reason: 'bad-letters' }));
  it('requires the center letter', () =>
    expect(checkWord('doing', p, none)).toEqual({ ok: false, reason: 'missing-center' }));
  it('rejects repeats', () =>
    expect(checkWord('kind', p, new Set(['kind']))).toEqual({ ok: false, reason: 'already-found' }));
  it('rejects non-answers', () => expect(checkWord('kinkd', p, none)).toEqual({ ok: false, reason: 'not-a-word' }));
});

describe('retired words', () => {
  const q: Puzzle = { ...p, retired: ['kidding'] };
  it('cannot be played', () =>
    expect(checkWord('kidding', q, new Set())).toEqual({ ok: false, reason: 'not-a-word' }));
  it('still count for someone who has one, and leave the max score alone', () => {
    expect(keepsCounting('kidding', q)).toBe(true);
    expect(keepsCounting('mooking', q)).toBe(false);
    expect(maxScore(q)).toBe(maxScore(p));
  });
});

describe('ranks', () => {
  it('starts at the first rank and reaches the last only at max', () => {
    expect(rankIndex(0, 100)).toBe(0);
    expect(rankIndex(99, 100)).toBe(7);
    expect(rankIndex(100, 100)).toBe(8);
  });
});

describe('weekIndex', () => {
  const set = { version: 1, start: '2026-12-20', puzzles: Array(20).fill(p) } as PuzzleSet;
  const at = (iso: string) => weekIndex(set, new Date(iso));
  it('shows puzzle 1 before launch', () => {
    expect(at('2026-12-05T18:00:00Z')).toBe(0);
  });
  it('changes at 12:00 a.m. Mountain time on Sunday', () => {
    expect(at('2026-12-20T06:59:59Z')).toBe(0); // Sat 11:59:59 p.m. MST
    expect(at('2026-12-20T07:00:00Z')).toBe(0); // Sun 12:00 a.m. MST, launch week
    expect(at('2026-12-27T06:59:59Z')).toBe(0); // last second of week 1
    expect(at('2026-12-27T07:00:00Z')).toBe(1); // week 2
  });
  it('follows Mountain time across daylight saving', () => {
    // Sun 2027-03-14 (index 12) is the day DST begins; its midnight is still MST (UTC-7).
    expect(at('2027-03-14T06:59:59Z')).toBe(11);
    expect(at('2027-03-14T07:00:00Z')).toBe(12);
    // The next Sunday's midnight is MDT (UTC-6).
    expect(at('2027-03-21T05:59:59Z')).toBe(12);
    expect(at('2027-03-21T06:00:00Z')).toBe(13);
  });
  it('stays on the last puzzle instead of wrapping around', () => {
    expect(at('2027-05-09T07:00:00Z')).toBe(19); // 20 weeks after launch, 20 puzzles
    expect(at('2030-01-01T07:00:00Z')).toBe(19);
  });
});

describe('the real puzzle set', () => {
  it('has only playable answers, and never retires a current answer', async () => {
    const { readFileSync } = await import('node:fs');
    const real = JSON.parse(readFileSync(new URL('../public/puzzles.json', import.meta.url), 'utf8')) as PuzzleSet;
    expect(real.puzzles.flatMap((q) => q.answers.filter((w) => !checkWord(w, q, new Set()).ok))).toEqual([]);
    expect(real.puzzles.flatMap((q) => (q.retired ?? []).filter((w) => q.answers.includes(w)))).toEqual([]);
  });
  it('has at least a year of puzzles left', async () => {
    const { readFileSync } = await import('node:fs');
    const real = JSON.parse(readFileSync(new URL('../public/puzzles.json', import.meta.url), 'utf8')) as PuzzleSet;
    const inAYear = new Date(Date.now() + 365 * 86_400_000);
    expect(weeksSinceStart(real, inAYear)).toBeLessThan(real.puzzles.length - 1);
  });
});
