import { beforeEach, describe, expect, it } from 'vitest';
import type { PuzzleSet } from '../src/game';
import { createApi, createInvite, SESSION_COOKIE, type ApiResponse, type Board, type Me } from './api';
import { DevAuth } from './auth';
import { hashToken, MemoryStore } from './store';

// Three weekly puzzles starting Sun 2026-12-20; the clock below is moved per test.
const set: PuzzleSet = {
  version: 1,
  start: '2026-12-20',
  puzzles: [1, 2, 3].map((id) => ({
    id,
    center: 'k',
    outer: 'dgimno',
    answers: ['dink', 'kind', 'king', 'kingdom', 'kimono'],
    retired: ['kidding'],
  })),
};
const WEEK1 = new Date('2026-12-22T18:00:00Z');
const WEEK2 = new Date('2026-12-29T18:00:00Z');

let store: MemoryStore;
let auth: DevAuth;
let clock: Date;
let api: ReturnType<typeof createApi>;
/** Session cookie per player name, as a browser would keep it. */
const jar = new Map<string, string>();

const cookieFrom = (res: ApiResponse) => {
  const c = res.cookies?.find((x) => x.startsWith(`${SESSION_COOKIE}=`));
  return c?.split(';')[0].split('=')[1];
};

async function join(inviteToken: string, email: string, label: string) {
  const start = await api({ method: 'POST', path: '/api/auth/start', body: { email, invite: inviteToken } });
  expect(start.status).toBe(200);
  const { session } = start.body as { session: string };
  const res = await api({
    method: 'POST',
    path: '/api/auth/verify',
    body: { email, session, code: auth.inbox.get(email), invite: inviteToken },
  });
  expect(res.status).toBe(200);
  jar.set(label, cookieFrom(res)!);
  return res;
}

const call = (who: string, method: string, path: string, body?: unknown) =>
  api({ method, path, cookies: jar.has(who) ? { [SESSION_COOKIE]: jar.get(who)! } : {}, body });

const row = (b: Board, name: string) => b.players.find((p) => p.name === name)!;

beforeEach(async () => {
  store = new MemoryStore();
  auth = new DevAuth(() => undefined);
  clock = WEEK1;
  jar.clear();
  api = createApi(store, set, { auth, now: () => clock });
  // Alice and Bella join the "fam" group; a stranger joins another group.
  await join(await createInvite(store, { groupId: 'fam', name: 'Alice' }, clock), 'alice@example.com', 'Alice');
  await join(
    await createInvite(store, { groupId: 'fam', name: 'Bella', welcome: 'Merry Christmas!' }, clock),
    'bella@example.com',
    'Bella',
  );
  await join(await createInvite(store, { groupId: 'other', name: 'Stranger' }, clock), 'x@example.com', 'Stranger');
});

describe('signing in', () => {
  it('sets an HttpOnly, Secure session cookie that lasts and renews', async () => {
    const res = await call('Alice', 'GET', '/api/me');
    expect(res.status).toBe(200);
    const cookie = res.cookies![0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/Max-Age=34560000/);
    expect(cookie).toMatch(/Path=\/api/);
  });

  it('rejects no cookie and unknown cookies', async () => {
    expect((await call('nobody', 'GET', '/api/me')).status).toBe(401);
    const res = await api({ method: 'GET', path: '/api/me', cookies: { [SESSION_COOKIE]: 'forged' } });
    expect(res.status).toBe(401);
    expect(res.cookies?.[0]).toMatch(/Max-Age=0/); // and clears it
  });

  it('lets an existing player sign in again on a new device, by email alone', async () => {
    const start = await api({ method: 'POST', path: '/api/auth/start', body: { email: ' Bella@Example.com ' } });
    const { session } = start.body as { session: string };
    const res = await api({
      method: 'POST',
      path: '/api/auth/verify',
      body: { email: 'bella@example.com', session, code: auth.inbox.get('bella@example.com') },
    });
    expect(res.status).toBe(200);
    expect((res.body as Me).name).toBe('Bella'); // the same player, history and all
    expect(cookieFrom(res)).not.toBe(jar.get('Bella')); // a new session for the new device
  });

  it('refuses unknown emails without an invite, and wrong codes', async () => {
    const unknown = await api({ method: 'POST', path: '/api/auth/start', body: { email: 'new@example.com' } });
    expect(unknown.status).toBe(404);
    const start = await api({ method: 'POST', path: '/api/auth/start', body: { email: 'alice@example.com' } });
    const { session } = start.body as { session: string };
    const wrong = await api({
      method: 'POST',
      path: '/api/auth/verify',
      body: { email: 'alice@example.com', session, code: String((Number(auth.inbox.get('alice@example.com')) + 1) % 1e8).padStart(8, '0') },
    });
    expect(wrong.status).toBe(401);
  });

  it('signs out by deleting the session', async () => {
    expect((await call('Alice', 'POST', '/api/signout')).status).toBe(200);
    expect((await call('Alice', 'GET', '/api/me')).status).toBe(401);
  });
});

describe('changing your name', () => {
  it('renames me everywhere, and only me', async () => {
    const res = await call('Bella', 'POST', '/api/me/profile', { name: '  Day  ' });
    expect(res.status).toBe(200);
    expect((res.body as Me).name).toBe('Day');
    const alice = (await call('Alice', 'GET', '/api/me')).body as Me;
    expect(alice.family.map((f) => f.name)).toEqual(['Alice', 'Day']);
  });

  it('refuses a name someone else in the family has, and bad names', async () => {
    expect((await call('Bella', 'POST', '/api/me/profile', { name: 'alice' })).status).toBe(409);
    expect((await call('Bella', 'POST', '/api/me/profile', { name: '' })).status).toBe(400);
    expect((await call('Bella', 'POST', '/api/me/profile', { name: 'x'.repeat(30) })).status).toBe(400);
    // the same name as someone in another family is fine, and so is my own name in new case
    expect((await call('Bella', 'POST', '/api/me/profile', { name: 'Stranger' })).status).toBe(200);
    expect((await call('Bella', 'POST', '/api/me/profile', { name: 'stranger' })).status).toBe(200);
  });

  it('needs me to be signed in', async () => {
    expect((await call('nobody', 'POST', '/api/me/profile', { name: 'Eve' })).status).toBe(401);
  });

  it('changes my color to any color nobody else in the family has', async () => {
    const me = (await call('Alice', 'GET', '/api/me')).body as Me;
    const hers = me.family.find((f) => f.name === 'Bella')!.color;
    expect(me.color).not.toBe(hers); // new players get different colors
    const taken = await call('Alice', 'POST', '/api/me/profile', { color: hers });
    expect(taken.status).toBe(409);
    expect((taken.body as { error: string }).error).toBe('Bella already has that color.');
    expect((await call('Alice', 'POST', '/api/me/profile', { color: '#123456' })).status).toBe(400);
    const res = await call('Alice', 'POST', '/api/me/profile', { color: '#4FD1D9', name: 'Alicey' });
    expect(res.body).toMatchObject({ name: 'Alicey', color: '#4fd1d9' });
    const b = (await call('Bella', 'GET', '/api/puzzles/1/board')).body as Board;
    expect(row(b, 'Alicey').color).toBe('#4fd1d9');
  });

  it('gives a new player a color nobody has, even after people change theirs', async () => {
    // Alice takes the color the next newcomer would otherwise get.
    await call('Alice', 'POST', '/api/me/profile', { color: '#5fd3a1' });
    const { token } = (await call('Bella', 'POST', '/api/invites', { name: 'Kid' })).body as { token: string };
    await join(token, 'kid@example.com', 'Kid');
    const fam = ((await call('Kid', 'GET', '/api/me')).body as Me).family;
    expect(new Set(fam.map((f) => f.color)).size).toBe(fam.length);
  });
});

describe('code email limits', () => {
  it('sends at most 5 codes an hour to one address, then refuses', async () => {
    const send = () => api({ method: 'POST', path: '/api/auth/start', body: { email: 'alice@example.com' } });
    // joining in beforeEach already sent this address one code this hour
    for (let i = 0; i < 4; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    // another address isn't affected
    expect((await api({ method: 'POST', path: '/api/auth/start', body: { email: 'bella@example.com' } })).status).toBe(200);
    clock = new Date(clock.getTime() + 3_600_000); // next hour
    expect((await send()).status).toBe(200);
  });

  it('counts unknown addresses too, so nobody can probe endlessly', async () => {
    const probe = () => api({ method: 'POST', path: '/api/auth/start', body: { email: 'nobody@example.com' } });
    for (let i = 0; i < 5; i++) expect((await probe()).status).toBe(404);
    expect((await probe()).status).toBe(429);
  });
});

describe('invites', () => {
  it('lets a player invite someone, who joins their family', async () => {
    const res = await call('Bella', 'POST', '/api/invites', { name: 'Dana' });
    const { token } = res.body as { token: string };
    const info = await api({ method: 'GET', path: `/api/invites/${token}` });
    expect(info.body).toEqual({ name: 'Dana', invitedBy: 'Bella' });
    await join(token, 'kid@example.com', 'Dana');
    const me = (await call('Dana', 'GET', '/api/me')).body as Me;
    expect(me.family.map((f) => f.name)).toEqual(['Alice', 'Bella', 'Dana']);
  });

  it('works only once', async () => {
    const { token } = (await call('Alice', 'POST', '/api/invites', { name: 'Sam' })).body as { token: string };
    await join(token, 'sam@example.com', 'Sam');
    expect((await api({ method: 'GET', path: `/api/invites/${token}` })).status).toBe(404);
    const again = await api({ method: 'POST', path: '/api/auth/start', body: { email: 'eve@example.com', invite: token } });
    expect(again.status).toBe(404);
  });

  it('expires after 30 days', async () => {
    const { token } = (await call('Alice', 'POST', '/api/invites', { name: 'Late' })).body as { token: string };
    clock = new Date(WEEK1.getTime() + 31 * 86_400_000);
    expect((await api({ method: 'GET', path: `/api/invites/${token}` })).status).toBe(404);
  });

  it('refuses a name already playing, and bad names', async () => {
    expect((await call('Alice', 'POST', '/api/invites', { name: 'bella' })).status).toBe(409);
    expect((await call('Alice', 'POST', '/api/invites', { name: '<b>' })).status).toBe(400);
  });

  it('gives the welcome note only to its own player', async () => {
    expect(((await call('Bella', 'GET', '/api/me')).body as Me).welcome).toBe('Merry Christmas!');
    const mine = (await call('Alice', 'GET', '/api/me')).body as Me;
    expect(mine.welcome).toBeUndefined();
    expect(JSON.stringify(mine)).not.toContain('Merry');
  });

  it('keeps players to their own family', async () => {
    const me = (await call('Alice', 'GET', '/api/me')).body as Me;
    expect(me.family.map((f) => f.name)).toEqual(['Alice', 'Bella']);
    const b = (await call('Alice', 'GET', '/api/puzzles/1/board')).body as Board;
    expect(b.players.some((p) => p.name === 'Stranger')).toBe(false);
  });
});

describe('board', () => {
  it('shows counts, and only the words we both found', async () => {
    await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind', 'king'] });
    await call('Bella', 'POST', '/api/puzzles/1/words', { words: ['king', 'kingdom', 'dink'] });
    const b = (await call('Alice', 'GET', '/api/puzzles/1/board')).body as Board;
    expect(row(b, 'Alice')).toMatchObject({ isMe: true, count: 2, score: 2, words: ['kind', 'king'] });
    expect(row(b, 'Bella')).toMatchObject({ isMe: false, count: 3, score: 16, shared: 1 });
    expect(row(b, 'Bella').words).toBeUndefined();
    const bellaId = row(b, 'Bella').id;
    expect(b.alsoFound).toEqual({ king: [bellaId] }); // not kingdom or dink: I haven't found those
    expect(b.players[0].name).toBe('Bella'); // sorted by score
  });

  it('ignores non-answers and duplicates', async () => {
    await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind', 'kind', 'nope', 'KING'] });
    const b = (await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind'] })).body as Board;
    expect(row(b, 'Alice').words).toEqual(['kind', 'king']);
  });

  it('reveals everyone’s words to me only, and then locks my puzzle', async () => {
    await call('Bella', 'POST', '/api/puzzles/1/words', { words: ['kingdom'] });
    const b = (await call('Alice', 'POST', '/api/puzzles/1/reveal')).body as Board;
    expect(b.revealed).toBe(true);
    expect(row(b, 'Bella').words).toEqual(['kingdom']);
    expect((await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind'] })).status).toBe(409);
    const hers = (await call('Bella', 'GET', '/api/puzzles/1/board')).body as Board;
    expect(row(hers, 'Alice')).toMatchObject({ revealed: true, words: undefined });
  });

  it('refuses future weeks, even from the API directly', async () => {
    expect((await call('Alice', 'GET', '/api/puzzles/2/board')).status).toBe(404);
    expect((await call('Alice', 'POST', '/api/puzzles/2/words', { words: ['kind'] })).status).toBe(404);
    clock = WEEK2;
    expect((await call('Alice', 'GET', '/api/puzzles/2/board')).status).toBe(200);
  });

  it('marks words found after the week ended, and still counts them', async () => {
    await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind'] });
    clock = WEEK2;
    const b = (await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kingdom'] })).body as Board;
    expect(b.late).toEqual(['kingdom']);
    expect(row(b, 'Alice')).toMatchObject({ count: 2, score: 15, lateCount: 1 }); // kind 1 + kingdom 7 + pangram 7
  });

  it('lets someone who joins later play earlier weeks and see their boards', async () => {
    await call('Bella', 'POST', '/api/puzzles/1/words', { words: ['kingdom'] });
    clock = WEEK2;
    const { token } = (await call('Bella', 'POST', '/api/invites', { name: 'Dana' })).body as { token: string };
    await join(token, 'kid@example.com', 'Dana');
    const b = (await call('Dana', 'POST', '/api/puzzles/1/words', { words: ['kingdom', 'kind'] })).body as Board;
    expect(row(b, 'Bella')).toMatchObject({ count: 1 });
    expect(row(b, 'Dana')).toMatchObject({ count: 2, lateCount: 2 });
    expect(b.alsoFound).toEqual({ kingdom: [row(b, 'Bella').id] });
  });

  it('stops counting a word that is no longer an answer', async () => {
    await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['kind', 'dink'] });
    set.puzzles[0].answers = set.puzzles[0].answers.filter((w) => w !== 'dink');
    try {
      const b = (await call('Alice', 'GET', '/api/puzzles/1/board')).body as Board;
      expect(row(b, 'Alice')).toMatchObject({ count: 1, score: 1, words: ['kind'] });
    } finally {
      set.puzzles[0].answers.push('dink');
    }
  });

  it('validates input and routes', async () => {
    expect((await call('Alice', 'POST', '/api/puzzles/1/words', { words: 'kind' })).status).toBe(400);
    expect((await call('Alice', 'GET', '/api/puzzles/999/board')).status).toBe(404);
    expect((await call('Alice', 'DELETE', '/api/puzzles/1/board')).status).toBe(405);
  });
});

describe('retired words', () => {
  it('keep scoring for whoever had found them, and nobody else can add one', async () => {
    await call('Bella', 'POST', '/api/puzzles/1/words', { words: ['kind'] });
    const session = await store.sessionByHash(hashToken(jar.get('Bella')!));
    const [mine] = await store.progressForPuzzle(session!.groupId, 1);
    await store.putProgress({ ...mine, words: ['kind', 'kidding'] }); // found while it still counted
    const b = (await call('Alice', 'POST', '/api/puzzles/1/words', { words: ['king', 'kidding'] })).body as Board;
    expect(row(b, 'Bella').score).toBe(1 + 7);
    expect(row(b, 'Alice').score).toBe(1);
  });
});
