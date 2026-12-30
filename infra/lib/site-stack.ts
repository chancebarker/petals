// The Petals website: the built game (../dist) in a private S3 bucket, served
// worldwide over HTTPS by CloudFront, which also forwards /api/* to the API stack.
//
//   browser ──HTTPS──▶ CloudFront (edge caches) ──signed request──▶ S3 bucket (private)
//
// The bucket is never public. CloudFront reads it through an Origin Access
// Control (OAC): the bucket policy lets in only this one distribution.

import { CfnOutput, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';

export interface SiteStackProps extends StackProps {
  /** Folder holding the built site (`npm run build` output). */
  siteDir: string;
  /** API Gateway hostname; CloudFront sends /api/* there. */
  apiDomain: string;
}

export class SiteStack extends Stack {
  constructor(scope: Construct, id: string, props: SiteStackProps) {
    super(scope, id, props);

    // Holds only build output, so it's safe to delete with the stack:
    // `cdk destroy` empties and removes it instead of leaving it behind.
    const bucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      comment: 'Petals website',
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // Caches for as long as each file's Cache-Control header says (set below).
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        // HSTS, no sniffing, no framing by other sites, etc.
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      // Same-origin API: the browser calls /api/* on the site's own domain, so no CORS.
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(props.apiDomain),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED, // scores change constantly
          // Pass the Authorization header and query string through, but not Host:
          // API Gateway must see its own hostname.
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        },
      },
      // Edge locations in North America and Europe only: the cheapest tier.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // When your domain is attached: add its certificate (from us-east-1), domainNames,
      // and minimumProtocolVersion TLS_V1_2_2021. The default *.cloudfront.net certificate
      // ignores that setting.
    });

    // Upload in two passes so caching fits each kind of file:
    // 1. assets/ files have a content hash in their names (index-CIZqzddY.js), so a
    //    new build means new names. Browsers and CloudFront can keep them for a year.
    const assets = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      destinationBucket: bucket,
      sources: [s3deploy.Source.asset(props.siteDir, { exclude: ['*', '!assets', '!assets/**'] })],
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
      prune: false, // keep last build's assets so open tabs don't break mid-game
    });

    // 2. Everything else (index.html, puzzles.json, favicon) keeps its name between
    //    builds, so browsers must check for a new copy each time. Then CloudFront's
    //    cache is cleared so the new version shows up within a minute or so.
    const pages = new s3deploy.BucketDeployment(this, 'DeployPages', {
      destinationBucket: bucket,
      sources: [s3deploy.Source.asset(props.siteDir, { exclude: ['assets', 'assets/**'] })],
      cacheControl: [s3deploy.CacheControl.fromString('no-cache')],
      prune: false,
      distribution,
      distributionPaths: ['/*'],
    });
    pages.node.addDependency(assets); // new index.html only after the files it points to

    new CfnOutput(this, 'SiteUrl', { value: `https://${distribution.distributionDomainName}` });
    new CfnOutput(this, 'BucketName', { value: bucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
  }
}
