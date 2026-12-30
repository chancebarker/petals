// Talks to the Petals API. Signing in sets an HttpOnly session cookie, which the
// browser sends with every /api request on its own; nothing here touches it.
// Without a session the game runs solo on localStorage.

import type { Board, InviteInfo, Me } from '../server/api';
export type { Board, BoardPlayer, InviteInfo, Me } from '../server/api';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Pick up `?invite=<token>` from an invite link and tidy the URL. */
export function takeInviteFromUrl(): string | null {
  const url = new URL(location.href);
  const invite = url.searchParams.get('invite');
  if (!invite) return null;
  url.searchParams.delete('invite');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return invite;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? res.statusText);
  return data as T;
}

export const getMe = () => call<Me>('GET', '/me');
export const signOut = () => call<object>('POST', '/signout');
export const updateProfile = (changes: { name?: string; color?: string }) => call<Me>('POST', '/me/profile', changes);
export const getInvite = (token: string) => call<InviteInfo>('GET', `/invites/${encodeURIComponent(token)}`);
export const createInvite = (name: string) => call<{ token: string; expiresInDays: number }>('POST', '/invites', { name });
export const startSignIn = (email: string, invite?: string) =>
  call<{ session: string }>('POST', '/auth/start', { email, invite });
export const finishSignIn = (email: string, session: string, code: string, invite?: string) =>
  call<Me>('POST', '/auth/verify', { email, session, code, invite });

export const getBoard = (puzzleId: number) => call<Board>('GET', `/puzzles/${puzzleId}/board`);
export const postWords = (puzzleId: number, words: string[]) =>
  call<Board>('POST', `/puzzles/${puzzleId}/words`, { words });
export const postReveal = (puzzleId: number) => call<Board>('POST', `/puzzles/${puzzleId}/reveal`);
