// Framework-free API: a plain function from request to response, so the same code
// runs behind the local Node server on the box and behind API Gateway + Lambda.
//
// Signing in: an invite link (or "Sign in" on a new device) asks for an email,
// an 8-digit code is emailed, and a correct code sets a long-lived session cookie.
// The cookie is HttpOnly, so page scripts can't read it, and Safari doesn't
// clear it after 7 days the way it clears local storage.

import { CODE_LENGTH } from '../src/auth-code';
import { PLAYER_COLORS } from '../src/colors';
import { isPastWeek, keepsCounting, totalScore, weekIndex, type Puzzle, type PuzzleSet } from '../src/game';
import { isEmail, normalizeEmail, type EmailAuth } from './auth';
import { hashToken, newId, newToken, type Invite, type Player, type Session, type Store } from './store';

export interface ApiRequest {
  method: string;
  path: string;
  cookies?: Record<string, string>;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  body: unknown;
  /** Full Set-Cookie header values. */
  cookies?: string[];
}

/** One row of the family scoreboard, as seen by the requesting player. */
export interface BoardPlayer {
  id: string;
  name: string;
  color: string;
  isMe: boolean;
  count: number;
  score: number;
  lateCount: number; // words found after the puzzle's week ended
  revealed: boolean;
  shared: number; // words this player and I both found
  words?: string[]; // only my own, or everyone's once I've revealed
}

export interface Board {
  puzzleId: number;
  revealed: boolean;
  players: BoardPlayer[];
  /** For each of my words, the other players who found it too. Never words I haven't found. */
  alsoFound: Record<string, string[]>;
  /** My words found after the week ended. */
  late: string[];
}

export interface Me {
  id: string;
  name: string;
  color: string;
  family: { id: string; name: string; color: string }[];
  welcome?: string; // only ever my own
}

export interface InviteInfo {
  name: string;
  invitedBy?: string;
}

export const SESSION_COOKIE = 'petals_session';
const SESSION_MAX_AGE = 400 * 86_400; // the longest browsers allow; renewed on every visit
const INVITE_DAYS = 30;
/** Sign-in codes per email address: enough for typos and lost emails, too few to flood anyone. */
export const CODE_LIMITS = [
  { windowMs: 3_600_000, limit: 5 }, // per hour
  { windowMs: 86_400_000, limit: 10 }, // per day
];
/** The first color nobody in the family has yet (or a repeat, if there are more players than colors). */
const freeColor = (family: Player[]) =>
  PLAYER_COLORS.find((c) => !family.some((p) => p.color === c)) ?? PLAYER_COLORS[family.length % PLAYER_COLORS.length];
export const NAME_PATTERN = /^[\p{L}][\p{L} .'-]{0,23}$/u;

export interface ApiOptions {
  auth: EmailAuth;
  now?: () => Date;
  /** Drop the Secure flag, for the box over plain http. */
  insecureCookies?: boolean;
}

const json = (status: number, body: unknown, cookies?: string[]): ApiResponse => ({ status, body, cookies });
const fail = (status: number, error: string, cookies?: string[]) => json(status, { error }, cookies);

/** Creates an invite and returns its secret token (only the hash is stored). */
export async function createInvite(
  store: Store,
  invite: Omit<Invite, 'tokenHash' | 'createdAt' | 'expiresAt'>,
  now = new Date(),
): Promise<string> {
  const token = newToken();
  await store.createInvite({
    ...invite,
    tokenHash: hashToken(token),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString(),
  });
  return token;
}

export function createApi(store: Store, set: PuzzleSet, opts: ApiOptions) {
  const now = opts.now ?? (() => new Date());
  const byId = new Map(set.puzzles.map((p, i) => [p.id, { puzzle: p, index: i }]));

  const sessionCookie = (token: string, maxAge = SESSION_MAX_AGE) =>
    `${SESSION_COOKIE}=${token}; Path=/api; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${opts.insecureCookies ? '' : '; Secure'}`;
  const clearCookie = sessionCookie('', 0);

  async function signedIn(req: ApiRequest) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return undefined;
    const session = await store.sessionByHash(hashToken(token));
    if (!session) return undefined;
    const player = await store.getPlayer(session.groupId, session.playerId);
    return player && { player, token };
  }

  async function startSession(player: Player) {
    const token = newToken();
    const session: Session = {
      tokenHash: hashToken(token),
      playerId: player.id,
      groupId: player.groupId,
      createdAt: now().toISOString(),
    };
    await store.createSession(session);
    return sessionCookie(token);
  }

  async function meFor(player: Player): Promise<Me> {
    const family = await store.playersInGroup(player.groupId);
    return {
      id: player.id,
      name: player.name,
      color: player.color,
      family: family.map(({ id, name, color }) => ({ id, name, color })),
      welcome: player.welcome,
    };
  }

  /** An invite that can still be accepted, or undefined. */
  async function openInvite(token: unknown) {
    if (typeof token !== 'string' || !token) return undefined;
    const inv = await store.inviteByHash(hashToken(token));
    if (!inv || inv.usedBy || new Date(inv.expiresAt) < now()) return undefined;
    return inv;
  }

  async function board(me: Player, puzzle: Puzzle): Promise<Board> {
    const [players, progress] = await Promise.all([
      store.playersInGroup(me.groupId),
      store.progressForPuzzle(me.groupId, puzzle.id),
    ]);
    const mine = progress.find((p) => p.playerId === me.id);
    // Only words on the puzzle's lists today count: if a junk word is ever removed from a
    // puzzle, anyone who had found it simply stops seeing (and scoring) it, unless it's
    // on the puzzle's retired list.
    const valid = (ws: string[] | undefined) => (ws ?? []).filter((w) => keepsCounting(w, puzzle));
    const myWords = new Set(valid(mine?.words));
    const iRevealed = mine?.revealed ?? false;
    const alsoFound: Record<string, string[]> = {};
    const rows = players.map((pl): BoardPlayer => {
      const pr = progress.find((p) => p.playerId === pl.id);
      const words = valid(pr?.words);
      const isMe = pl.id === me.id;
      if (!isMe) {
        for (const w of words) if (myWords.has(w)) (alsoFound[w] ??= []).push(pl.id);
      }
      return {
        id: pl.id,
        name: pl.name,
        color: pl.color,
        isMe,
        count: words.length,
        score: totalScore(words, puzzle),
        lateCount: valid(pr?.late).length,
        revealed: pr?.revealed ?? false,
        shared: words.filter((w) => myWords.has(w)).length,
        words: isMe || iRevealed ? words : undefined,
      };
    });
    rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return { puzzleId: puzzle.id, revealed: iRevealed, players: rows, alsoFound, late: valid(mine?.late) };
  }

  async function addWords(me: Player, puzzle: Puzzle, index: number, words: string[]) {
    const progress = await store.progressForPuzzle(me.groupId, puzzle.id);
    const mine = progress.find((p) => p.playerId === me.id) ?? {
      groupId: me.groupId,
      puzzleId: puzzle.id,
      playerId: me.id,
      words: [],
      revealed: false,
      updatedAt: '',
    };
    if (mine.revealed) return false;
    const fresh = [...new Set(words.filter((w) => puzzle.answers.includes(w) && !mine.words.includes(w)))];
    if (fresh.length) {
      mine.words = [...mine.words, ...fresh];
      if (isPastWeek(set, index, now())) mine.late = [...(mine.late ?? []), ...fresh];
      mine.updatedAt = now().toISOString();
      await store.putProgress(mine);
    }
    return true;
  }

  async function reveal(me: Player, puzzle: Puzzle) {
    const progress = await store.progressForPuzzle(me.groupId, puzzle.id);
    const mine = progress.find((p) => p.playerId === me.id);
    await store.putProgress({
      groupId: me.groupId,
      puzzleId: puzzle.id,
      playerId: me.id,
      words: mine?.words ?? [],
      late: mine?.late,
      revealed: true,
      updatedAt: now().toISOString(),
    });
  }

  // ---------- routes that work without signing in ----------

  async function publicRoute(req: ApiRequest): Promise<ApiResponse | undefined> {
    const body = (req.body ?? {}) as Record<string, unknown>;

    // Who an invite is for, so the join screen can greet them by name.
    const inviteMatch = req.path.match(/^\/api\/invites\/([\w-]+)$/);
    if (inviteMatch && req.method === 'GET') {
      const inv = await openInvite(inviteMatch[1]);
      if (!inv) return fail(404, 'This invite link has expired or was already used. Ask for a new one.');
      const inviter = inv.invitedBy ? await store.getPlayer(inv.groupId, inv.invitedBy) : undefined;
      const info: InviteInfo = { name: inv.name, invitedBy: inviter?.name };
      return json(200, info);
    }

    if (req.path === '/api/auth/start' && req.method === 'POST') {
      const email = normalizeEmail(String(body.email ?? ''));
      if (!isEmail(email)) return fail(400, 'Enter a valid email address.');
      const invite = body.invite === undefined ? undefined : await openInvite(body.invite);
      if (body.invite !== undefined && !invite) {
        return fail(404, 'This invite link has expired or was already used. Ask for a new one.');
      }
      // Counted by a hash of the address, so the table never stores emails.
      const who = hashToken(`email:${email}`);
      for (const { windowMs, limit } of CODE_LIMITS) {
        const windowStart = Math.floor(now().getTime() / windowMs) * windowMs;
        if (!(await store.hit(`code:${who}:${windowMs}`, windowStart, windowMs, limit))) {
          return fail(429, 'Too many codes sent to that email. Wait a while and try again.');
        }
      }
      const res = await opts.auth.start(email, { create: !!invite });
      if ('error' in res) {
        return res.error === 'rate-limited'
          ? fail(429, 'Too many attempts. Wait a few minutes and try again.')
          : fail(404, 'No player uses that email. Check the spelling, or ask someone who plays to invite you.');
      }
      return json(200, { session: res.session });
    }

    if (req.path === '/api/auth/verify' && req.method === 'POST') {
      const email = normalizeEmail(String(body.email ?? ''));
      const code = String(body.code ?? '').replace(/\D/g, '');
      if (!isEmail(email) || typeof body.session !== 'string' || code.length !== CODE_LENGTH) {
        return fail(400, `Enter the ${CODE_LENGTH}-digit code from the email.`);
      }
      const res = await opts.auth.verify(email, body.session, code);
      if ('error' in res) {
        if (res.error === 'wrong-code') return fail(401, 'That code isn’t right. Check the email and try again.');
        if (res.error === 'rate-limited') return fail(429, 'Too many attempts. Wait a few minutes and try again.');
        return fail(410, 'That code has expired. Send a new one.');
      }

      // Already a player? Sign them in (an invite they also had is simply ignored).
      const link = await store.userLink(res.sub);
      let player = link && (await store.getPlayer(link.groupId, link.playerId));

      if (!player) {
        const invite = await openInvite(body.invite);
        if (!invite) return fail(404, 'No player uses that email. Ask someone who plays to invite you.');
        const family = await store.playersInGroup(invite.groupId);
        const candidate: Player = {
          id: newId(),
          groupId: invite.groupId,
          name: uniqueName(invite.name, family),
          color: freeColor(family),
          createdAt: now().toISOString(),
          ...(invite.welcome ? { welcome: invite.welcome } : {}),
        };
        // Claim the invite first: if two people race for one link, only one wins.
        if (!(await store.useInvite(invite.tokenHash, candidate.id))) {
          return fail(409, 'This invite link was just used. Ask for a new one.');
        }
        await store.createPlayer(candidate);
        if (!(await store.linkUser({ sub: res.sub, playerId: candidate.id, groupId: candidate.groupId }))) {
          return fail(409, 'That email is already signed up. Use “Sign in” instead.');
        }
        player = candidate;
      }
      return json(200, await meFor(player), [await startSession(player)]);
    }

    return undefined;
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const open = await publicRoute(req);
    if (open) return open;

    const auth = await signedIn(req);
    if (!auth) return fail(401, 'Not signed in', req.cookies?.[SESSION_COOKIE] ? [clearCookie] : undefined);
    const me = auth.player;
    const body = (req.body ?? {}) as Record<string, unknown>;

    if (req.method === 'GET' && req.path === '/api/me') {
      // Renew the cookie on every visit, so it never runs out for someone who plays.
      return json(200, await meFor(me), [sessionCookie(auth.token)]);
    }

    // Your name and color: either or both. Both must be unique within the family.
    if (req.method === 'POST' && req.path === '/api/me/profile') {
      const family = await store.playersInGroup(me.groupId);
      const others = family.filter((p) => p.id !== me.id);
      const updated = { ...me };
      if (body.name !== undefined) {
        const name = String(body.name).trim().replace(/\s+/g, ' ');
        if (!NAME_PATTERN.test(name)) return fail(400, 'Names start with a letter and are at most 24 characters.');
        if (others.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
          return fail(409, `Someone in your family is already called ${name}.`);
        }
        updated.name = name;
      }
      if (body.color !== undefined) {
        const color = String(body.color).toLowerCase();
        if (!(PLAYER_COLORS as readonly string[]).includes(color)) return fail(400, 'Pick one of the colors shown.');
        const holder = others.find((p) => p.color === color);
        if (holder) return fail(409, `${holder.name} already has that color.`);
        updated.color = color;
      }
      await store.updatePlayer(updated);
      return json(200, await meFor(updated));
    }

    if (req.method === 'POST' && req.path === '/api/signout') {
      await store.deleteSession(hashToken(auth.token));
      return json(200, {}, [clearCookie]);
    }

    if (req.method === 'POST' && req.path === '/api/invites') {
      const name = String(body.name ?? '').trim();
      if (!NAME_PATTERN.test(name)) return fail(400, 'Names start with a letter and are at most 24 characters.');
      const family = await store.playersInGroup(me.groupId);
      if (family.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        return fail(409, `${name} is already playing.`);
      }
      const token = await createInvite(store, { groupId: me.groupId, name, invitedBy: me.id }, now());
      return json(200, { token, expiresInDays: INVITE_DAYS });
    }

    const m = req.path.match(/^\/api\/puzzles\/(\d+)\/(board|words|reveal)$/);
    if (!m) return fail(404, 'Not found');
    const entry = byId.get(Number(m[1]));
    // Future weeks don't exist yet, as far as players are concerned.
    if (!entry || entry.index > weekIndex(set, now())) return fail(404, 'No such puzzle');
    const { puzzle, index } = entry;
    const action = m[2];

    if (action === 'board' && req.method === 'GET') {
      return json(200, await board(me, puzzle));
    }
    if (action === 'words' && req.method === 'POST') {
      const words = body.words;
      if (!Array.isArray(words) || words.length > 200 || !words.every((w) => typeof w === 'string')) {
        return fail(400, 'Expected { words: string[] }');
      }
      const ok = await addWords(me, puzzle, index, words.map((w) => w.toLowerCase()));
      if (!ok) return fail(409, 'Puzzle already revealed');
      return json(200, await board(me, puzzle));
    }
    if (action === 'reveal' && req.method === 'POST') {
      await reveal(me, puzzle);
      return json(200, await board(me, puzzle));
    }
    return fail(405, 'Method not allowed');
  };
}

/** "Sam" stays "Sam" unless taken, then "Sam 2", "Sam 3"... */
function uniqueName(name: string, family: Player[]) {
  const taken = new Set(family.map((p) => p.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}
