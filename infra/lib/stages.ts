// Where each stage of Petals runs. Stages: alpha (your own computer, `npm run dev`) → beta → prod.
// The account IDs, domains, name servers and role below are placeholders: put your own in
// (and the account IDs in package.json's bootstrap scripts). Pinning them means deploying
// with the wrong AWS profile fails instead of landing in the wrong account.

// hosting: how the game's web page is served.
//   'cloudfront'  S3 + CloudFront in front of everything (the original design).
//   'apigateway'  API Gateway serves the page too, from a small Lambda. Used while
//                 AWS hasn't approved CloudFront for these new accounts (Dec 2026).
// domain: the stage's own address, a subdomain of the org's example.com zone (in the
// management account). Each stage hosts its subdomain's zone and
// delegates it from example.com through the org's DNS delegation role.
export const stages = {
  beta: { account: '111111111111', region: 'us-west-2', profile: 'petals-beta', hosting: 'apigateway', domain: 'beta.petals.example.com' },
  prod: { account: '222222222222', region: 'us-west-2', profile: 'petals-prod', hosting: 'apigateway', domain: 'petals.example.com' },
} as const;

/**
 * Zones that sit under another stage's zone. beta.petals.example.com is below
 * petals.example.com, which is prod's own zone, so prod must delegate it as well as
 * example.com: a resolver that already knows prod's zone asks there and would be told
 * beta doesn't exist. If beta's zone is ever recreated, copy its new name servers here
 * (aws route53 get-hosted-zone --profile petals-beta) and deploy prod.
 */
export const childZones: Partial<Record<StageName, { name: string; nameServers: string[] }[]>> = {
  prod: [
    {
      name: stages.beta.domain,
      nameServers: ['ns-1.example.com', 'ns-2.example.com', 'ns-3.example.com', 'ns-4.example.com'],
    },
  ],
};

/** The org's zone and the role that may write NS records into it (created separately, in the account that owns the zone). */
export const orgDns = {
  zone: 'example.com',
  delegationRoleArn: 'arn:aws:iam::333333333333:role/dns-delegation',
};

export type StageName = keyof typeof stages;
export type Hosting = 'cloudfront' | 'apigateway';
