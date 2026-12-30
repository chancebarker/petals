// Pure game rules: no DOM, so they can be unit tested and later reused server-side.

export interface Puzzle {
  id: number;
  center: string;
  outer: string; // six letters
  answers: string[];
  /** Words that used to count. Whoever already found one keeps it; nobody can play it now. */
  retired?: string[];
}

export interface PuzzleSet {
  version: number;
  start: string; // YYYY-MM-DD, a Sunday; puzzle 1 is the puzzle for the week starting this date
  puzzles: Puzzle[];
}

export const MIN_LENGTH = 4;
export const MAX_LENGTH = 19;
export const PANGRAM_BONUS = 7;

export type Rejection = 'too-short' | 'too-long' | 'bad-letters' | 'missing-center' | 'already-found' | 'not-a-word';

export type CheckResult =
  | { ok: true; word: string; score: number; pangram: boolean }
  | { ok: false; reason: Rejection };

export const REJECTION_MESSAGES: Record<Rejection, string> = {
  'too-short': 'Too short',
  'too-long': 'Too long',
  'bad-letters': 'Bad letters',
  'missing-center': 'Missing center letter',
  'already-found': 'Already found',
  'not-a-word': 'Not in word list',
};

/** Whether a word someone already found still counts. New words must be in `answers`. */
export const keepsCounting = (word: string, p: Puzzle): boolean =>
  p.answers.includes(word) || (p.retired?.includes(word) ?? false);

export function allLetters(p: Puzzle): string {
  return p.center + p.outer;
}

export function isPangram(word: string, p: Puzzle): boolean {
  return [...allLetters(p)].every((l) => word.includes(l));
}

export function scoreWord(word: string, p: Puzzle): number {
  const base = word.length === MIN_LENGTH ? 1 : word.length;
  return base + (isPangram(word, p) ? PANGRAM_BONUS : 0);
}

export function checkWord(raw: string, p: Puzzle, found: ReadonlySet<string>): CheckResult {
  const word = raw.toLowerCase();
  if (word.length < MIN_LENGTH) return { ok: false, reason: 'too-short' };
  if (word.length > MAX_LENGTH) return { ok: false, reason: 'too-long' };
  const letters = allLetters(p);
  if ([...word].some((ch) => !letters.includes(ch))) return { ok: false, reason: 'bad-letters' };
  if (!word.includes(p.center)) return { ok: false, reason: 'missing-center' };
  if (found.has(word)) return { ok: false, reason: 'already-found' };
  if (!p.answers.includes(word)) return { ok: false, reason: 'not-a-word' };
  return { ok: true, word, score: scoreWord(word, p), pangram: isPangram(word, p) };
}

export function maxScore(p: Puzzle): number {
  return p.answers.reduce((sum, w) => sum + scoreWord(w, p), 0);
}

export function totalScore(words: Iterable<string>, p: Puzzle): number {
  let sum = 0;
  for (const w of words) sum += scoreWord(w, p);
  return sum;
}

// Rank thresholds as a fraction of the puzzle's max score.
export const RANKS: { name: string; at: number }[] = [
  { name: 'Seed', at: 0 },
  { name: 'Sprout', at: 0.02 },
  { name: 'Bud', at: 0.05 },
  { name: 'Leaf', at: 0.1 },
  { name: 'Bloom', at: 0.2 },
  { name: 'Blossom', at: 0.3 },
  { name: 'Bouquet', at: 0.45 },
  { name: 'Garden', at: 0.65 },
  { name: 'Full Bloom', at: 1 },
];

export function rankThresholds(max: number): number[] {
  return RANKS.map((r) => Math.round(r.at * max));
}

export function rankIndex(score: number, max: number): number {
  const t = rankThresholds(max);
  let i = 0;
  while (i + 1 < t.length && score >= t[i + 1]) i++;
  return i;
}

// A new puzzle starts every Sunday at 12:00 a.m. Mountain time, for everyone, wherever they are.
export const WEEK_TIME_ZONE = 'America/Denver';

// Days since 1970-01-01 for the calendar date it is right now in `timeZone`.
function dayNumber(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

/** Whole weeks since the set's start date (negative before launch). */
export function weeksSinceStart(set: PuzzleSet, now: Date, timeZone = WEEK_TIME_ZONE): number {
  const [y, m, d] = set.start.split('-').map(Number);
  return Math.floor((dayNumber(now, timeZone) - Date.UTC(y, m - 1, d) / 86_400_000) / 7);
}

// Which puzzle is this week's (0-based). Before launch it's puzzle 1, so the game can
// be tried out early. It never wraps around: wrapping would hide earlier weeks behind
// the "no playing ahead" rule. If the set ever runs out, the last puzzle stays current
// (a test warns a year ahead, so more get added long before).
export function weekIndex(set: PuzzleSet, now: Date, timeZone = WEEK_TIME_ZONE): number {
  return Math.min(Math.max(weeksSinceStart(set, now, timeZone), 0), set.puzzles.length - 1);
}

/** True once a puzzle's week is over: words found from then on are "found later". */
export function isPastWeek(set: PuzzleSet, puzzleIndex: number, now: Date): boolean {
  return puzzleIndex < weeksSinceStart(set, now);
}

export function shuffled<T>(items: readonly T[], rand: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
