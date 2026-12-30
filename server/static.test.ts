import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createStaticHandler } from './static';

const root = mkdtempSync(join(tmpdir(), 'petals-static-'));
mkdirSync(join(root, 'assets'));
writeFileSync(join(root, 'index.html'), '<!doctype html><title>Petals</title>');
writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log("hi")'.repeat(50));
writeFileSync(join(root, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
const handle = createStaticHandler(root);

const get = (rawPath: string, headers: Record<string, string> = {}, method = 'GET') =>
  handle({ rawPath, headers, requestContext: { http: { method } } } as unknown as APIGatewayProxyEventV2);

describe('static site Lambda', () => {
  it('serves the page at / with no-cache and security headers', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    expect(Buffer.from(res.body!, 'base64').toString()).toContain('Petals');
  });

  it('caches content-hashed assets for a year and compresses them', async () => {
    const res = await get('/assets/app-abc123.js', { 'accept-encoding': 'gzip, deflate' });
    expect(res.headers).toMatchObject({ 'cache-control': 'public, max-age=31536000, immutable', 'content-encoding': 'gzip' });
    expect(gunzipSync(Buffer.from(res.body!, 'base64')).toString()).toContain('console.log');
    const br = await get('/assets/app-abc123.js', { 'accept-encoding': 'gzip, br' });
    expect(br.headers?.['content-encoding']).toBe('br');
  });

  it('serves images as binary, uncompressed', async () => {
    const res = await get('/icon.png', { 'accept-encoding': 'gzip' });
    expect(res.headers?.['content-type']).toBe('image/png');
    expect(res.headers?.['content-encoding']).toBeUndefined();
    expect(Buffer.from(res.body!, 'base64')[1]).toBe(0x50);
  });

  it('answers 304 when the browser already has the file', async () => {
    const first = await get('/');
    const again = await get('/', { 'if-none-match': String(first.headers!.etag) });
    expect(again.statusCode).toBe(304);
  });

  it('sends the page for unknown paths, but 404 for missing files', async () => {
    expect((await get('/some/page')).headers?.['content-type']).toContain('text/html');
    expect((await get('/missing.js')).statusCode).toBe(404);
  });

  it('only serves reads', async () => {
    expect((await get('/', {}, 'POST')).statusCode).toBe(405);
  });
});
