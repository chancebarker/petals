// CDK app entry point. Each stage is a CDK Stage holding the same stacks, deployed
// to its own AWS account, so beta and prod can't drift apart:
//
//   npm run diff:beta     npm run deploy:beta
//   npm run diff:prod     npm run deploy:prod
//
// In each account the stacks are simply named `petals-api` and `petals-site`.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, Stage, Tags } from 'aws-cdk-lib';
import { ApiStack } from '../lib/api-stack';
import { SiteStack } from '../lib/site-stack';
import { childZones, type Hosting, orgDns, type StageName, stages } from '../lib/stages';

const siteDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
if (!existsSync(join(siteDir, 'index.html'))) {
  throw new Error(`No built site at ${siteDir}. Run \`npm run build\` in the petals folder first.`);
}

const app = new App();
Tags.of(app).add('project', 'petals'); // shows up in Cost Explorer, so you can see what Petals costs

for (const [name, env] of Object.entries(stages) as [StageName, (typeof stages)[StageName]][]) {
  const stage = new Stage(app, name, { env: { account: env.account, region: env.region } });
  Tags.of(stage).add('stage', name);
  const hosting = env.hosting as Hosting; // widened, so both branches type-check
  const api = new ApiStack(stage, 'Api', {
    stackName: 'petals-api',
    isProd: name === 'prod',
    ...(hosting === 'apigateway' ? { siteDir } : {}),
    domain: { name: env.domain, parentZone: orgDns.zone, delegationRoleArn: orgDns.delegationRoleArn, childZones: childZones[name] },
    terminationProtection: name === 'prod',
    description: `Petals word game (${name}): scoreboard API (API Gateway + Lambda + DynamoDB)`,
  });
  if (hosting === 'cloudfront') {
    new SiteStack(stage, 'Site', {
      stackName: 'petals-site',
      siteDir,
      apiDomain: api.apiDomain,
      description: `Petals word game (${name}): static website (S3 + CloudFront)`,
    });
  }
}
