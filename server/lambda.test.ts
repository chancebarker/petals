import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { toApiRequest } from './lambda';

const event = (over: Partial<APIGatewayProxyEventV2> = {}, method = 'GET') =>
  ({
    rawPath: '/api/me',
    headers: {},
    cookies: ['petals_session=abc', 'other=x=y'],
    requestContext: { http: { method } },
    isBase64Encoded: false,
    ...over,
  }) as unknown as APIGatewayProxyEventV2;

describe('toApiRequest', () => {
  it('maps method, path and cookies', () => {
    expect(toApiRequest(event())).toEqual({
      method: 'GET',
      path: '/api/me',
      cookies: { petals_session: 'abc', other: 'x=y' },
      body: undefined,
    });
  });
  it('parses JSON bodies, including base64-encoded ones', () => {
    const body = JSON.stringify({ words: ['kind'] });
    expect(toApiRequest(event({ body }, 'POST'))).toMatchObject({ body: { words: ['kind'] } });
    expect(
      toApiRequest(event({ body: Buffer.from(body).toString('base64'), isBase64Encoded: true }, 'POST')),
    ).toMatchObject({ body: { words: ['kind'] } });
  });
  it('rejects bad and oversized bodies', () => {
    expect(toApiRequest(event({ body: '{nope' }, 'POST'))).toEqual({ error: 'Body must be JSON' });
    expect(toApiRequest(event({ body: 'x'.repeat(20_000) }, 'POST'))).toEqual({ error: 'Body too large' });
  });
  it('copes with no cookies at all', () => {
    expect(toApiRequest(event({ cookies: undefined }))).toMatchObject({ cookies: {} });
  });
});
