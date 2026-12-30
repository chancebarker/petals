// Email sign-in: prove you own an email address by typing the code sent to it.
//
//   CognitoAuth  on AWS: Amazon Cognito sends the code (passwordless EMAIL_OTP).
//   DevAuth      on the box and in tests: prints the code instead of emailing it.
//
// The API only needs two steps, so both look the same from the outside.

import { createHash, randomBytes, randomInt } from 'node:crypto';
import { CODE_LENGTH } from '../src/auth-code';
import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  RespondToAuthChallengeCommand,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';

export type StartResult = { session: string } | { error: 'unknown-email' | 'rate-limited' };
export type VerifyResult = { sub: string } | { error: 'wrong-code' | 'expired' | 'rate-limited' };

/** Cognito errors that mean "slow down" rather than a bug. */
const RATE_LIMITED = new Set(['LimitExceededException', 'TooManyRequestsException', 'TooManyFailedAttemptsException']);

export interface EmailAuth {
  /**
   * Send a code to `email`. With `create`, a sign-in identity is made for a new
   * email (someone accepting an invite); without it, unknown emails are refused.
   */
  start(email: string, opts: { create: boolean }): Promise<StartResult>;
  /** Check the code. On success, `sub` is a stable id for this email. */
  verify(email: string, session: string, code: string): Promise<VerifyResult>;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;

/** For the box and tests: codes are logged (or captured), not emailed. */
export class DevAuth implements EmailAuth {
  private users = new Set<string>();
  private pending = new Map<string, { email: string; code: string }>();
  /** The last code sent to each email, so tests can "read their inbox". */
  readonly inbox = new Map<string, string>();

  constructor(private log: (msg: string) => void = console.log) {}

  async start(email: string, { create }: { create: boolean }): Promise<StartResult> {
    if (!this.users.has(email)) {
      if (!create) return { error: 'unknown-email' };
      this.users.add(email);
    }
    const code = String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
    const session = randomBytes(12).toString('hex');
    this.pending.set(session, { email, code });
    this.inbox.set(email, code);
    this.log(`[petals dev auth] sign-in code for ${email}: ${code}`);
    return { session };
  }

  async verify(email: string, session: string, code: string): Promise<VerifyResult> {
    const p = this.pending.get(session);
    if (!p || p.email !== email) return { error: 'expired' };
    if (p.code !== code) return { error: 'wrong-code' };
    this.pending.delete(session);
    return { sub: `dev-${createHash('sha256').update(email).digest('hex').slice(0, 16)}` };
  }
}

/**
 * Amazon Cognito user pool with passwordless email codes (the "choice-based"
 * USER_AUTH flow with EMAIL_OTP). Users are created by the API, never by
 * signing up, so only invited people (or existing players) can get a code.
 */
export class CognitoAuth implements EmailAuth {
  constructor(
    private userPoolId: string,
    private clientId: string,
    private cognito: Pick<CognitoIdentityProviderClient, 'send'> = new CognitoIdentityProviderClient({}),
  ) {}

  private async exists(email: string) {
    try {
      await this.cognito.send(new AdminGetUserCommand({ UserPoolId: this.userPoolId, Username: email }));
      return true;
    } catch (err) {
      if (err instanceof UserNotFoundException) return false;
      throw err;
    }
  }

  private async create(email: string) {
    await this.cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: this.userPoolId,
        Username: email,
        UserAttributes: [
          { Name: 'email', Value: email },
          // Ownership is proven by the code they type next; Cognito only emails verified addresses.
          { Name: 'email_verified', Value: 'true' },
        ],
        MessageAction: 'SUPPRESS', // no Cognito "welcome" email; our code email is enough
      }),
    );
    // Cognito requires a password on every user even when nobody uses one. A long
    // random one that is never stored moves the user out of FORCE_CHANGE_PASSWORD.
    await this.cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: this.userPoolId,
        Username: email,
        Password: `${randomBytes(24).toString('base64url')}aA1!`,
        Permanent: true,
      }),
    );
  }

  async start(email: string, { create }: { create: boolean }): Promise<StartResult> {
    if (!(await this.exists(email))) {
      if (!create) return { error: 'unknown-email' };
      await this.create(email);
    }
    let res;
    try {
      res = await this.cognito.send(
        new InitiateAuthCommand({
          ClientId: this.clientId,
          AuthFlow: 'USER_AUTH',
          AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'EMAIL_OTP' },
        }),
      );
    } catch (err) {
      if (RATE_LIMITED.has((err as Error).name)) return { error: 'rate-limited' };
      throw err;
    }
    if (res.ChallengeName !== 'EMAIL_OTP' || !res.Session) {
      throw new Error(`Unexpected Cognito challenge: ${res.ChallengeName}`);
    }
    return { session: res.Session };
  }

  async verify(email: string, session: string, code: string): Promise<VerifyResult> {
    try {
      const res = await this.cognito.send(
        new RespondToAuthChallengeCommand({
          ClientId: this.clientId,
          ChallengeName: 'EMAIL_OTP',
          Session: session,
          ChallengeResponses: { USERNAME: email, EMAIL_OTP_CODE: code },
        }),
      );
      const idToken = res.AuthenticationResult?.IdToken;
      if (!idToken) return { error: 'wrong-code' };
      // Straight from Cognito over TLS, so the payload can be read without re-verifying the signature.
      const claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')) as { sub: string };
      return { sub: claims.sub };
    } catch (err) {
      const name = (err as Error).name;
      if (name === 'CodeMismatchException') return { error: 'wrong-code' };
      if (RATE_LIMITED.has(name)) return { error: 'rate-limited' };
      // A bad, tampered or stale session, or a user that doesn't exist: just "start again".
      if (['ExpiredCodeException', 'NotAuthorizedException', 'InvalidParameterException', 'UserNotFoundException'].includes(name)) {
        return { error: 'expired' };
      }
      throw err;
    }
  }
}
