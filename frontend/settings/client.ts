// What the settings page asks of the API, through the proxy in app/settings/api. Reading needs nothing; changing needs the write token.
import type { TwitterAddResult, TwitterReplaceResult } from '../../api/contract';
import type { Account, AccountStatus, List } from './twitter';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const res = await fetch(`/settings/api/${path}`, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(json?.error ?? res.statusText, res.status);
  return json as T;
}

const who = (username: string) => `accounts/${encodeURIComponent(username)}`;

export const twitterApi = {
  accounts: () => call<{ accounts: Account[] }>('GET', 'accounts', null).then((r) => r.accounts),
  lists: () => call<{ lists: List[] }>('GET', 'lists', null).then((r) => r.lists),
  add: (token: string, usernames: string, list: string) => call<TwitterAddResult>('POST', 'accounts', token, { usernames, ...(list && { list }) }),
  setStatus: (token: string, username: string, status: Exclude<AccountStatus, 'not_found'>) => call<unknown>('PATCH', who(username), token, { status }),
  remove: (token: string, username: string) => call<unknown>('DELETE', who(username), token),
  replaceList: (token: string, name: string, usernames: string) => call<TwitterReplaceResult>('PUT', `lists/${encodeURIComponent(name)}`, token, { usernames }),
  deleteList: (token: string, name: string) => call<{ accounts: number }>('DELETE', `lists/${encodeURIComponent(name)}`, token),
};
