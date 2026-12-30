import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiStack } from '../lib/api-stack';

const SITE = mkdtempSync(join(tmpdir(), 'petals-site-'));
writeFileSync(join(SITE, 'index.html'), '<!doctype html>');

const template = (isProd: boolean) => Template.fromStack(new ApiStack(new App(), 'Test', { isProd }));

describe('ApiStack', () => {
  const beta = template(false);
  const prod = template(true);

  it('has one on-demand table with point-in-time recovery and no indexes', () => {
    beta.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: Match.absent(),
      Replicas: [Match.objectLike({ PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true } })],
    });
  });

  it('keeps prod data: retained and deletion-protected; beta can be torn down', () => {
    const table = (t: Template) => Object.values(t.findResources('AWS::DynamoDB::GlobalTable'))[0];
    expect(table(prod).DeletionPolicy).toBe('Retain');
    expect(table(beta).DeletionPolicy).toBe('Delete');
    prod.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      Replicas: [Match.objectLike({ DeletionProtectionEnabled: true })],
    });
  });

  it('runs the handler on ARM with the table name', () => {
    beta.hasResourceProperties('AWS::Lambda::Function', {
      Architectures: ['arm64'],
      Environment: { Variables: { TABLE_NAME: Match.anyValue() } },
    });
  });

  it('routes /api/{proxy+} and throttles the stage', () => {
    beta.resourcePropertiesCountIs('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /api/{proxy+}' }, 1);
    beta.resourcePropertiesCountIs('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /api/{proxy+}' }, 1);
    beta.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 },
    });
  });

  it('signs in by email code only, with no self sign-up', () => {
    beta.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolTier: 'ESSENTIALS',
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
      Policies: Match.objectLike({ SignInPolicy: { AllowedFirstAuthFactors: Match.arrayWith(['EMAIL_OTP']) } }),
    });
    beta.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_AUTH']),
      GenerateSecret: false,
    });
  });

  it('lets the Lambda manage users but nothing broader', () => {
    beta.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminSetUserPassword'],
          }),
        ]),
      },
    });
  });

  it('runs on Node.js 24', () => {
    beta.hasResourceProperties('AWS::Lambda::Function', { Runtime: 'nodejs24.x' });
  });

  it('serves the page from the API only when asked to', () => {
    beta.resourcePropertiesCountIs('AWS::ApiGatewayV2::Route', { RouteKey: '$default' }, 0);
    const withSite = Template.fromStack(new ApiStack(new App(), 'WithSite', { isProd: false, siteDir: SITE }));
    withSite.resourcePropertiesCountIs('AWS::ApiGatewayV2::Route', { RouteKey: '$default' }, 1);
    withSite.resourcePropertiesCountIs('AWS::Lambda::Function', { Runtime: 'nodejs24.x' }, 2);
  });

  it('puts the stage on its own subdomain with a validated certificate', () => {
    const t = Template.fromStack(
      new ApiStack(new App(), 'WithDomain', {
        isProd: true,
        siteDir: SITE,
        domain: { name: 'petals.example.dev', parentZone: 'example.dev', delegationRoleArn: 'arn:aws:iam::111111111111:role/d' },
      }),
    );
    t.hasResourceProperties('AWS::Route53::HostedZone', { Name: 'petals.example.dev.' });
    t.hasResourceProperties('AWS::CertificateManager::Certificate', { DomainName: 'petals.example.dev', ValidationMethod: 'DNS' });
    t.hasResourceProperties('AWS::ApiGatewayV2::DomainName', { DomainName: 'petals.example.dev' });
    t.resourceCountIs('AWS::ApiGatewayV2::ApiMapping', 1);
    t.resourcePropertiesCountIs('AWS::Route53::RecordSet', { Type: 'A' }, 1);
    t.resourcePropertiesCountIs('AWS::Route53::RecordSet', { Type: 'AAAA' }, 1);
    t.resourceCountIs('Custom::CrossAccountZoneDelegation', 1);
    t.hasOutput('SiteUrl', { Value: 'https://petals.example.dev/' });
  });

  it('delegates zones that sit under its own', () => {
    const t = Template.fromStack(
      new ApiStack(new App(), 'WithChild', {
        isProd: true,
        siteDir: SITE,
        domain: {
          name: 'petals.example.dev',
          parentZone: 'example.dev',
          delegationRoleArn: 'arn:aws:iam::111111111111:role/d',
          childZones: [{ name: 'beta.petals.example.dev', nameServers: ['ns-1.example.com', 'ns-2.example.com'] }],
        },
      }),
    );
    t.hasResourceProperties('AWS::Route53::RecordSet', {
      Type: 'NS',
      Name: 'beta.petals.example.dev.',
      ResourceRecords: ['ns-1.example.com.', 'ns-2.example.com.'],
    });
  });
});
