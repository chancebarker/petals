// Persistence behind a small interface: a JSON file on the home box (FileStore),
// in memory for tests (MemoryStore), and DynamoDB on AWS (DynamoStore in dynamo-store.ts).

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Player {
  id: string;
  groupId: string;
  name: string;
  color: string;
  createdAt: string;
  /** A one-time note shown to this player the first time they open the game. */
  welcome?: string;
}

/** A signed-in browser. The cookie holds the token; only its hash is stored. */
export interface Session {
  tokenHash: string;
  playerId: string;
  groupId: string;
  createdAt: string;
}

/** A one-time invite link. Whoever accepts it (with a verified email) becomes `name`. */
export interface Invite {
  tokenHash: string;
  groupId: string;
  name: string;
  welcome?: string;
  invitedBy?: string; // player id; absent when created from the command line
  createdAt: string;
  expiresAt: string;
  usedBy?: string; // player id, once accepted
}

/** Ties a verified email identity (Cognito `sub`) to a player. */
export interface UserLink {
  sub: string;
  playerId: string;
  groupId: string;
}

export interface Progress {
  groupId: string;
  puzzleId: number;
  playerId: string;
  words: string[]; // in the order found
  late?: string[]; // the subset found after the puzzle's week ended
  revealed: boolean;
  updatedAt: string;
}

export interface Store {
  createPlayer(p: Player): Promise<void>;
  getPlayer(groupId: string, playerId: string): Promise<Player | undefined>;
  /** Overwrites an existing player (e.g. a new display name). */
  updatePlayer(p: Player): Promise<void>;
  playersInGroup(groupId: string): Promise<Player[]>;

  createSession(s: Session): Promise<void>;
  sessionByHash(hash: string): Promise<Session | undefined>;
  deleteSession(hash: string): Promise<void>;

  createInvite(i: Invite): Promise<void>;
  inviteByHash(hash: string): Promise<Invite | undefined>;
  /** Marks an invite used. False if someone already used it (one-time, even under races). */
  useInvite(hash: string, playerId: string): Promise<boolean>;

  /** False if this identity is already linked to a player. */
  linkUser(link: UserLink): Promise<boolean>;
  userLink(sub: string): Promise<UserLink | undefined>;

  progressForPuzzle(groupId: string, puzzleId: number): Promise<Progress[]>;
  putProgress(p: Progress): Promise<void>;

  /**
   * Counts one use of `key` in the time window starting at `windowStart` (ms); false
   * once `limit` uses have been counted there. Counters expire on their own.
   */
  hit(key: string, windowStart: number, windowMs: number, limit: number): Promise<boolean>;
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(24).toString('base64url');
export const newId = () => randomBytes(8).toString('hex');

interface Db {
  players: Player[];
  sessions: Session[];
  invites: Invite[];
  users: UserLink[];
  progress: Progress[];
  counters: { key: string; window: number; count: number; expires: number }[];
}

const emptyDb = (): Db => ({ players: [], sessions: [], invites: [], users: [], progress: [], counters: [] });

/** Store over a whole-document snapshot. Subclasses decide where the snapshot lives. */
abstract class SnapshotStore implements Store {
  protected abstract load(): Db;
  protected abstract save(db: Db): void;

  private update(fn: (db: Db) => void) {
    const db = this.load();
    fn(db);
    this.save(db);
  }

  async createPlayer(p: Player) {
    this.update((db) => db.players.push(p));
  }
  async getPlayer(groupId: string, playerId: string) {
    return this.load().players.find((p) => p.groupId === groupId && p.id === playerId);
  }
  async updatePlayer(p: Player) {
    this.update((db) => {
      const i = db.players.findIndex((x) => x.groupId === p.groupId && x.id === p.id);
      if (i >= 0) db.players[i] = p;
    });
  }
  async playersInGroup(groupId: string) {
    return this.load()
      .players.filter((p) => p.groupId === groupId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createSession(s: Session) {
    this.update((db) => db.sessions.push(s));
  }
  async sessionByHash(hash: string) {
    return this.load().sessions.find((s) => s.tokenHash === hash);
  }
  async deleteSession(hash: string) {
    this.update((db) => {
      db.sessions = db.sessions.filter((s) => s.tokenHash !== hash);
    });
  }

  async createInvite(i: Invite) {
    this.update((db) => db.invites.push(i));
  }
  async inviteByHash(hash: string) {
    return this.load().invites.find((i) => i.tokenHash === hash);
  }
  async useInvite(hash: string, playerId: string) {
    let ok = false;
    this.update((db) => {
      const inv = db.invites.find((i) => i.tokenHash === hash);
      if (inv && !inv.usedBy) {
        inv.usedBy = playerId;
        ok = true;
      }
    });
    return ok;
  }

  async linkUser(link: UserLink) {
    let ok = false;
    this.update((db) => {
      if (!db.users.some((u) => u.sub === link.sub)) {
        db.users.push(link);
        ok = true;
      }
    });
    return ok;
  }
  async userLink(sub: string) {
    return this.load().users.find((u) => u.sub === sub);
  }

  async progressForPuzzle(groupId: string, puzzleId: number) {
    return this.load().progress.filter((p) => p.groupId === groupId && p.puzzleId === puzzleId);
  }
  async hit(key: string, windowStart: number, windowMs: number, limit: number) {
    let ok = false;
    this.update((db) => {
      // Judged by the caller's clock (windowStart), not the real one, so tests can pick any date.
      db.counters = db.counters.filter((c) => c.expires > windowStart);
      let c = db.counters.find((x) => x.key === key && x.window === windowStart);
      if (!c) db.counters.push((c = { key, window: windowStart, count: 0, expires: windowStart + windowMs }));
      if (c.count < limit) {
        c.count++;
        ok = true;
      }
    });
    return ok;
  }
  async putProgress(p: Progress) {
    this.update((db) => {
      const i = db.progress.findIndex(
        (x) => x.groupId === p.groupId && x.puzzleId === p.puzzleId && x.playerId === p.playerId,
      );
      if (i >= 0) db.progress[i] = p;
      else db.progress.push(p);
    });
  }
}

export class MemoryStore extends SnapshotStore {
  private db = emptyDb();
  protected load() {
    return this.db;
  }
  protected save(db: Db) {
    this.db = db;
  }
}

/**
 * JSON file on disk, re-read on every call so the invite script and the server
 * can both touch it safely. Writes are atomic (temp file + rename). Plenty for a family.
 */
export class FileStore extends SnapshotStore {
  constructor(private path: string) {
    super();
  }
  protected load(): Db {
    try {
      return { ...emptyDb(), ...JSON.parse(readFileSync(this.path, 'utf8')) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyDb();
      throw err;
    }
  }
  protected save(db: Db) {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(db, null, 1));
    renameSync(tmp, this.path);
  }
}
