// The Petals scoreboard API:
//
//   browser ─▶ CloudFront /api/* ─▶ API Gateway (HTTP API) ─▶ Lambda ─▶ DynamoDB
//                                                                └──▶ Cognito (email codes)
//
// The Lambda runs the same server/api.ts the home box runs, with a DynamoDB store.
// Everything here is serverless and pay-per-request: at family scale it sits in
// the free tier, and costs nothing while nobody plays.

import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { ApiMapping, DomainName, HttpApi, HttpMethod } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53targets from 'aws-cdk-lib/aws-route53-targets';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PETALS = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER = join(PETALS, 'server');

export interface ApiStackProps extends StackProps {
  /** Prod keeps its data if the stack is deleted, and can't be deleted by accident. */
  isProd: boolean;
  /**
   * Built site (dist/) to serve from this API as well, for hosting without CloudFront.
   * Leave out when CloudFront serves the site (SiteStack).
   */
  siteDir?: string;
  /** Custom domain for this stage (e.g. petals.example.com), delegated from the org zone. */
  domain?: {
    name: string;
    parentZone: string;
    delegationRoleArn: string;
    /** Zones below this one that live elsewhere (see childZones in stages.ts). */
    childZones?: { name: string; nameServers: string[] }[];
  };
}

export class ApiStack extends Stack {
  /** Hostname of the API, for CloudFront's /api/* origin. */
  readonly apiDomain: string;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    // One table for players, sessions, invites and progress; key design in server/dynamo-store.ts.
    const table = new dynamodb.TableV2(this, 'Table', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      timeToLiveAttribute: 'ttl', // rate-limit counters delete themselves
      // Restore to any second in the last 35 days, e.g. after a bad deploy.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: props.isProd,
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // Email sign-in. Nobody can sign up on their own: the API creates a user only for
    // someone holding a valid invite, then Cognito emails them a 6-digit code.
    const users = new cognito.UserPool(this, 'Users', {
      featurePlan: cognito.FeaturePlan.ESSENTIALS, // needed for passwordless sign-in
      signInAliases: { email: true },
      selfSignUpEnabled: false,
      signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Cognito's built-in sender: up to 50 emails a day, plenty for a family, and no
      // SES setup. Move to SES with a example.com address if that ever gets tight.
      email: cognito.UserPoolEmail.withCognito(),
      deletionProtection: props.isProd,
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    const usersClient = users.addClient('Api', {
      authFlows: { user: true }, // the choice-based USER_AUTH flow, which offers EMAIL_OTP
      generateSecret: false,
      preventUserExistenceErrors: true,
    });

    const fn = new NodejsFunction(this, 'Handler', {
      entry: join(SERVER, 'lambda.ts'),
      // The handler's code and dependencies live in the petals project, not infra/.
      projectRoot: PETALS,
      depsLockFilePath: join(PETALS, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64, // Graviton: ~20% cheaper per ms than x86
      memorySize: 256,
      timeout: Duration.seconds(10),
      environment: {
        TABLE_NAME: table.tableName,
        USER_POOL_ID: users.userPoolId,
        USER_POOL_CLIENT_ID: usersClient.userPoolClientId,
      },
      bundling: {
        format: OutputFormat.ESM,
        minify: true,
        sourceMap: true,
        // The Node.js runtime already includes AWS SDK v3, so don't bundle it.
        externalModules: ['@aws-sdk/*'],
      },
      loggingFormat: lambda.LoggingFormat.JSON,
      logGroup: new logs.LogGroup(this, 'HandlerLogs', {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    // Least privilege: read/write this one table, and only the user-pool actions the
    // API uses (sending and checking codes needs no IAM permission at all).
    table.grantReadWriteData(fn);
    users.grant(fn, 'cognito-idp:AdminGetUser', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword');

    // Without CloudFront, API Gateway serves the page as well: everything that isn't
    // /api/* goes to a small Lambda holding the built files. Same address for page and
    // API, so the sign-in cookie works exactly as it does behind CloudFront.
    const site = props.siteDir
      ? new NodejsFunction(this, 'Site', {
          entry: join(SERVER, 'static.ts'),
          projectRoot: PETALS,
          depsLockFilePath: join(PETALS, 'package-lock.json'),
          runtime: lambda.Runtime.NODEJS_24_X,
          architecture: lambda.Architecture.ARM_64,
          memorySize: 256, // also buys CPU for compressing the files once per container
          timeout: Duration.seconds(10),
          description: `Petals web page (${relative(PETALS, props.siteDir)})`,
          bundling: {
            format: OutputFormat.ESM,
            minify: true,
            commandHooks: {
              beforeBundling: () => [],
              beforeInstall: () => [],
              // Ship the built site next to the handler.
              afterBundling: (_in: string, out: string) => [`cp -r "${props.siteDir}" "${out}/site"`],
            },
          },
          loggingFormat: lambda.LoggingFormat.JSON,
          logGroup: new logs.LogGroup(this, 'SiteLogs', {
            retention: logs.RetentionDays.ONE_MONTH,
            removalPolicy: RemovalPolicy.DESTROY,
          }),
        })
      : undefined;

    const api = new HttpApi(this, 'HttpApi', {
      description: 'Petals scoreboard API',
      createDefaultStage: false,
      ...(site ? { defaultIntegration: new HttpLambdaIntegration('Page', site) } : {}),
    });
    api.addRoutes({
      path: '/api/{proxy+}',
      methods: [HttpMethod.GET, HttpMethod.POST],
      integration: new HttpLambdaIntegration('Lambda', fn),
    });
    // A family makes a handful of requests a minute; this caps cost if a link leaks.
    const stage = api.addStage('LiveStage', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 20, burstLimit: 40 },
    });

    this.apiDomain = `${api.apiId}.execute-api.${this.region}.${this.urlSuffix}`;

    // Custom domain: this account hosts the stage's own zone (e.g. petals.example.com)
    // and asks the org's example.com zone to delegate it. A free ACM certificate,
    // validated through that zone, goes on an API Gateway regional custom domain.
    let siteUrl = stage.url;
    if (props.domain) {
      const { name, parentZone, delegationRoleArn } = props.domain;
      const zone = new route53.PublicHostedZone(this, 'Zone', { zoneName: name });
      zone.applyRemovalPolicy(props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY);
      for (const child of props.domain.childZones ?? []) {
        new route53.NsRecord(this, `Child-${child.name}`, {
          zone,
          recordName: `${child.name}.`,
          values: child.nameServers.map((ns) => `${ns}.`),
          ttl: Duration.hours(1),
        });
      }
      const delegation = new route53.CrossAccountZoneDelegationRecord(this, 'Delegation', {
        delegatedZone: zone,
        parentHostedZoneName: parentZone,
        delegationRole: iam.Role.fromRoleArn(this, 'OrgDelegationRole', delegationRoleArn),
      });
      const cert = new acm.Certificate(this, 'Cert', {
        domainName: name,
        validation: acm.CertificateValidation.fromDns(zone),
      });
      cert.node.addDependency(delegation); // validation needs the subdomain reachable first
      const domainName = new DomainName(this, 'Domain', { domainName: name, certificate: cert });
      new ApiMapping(this, 'Mapping', { api, domainName, stage });
      const target = route53.RecordTarget.fromAlias(
        new route53targets.ApiGatewayv2DomainProperties(domainName.regionalDomainName, domainName.regionalHostedZoneId),
      );
      new route53.ARecord(this, 'Alias', { zone, target });
      new route53.AaaaRecord(this, 'AliasIpv6', { zone, target });
      siteUrl = `https://${name}/`;
    }

    new CfnOutput(this, 'ApiUrl', { value: stage.url });
    if (site) new CfnOutput(this, 'SiteUrl', { value: siteUrl, description: 'The game, served by API Gateway' });
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'UserPoolId', { value: users.userPoolId });
  }
}
