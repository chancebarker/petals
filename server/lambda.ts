// AWS Lambda entry point: turns an API Gateway (HTTP API) event into the same
// framework-free handler the home box runs, backed by DynamoDB instead of a file.

import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import puzzles from '../public/puzzles.json';
import type { PuzzleSet } from '../src/game';
import { createApi, type ApiRequest } from './api';
import { CognitoAuth } from './auth';
import { DynamoStore } from './dynamo-store';

const MAX_BODY = 16_384;

/** Exported for tests. */
export function toApiRequest(event: APIGatewayProxyEventV2): ApiRequest | { error: string } {
  // HTTP API (payload v2) hands cookies over as ["name=value", ...].
  const cookies: Record<string, string> = {};
  for (const c of event.cookies ?? []) {
    const eq = c.indexOf('=');
    if (eq > 0) cookies[c.slice(0, eq).trim()] = c.slice(eq + 1).trim();
  }
  let body: unknown;
  if (event.body) {
    const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    if (text.length > MAX_BODY) return { error: 'Body too large' };
    try {
      body = JSON.parse(text);
    } catch {
      return { error: 'Body must be JSON' };
    }
  }
  return {
    method: event.requestContext.http.method,
    path: event.rawPath,
    cookies,
    body,
  };
}

const respond = (statusCode: number, body: unknown, cookies?: string[]): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
  ...(cookies?.length ? { cookies } : {}),
});

// Created once per Lambda container and reused across requests (warm starts).
let api: ReturnType<typeof createApi> | undefined;

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const { TABLE_NAME, USER_POOL_ID, USER_POOL_CLIENT_ID } = process.env;
  if (!TABLE_NAME || !USER_POOL_ID || !USER_POOL_CLIENT_ID) throw new Error('Missing environment variables');
  api ??= createApi(new DynamoStore(TABLE_NAME), puzzles as PuzzleSet, {
    auth: new CognitoAuth(USER_POOL_ID, USER_POOL_CLIENT_ID),
  });

  const req = toApiRequest(event);
  if ('error' in req) return respond(400, req);
  const res = await api(req);
  return respond(res.status, res.body, res.cookies);
}
