// Local HTTP server for the home box: /api/* goes to the API handler, everything
// else is served from dist/ (after `npm run build`). In dev, Vite proxies /api here.

import { createServer, type IncomingMessage } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import type { PuzzleSet } from '../src/game';
import { createApi } from './api';
import { DevAuth } from './auth';
import { FileStore } from './store';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT ?? 8787);
const DATA = process.env.PETALS_DATA ?? join(ROOT, 'data', 'petals.json');
const DIST = join(ROOT, 'dist');

const puzzles = JSON.parse(readFileSync(join(ROOT, 'public', 'puzzles.json'), 'utf8')) as PuzzleSet;
// On the box, sign-in codes are printed here instead of emailed, and cookies work over plain http.
const api = createApi(new FileStore(DATA), puzzles, { auth: new DevAuth(), insecureCookies: true });

function parseCookies(header = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function readBody(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16_384) throw new Error('Body too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  try {
    if (url.pathname.startsWith('/api/')) {
      const result = await api({
        method: req.method ?? 'GET',
        path: url.pathname,
        cookies: parseCookies(req.headers.cookie),
        body: req.method === 'POST' ? await readBody(req) : undefined,
      });
      res.writeHead(result.status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...(result.cookies ? { 'set-cookie': result.cookies } : {}),
      });
      return res.end(JSON.stringify(result.body));
    }
    // static files with SPA fallback
    let file = normalize(join(DIST, url.pathname));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('No build found. Run `npm run build`, or use `npm run dev` for development.');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  } catch (err) {
    console.error(err);
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Bad request' }));
  }
}).listen(PORT, '0.0.0.0', () => console.log(`petals api on http://0.0.0.0:${PORT} (data: ${DATA})`));
