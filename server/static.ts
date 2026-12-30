// Serves the built game (dist/) from Lambda, for hosting without CloudFront:
//
//   browser ─HTTPS─▶ API Gateway ─┬─ /api/*      ─▶ API Lambda (server/lambda.ts)
//                                 └─ everything  ─▶ this Lambda (files bundled in)
//
// Every file is read into memory when a Lambda container starts, and compressed the
// first time it's asked for (the 400 definition files would make compressing them
// all up front slow). Same caching rules as the
// CloudFront version: content-hashed assets for a year, everything else revalidated.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);

const SECURITY_HEADERS = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

interface File {
  body: Buffer;
  compressible: boolean;
  br?: Buffer;
  gzip?: Buffer;
  type: string;
  etag: string;
  cacheControl: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

export function loadSite(root: string): Map<string, File> {
  const files = new Map<string, File>();
  for (const full of walk(root)) {
    const path = `/${relative(root, full).split('\\').join('/')}`;
    const ext = extname(full);
    const body = readFileSync(full);
    files.set(path, {
      body,
      compressible: COMPRESSIBLE.has(ext) && body.length > 256,
      type: TYPES[ext] ?? 'application/octet-stream',
      etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`,
      cacheControl: path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
  return files;
}

export function createStaticHandler(root: string) {
  const files = loadSite(root);

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const method = event.requestContext.http.method;
    if (method !== 'GET' && method !== 'HEAD') {
      return { statusCode: 405, headers: { allow: 'GET, HEAD', ...SECURITY_HEADERS }, body: '' };
    }
    let path = decodeURIComponent(event.rawPath || '/');
    if (path.endsWith('/')) path += 'index.html';
    // The game is a single page: unknown paths without a file extension get the page.
    const file = files.get(path) ?? (extname(path) ? undefined : files.get('/index.html'));
    if (!file) {
      return { statusCode: 404, headers: { 'content-type': 'text/plain', ...SECURITY_HEADERS }, body: 'Not found' };
    }

    const headers: Record<string, string> = {
      'content-type': file.type,
      'cache-control': file.cacheControl,
      etag: file.etag,
      vary: 'accept-encoding',
      ...SECURITY_HEADERS,
    };
    const h = event.headers ?? {};
    if (h['if-none-match'] === file.etag) return { statusCode: 304, headers, body: '' };

    const accept = h['accept-encoding'] ?? '';
    let body = file.body;
    if (file.compressible && /\bbr\b/.test(accept)) {
      // Quality 9, not the default 11: puzzles.json took over 8 seconds on this small Lambda
      // at 11 (the timeout is 10), and 9 is ~20x faster for a file ~15% bigger.
      body = file.br ??= brotliCompressSync(file.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
      headers['content-encoding'] = 'br';
    } else if (file.compressible && /\bgzip\b/.test(accept)) {
      body = file.gzip ??= gzipSync(file.body, { level: 9 });
      headers['content-encoding'] = 'gzip';
    }
    return {
      statusCode: 200,
      headers,
      body: method === 'HEAD' ? '' : body.toString('base64'),
      isBase64Encoded: true,
    };
  };
}

// In the Lambda bundle the site sits in ./site next to this file (copied at build time).
export const handler = process.env.AWS_LAMBDA_FUNCTION_NAME
  ? createStaticHandler(join(dirname(fileURLToPath(import.meta.url)), 'site'))
  : undefined;
