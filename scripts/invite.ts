// Create a one-time invite link (the first players; after that, players invite each other in the game).
//
//   npm run invite -- Bella                     # alpha: this computer (data/petals.json)
//   npm run invite -- --stage beta Bella        # beta: petals-beta's DynamoDB table
//   npm run invite -- --stage prod --list       # who is playing in prod
//   npm run invite -- --stage prod --welcome data/welcome-bella.txt Bella
//                       (a one-time note she sees the first time she opens it;
//                        keep the file in data/, which is gitignored)
//
// For beta/prod, sign in first: aws sso login --profile <your-sso-profile>

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DynamoStore } from '../server/dynamo-store';
import { createInvite, NAME_PATTERN } from '../server/api';
import { FileStore, type Store } from '../server/store';

const ROOT = resolve(import.meta.dirname, '..');
const GROUP = process.env.PETALS_GROUP ?? 'family';

const args = process.argv.slice(2);
const stageAt = args.indexOf('--stage');
const stage = stageAt >= 0 ? args.splice(stageAt, 2)[1] : 'alpha';
const welcomeAt = args.indexOf('--welcome');
const welcome = welcomeAt >= 0 ? readFileSync(args.splice(welcomeAt, 2)[1], 'utf8').trim() : undefined;
if (welcome !== undefined && (welcome.length === 0 || welcome.length > 1000)) {
  console.error('The welcome note must be 1 to 1000 characters.');
  process.exit(1);
}
if (!['alpha', 'beta', 'prod'].includes(stage)) {
  console.error('--stage must be alpha, beta or prod');
  process.exit(1);
}

/** Outputs of a stack in this stage's account, e.g. { TableName: '…' }. */
function stackOutputs(stack: string): Record<string, string> {
  try {
    const raw = execFileSync(
      'aws',
      ['cloudformation', 'describe-stacks', '--stack-name', stack, '--profile', `petals-${stage}`,
       '--query', 'Stacks[0].Outputs', '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return Object.fromEntries((JSON.parse(raw) ?? []).map((o: { OutputKey: string; OutputValue: string }) => [o.OutputKey, o.OutputValue]));
  } catch {
    return {};
  }
}

let store: Store;
let baseUrl: string;
if (stage === 'alpha') {
  store = new FileStore(process.env.PETALS_DATA ?? join(ROOT, 'data', 'petals.json'));
  baseUrl = process.env.PETALS_URL ?? 'http://localhost:5173';
} else {
  const api = stackOutputs('petals-api');
  if (!api.TableName) {
    console.error(`No petals-api stack found in ${stage}. Deployed? Signed in (aws sso login --profile <your-sso-profile>)?`);
    process.exit(1);
  }
  process.env.AWS_PROFILE = `petals-${stage}`;
  store = new DynamoStore(api.TableName);
  // The page is served by API Gateway (api.SiteUrl) or by CloudFront (petals-site stack).
  baseUrl = process.env.PETALS_URL ?? api.SiteUrl ?? stackOutputs('petals-site').SiteUrl ?? '(site not deployed yet)';
}

const players = await store.playersInGroup(GROUP);

if (args[0] === '--list' || args.length === 0) {
  console.log(players.length ? players.map((p) => `${p.name}  ${p.color}`).join('\n') : `No players in ${stage} yet.`);
  if (args.length === 0) console.log('\nUsage: npm run invite -- [--stage beta|prod] [--welcome file] <name>');
  process.exit(0);
}

const name = args.join(' ').trim();
if (!NAME_PATTERN.test(name)) {
  console.error('Names must start with a letter and be at most 24 characters.');
  process.exit(1);
}
if (players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
  console.error(`${name} is already playing in ${stage}.`);
  process.exit(1);
}

// A one-time link, good for 30 days. Whoever opens it enters their email, types the
// code they're sent, and becomes this player. Players can also invite from the game.
const token = await createInvite(store, { groupId: GROUP, name, ...(welcome ? { welcome } : {}) });
console.log(`Invite for ${name} (${stage})${welcome ? ', with a welcome note' : ''}, valid 30 days, one use:\n${baseUrl.replace(/\/$/, '')}/?invite=${token}`);
