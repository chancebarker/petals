// Store backed by one DynamoDB table (single-table design):
//
//   item       PK                          SK             other attributes
//   player     GROUP#<groupId>             PLAYER#<id>    name, color, createdAt, welcome?
//   progress   GROUP#<groupId>#PUZZLE#<n>  PLAYER#<id>    words, late, revealed, updatedAt
//   session    SESSION#<tokenHash>         SESSION        playerId, groupId, createdAt
//   invite     INVITE#<tokenHash>          INVITE         groupId, name, expiresAt, usedBy?, ...
//   user link  USER#<cognito sub>          USER           playerId, groupId
//   counter    COUNT#<key>                 <window start> count, ttl (DynamoDB deletes it after ttl)
//
// Every read the API makes is a GetItem or a Query on a key it already knows:
// a session or invite by its hashed token, the family list, or one puzzle's
// board. Nothing scans the table, so there are no secondary indexes either.

import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { Invite, Player, Progress, Session, Store, UserLink } from './store';

const groupKey = (groupId: string) => `GROUP#${groupId}`;
const puzzleKey = (groupId: string, puzzleId: number) => `GROUP#${groupId}#PUZZLE#${puzzleId}`;
const playerKey = (playerId: string) => `PLAYER#${playerId}`;

type Item = Record<string, unknown>;

/** Drop the key attributes so items come back as plain records. */
function strip<T>(item: Item | undefined): T | undefined {
  if (!item) return undefined;
  const { PK: _pk, SK: _sk, ...rest } = item;
  return rest as T;
}

/** Runs a conditional write; false if the condition failed. */
async function conditional(write: Promise<unknown>) {
  try {
    await write;
    return true;
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return false;
    throw err;
  }
}

export class DynamoStore implements Store {
  private db: DynamoDBDocumentClient;

  constructor(
    private table: string,
    client = new DynamoDBClient({}),
  ) {
    this.db = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }

  private put(PK: string, SK: string, item: object, condition?: string) {
    return this.db.send(
      new PutCommand({ TableName: this.table, Item: { PK, SK, ...item }, ConditionExpression: condition }),
    );
  }
  private async get<T>(PK: string, SK: string) {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: true }));
    return strip<T>(res.Item);
  }

  async createPlayer(p: Player) {
    await this.put(groupKey(p.groupId), playerKey(p.id), p, 'attribute_not_exists(PK)');
  }
  async updatePlayer(p: Player) {
    await this.put(groupKey(p.groupId), playerKey(p.id), p, 'attribute_exists(PK)');
  }
  getPlayer(groupId: string, playerId: string) {
    return this.get<Player>(groupKey(groupId), playerKey(playerId));
  }
  async playersInGroup(groupId: string) {
    const res = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: { ':pk': groupKey(groupId), ':sk': 'PLAYER#' },
      }),
    );
    return (res.Items ?? []).map((i) => strip<Player>(i)!).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createSession(s: Session) {
    await this.put(`SESSION#${s.tokenHash}`, 'SESSION', s, 'attribute_not_exists(PK)');
  }
  sessionByHash(hash: string) {
    return this.get<Session>(`SESSION#${hash}`, 'SESSION');
  }
  async deleteSession(hash: string) {
    await this.db.send(new DeleteCommand({ TableName: this.table, Key: { PK: `SESSION#${hash}`, SK: 'SESSION' } }));
  }

  async createInvite(i: Invite) {
    await this.put(`INVITE#${i.tokenHash}`, 'INVITE', i, 'attribute_not_exists(PK)');
  }
  inviteByHash(hash: string) {
    return this.get<Invite>(`INVITE#${hash}`, 'INVITE');
  }
  useInvite(hash: string, playerId: string) {
    // One atomic write: succeeds only if the invite exists and nobody used it yet.
    return conditional(
      this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: `INVITE#${hash}`, SK: 'INVITE' },
          UpdateExpression: 'SET usedBy = :p',
          ConditionExpression: 'attribute_exists(PK) AND attribute_not_exists(usedBy)',
          ExpressionAttributeValues: { ':p': playerId },
        }),
      ),
    );
  }

  linkUser(link: UserLink) {
    return conditional(this.put(`USER#${link.sub}`, 'USER', link, 'attribute_not_exists(PK)'));
  }
  userLink(sub: string) {
    return this.get<UserLink>(`USER#${sub}`, 'USER');
  }

  async progressForPuzzle(groupId: string, puzzleId: number) {
    const res = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': puzzleKey(groupId, puzzleId) },
        ConsistentRead: true, // a player's next request must see the words they just sent
      }),
    );
    return (res.Items ?? []).map((i) => strip<Progress>(i)!);
  }
  async putProgress(p: Progress) {
    await this.put(puzzleKey(p.groupId, p.puzzleId), playerKey(p.playerId), p);
  }

  hit(key: string, windowStart: number, windowMs: number, limit: number) {
    // One atomic increment that fails once the limit is reached, so parallel requests can't sneak past.
    return conditional(
      this.db.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { PK: `COUNT#${key}`, SK: String(windowStart) },
          UpdateExpression: 'ADD #c :one SET #t = if_not_exists(#t, :ttl)',
          ConditionExpression: 'attribute_not_exists(#c) OR #c < :limit',
          ExpressionAttributeNames: { '#c': 'count', '#t': 'ttl' },
          ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':ttl': Math.ceil((windowStart + windowMs) / 1000) },
        }),
      ),
    );
  }
}
