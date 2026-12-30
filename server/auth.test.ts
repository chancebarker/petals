import { describe, expect, it } from 'vitest';
import { CognitoAuth } from './auth';

/** A fake Cognito client whose every call fails with the given error name. */
const failing = (name: string) => ({
  send: async () => {
    throw Object.assign(new Error(name), { name });
  },
});

describe('CognitoAuth error handling', () => {
  it.each([
    ['InvalidParameterException', 'expired'], // a tampered or malformed session
    ['NotAuthorizedException', 'expired'],
    ['ExpiredCodeException', 'expired'],
    ['UserNotFoundException', 'expired'],
    ['CodeMismatchException', 'wrong-code'],
    ['LimitExceededException', 'rate-limited'],
    ['TooManyRequestsException', 'rate-limited'],
  ])('turns %s into a clean "%s" instead of a crash', async (name, expected) => {
    const auth = new CognitoAuth('pool', 'client', failing(name) as never);
    expect(await auth.verify('a@example.com', 'x', '12345678')).toEqual({ error: expected });
  });

  it('still surfaces errors it does not recognise', async () => {
    const auth = new CognitoAuth('pool', 'client', failing('InternalErrorException') as never);
    await expect(auth.verify('a@example.com', 'x', '12345678')).rejects.toThrow('InternalErrorException');
  });
});
