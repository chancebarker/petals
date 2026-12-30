// The same behaviour checks for every Store. DynamoStore runs against DynamoDB Local
// when DYNAMO_ENDPOINT is set (npm run test:dynamo starts it in Docker).

import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DynamoStore } from './dynamo-store';
import { MemoryStore, type Player, type Store } from './store';

const player = (id: string, groupId = 'fam', createdAt = '2026-12-01T00:00:00Z'): Player => ({
  id,
  groupId,
  name: `P-${id}`,
  color: '#fff',
  createdAt,
});

function contract(name: string, make: () => Promise<Store>) {
  describe(name, () => {
    let store: Store;
    beforeEach(async () => {
      store = await make();
    });

    it('gets a player by group and id, and keeps an optional welcome note', async () => {
      await store.createPlayer({ ...player('a'), welcome: 'Hi!' });
      expect(await store.getPlayer('fam', 'a')).toMatchObject({ id: 'a', welcome: 'Hi!' });
      expect(await store.getPlayer('other', 'a')).toBeUndefined();
    });

    it('updates a player in place', async () => {
      await store.createPlayer(player('a'));
      await store.updatePlayer({ ...player('a'), name: 'Renamed' });
      expect((await store.getPlayer('fam', 'a'))?.name).toBe('Renamed');
      expect(await store.playersInGroup('fam')).toHaveLength(1);
    });

    it('creates, finds and deletes sessions by token hash', async () => {
      await store.createSession({ tokenHash: 'h1', playerId: 'a', groupId: 'fam', createdAt: 't' });
      expect(await store.sessionByHash('h1')).toEqual({ tokenHash: 'h1', playerId: 'a', groupId: 'fam', createdAt: 't' });
      await store.deleteSession('h1');
      expect(await store.sessionByHash('h1')).toBeUndefined();
    });

    it('lets an invite be used exactly once', async () => {
      await store.createInvite({ tokenHash: 'i1', groupId: 'fam', name: 'Sam', createdAt: 't', expiresAt: 'u' });
      expect(await store.useInvite('i1', 'p1')).toBe(true);
      expect(await store.useInvite('i1', 'p2')).toBe(false);
      expect(await store.useInvite('missing', 'p3')).toBe(false);
      expect((await store.inviteByHash('i1'))?.usedBy).toBe('p1');
    });

    it('links an email identity to one player only', async () => {
      expect(await store.linkUser({ sub: 's1', playerId: 'a', groupId: 'fam' })).toBe(true);
      expect(await store.linkUser({ sub: 's1', playerId: 'b', groupId: 'fam' })).toBe(false);
      expect(await store.userLink('s1')).toEqual({ sub: 's1', playerId: 'a', groupId: 'fam' });
      expect(await store.userLink('s2')).toBeUndefined();
    });

    it('lists a group in join order (not id order), without other groups', async () => {
      await store.createPlayer(player('zz', 'fam', '2026-12-01T00:00:00Z'));
      await store.createPlayer(player('a', 'fam', '2026-12-02T00:00:00Z'));
      await store.createPlayer(player('x', 'other'));
      expect((await store.playersInGroup('fam')).map((p) => p.id)).toEqual(['zz', 'a']);
    });

    it('counts hits per key and window, up to a limit', async () => {
      const t = Date.now();
      expect(await store.hit('k', t, 60_000, 2)).toBe(true);
      expect(await store.hit('k', t, 60_000, 2)).toBe(true);
      expect(await store.hit('k', t, 60_000, 2)).toBe(false);
      expect(await store.hit('other', t, 60_000, 2)).toBe(true);
      expect(await store.hit('k', t + 60_000, 60_000, 2)).toBe(true);
    });

    it('stores progress per group, puzzle and player, and overwrites it', async () => {
      const base = { groupId: 'fam', puzzleId: 1, playerId: 'a', revealed: false, updatedAt: 't1' };
      await store.putProgress({ ...base, words: ['kind'] });
      await store.putProgress({ ...base, words: ['kind', 'king'], late: ['king'], updatedAt: 't2' });
      await store.putProgress({ ...base, playerId: 'bb', words: ['dink'] });
      await store.putProgress({ ...base, puzzleId: 2, words: ['other'] });
      const rows = await store.progressForPuzzle('fam', 1);
      expect(rows.map((r) => [r.playerId, r.words]).sort()).toEqual([
        ['a', ['kind', 'king']],
        ['bb', ['dink']],
      ]);
      expect(rows.find((r) => r.playerId === 'a')?.late).toEqual(['king']);
      expect(await store.progressForPuzzle('other', 1)).toEqual([]);
    });
  });
}

contract('MemoryStore', async () => new MemoryStore());

const endpoint = process.env.DYNAMO_ENDPOINT;
describe.skipIf(!endpoint)('DynamoStore (DynamoDB Local)', () => {
  const client = new DynamoDBClient({
    endpoint,
    region: 'us-west-2',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  const tables: string[] = [];

  afterAll(async () => {
    await Promise.all(tables.map((TableName) => client.send(new DeleteTableCommand({ TableName }))));
  });

  // Same key schema as infra/lib/api-stack.ts.
  contract('DynamoStore', async () => {
    const TableName = `petals-test-${tables.length}-${Date.now()}`;
    tables.push(TableName);
    await client.send(
      new CreateTableCommand({
        TableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [
          { AttributeName: 'PK', AttributeType: 'S' },
          { AttributeName: 'SK', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
      }),
    );
    return new DynamoStore(TableName, client);
  });
});
