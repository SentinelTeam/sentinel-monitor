// What the settings page asks of the API, through the proxy in app/settings/api. Reading needs nothing; changing needs the write token.
import type { TwitterAddResult, TwitterAsk, TwitterAskSummary, TwitterReplaceResult, TwitterTweet } from '../../api/contract';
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

export interface TweetFilter {
  list?: string;
  user?: string;
  since?: string; // ISO time
  before?: string; // ISO time: older than this
  limit?: number;
}

export interface NewAsk {
  filter: string;
  summary: string;
  list?: string;
  usernames?: string;
  days: number;
}

export const twitterApi = {
  asks: () => call<{ asks: TwitterAskSummary[] }>('GET', 'asks', null).then((r) => r.asks),
  ask: (id: number) => call<TwitterAsk>('GET', `asks/${id}`, null),
  startAsk: (token: string, ask: NewAsk) => call<{ id: number; total: number; estimateUsd: number }>('POST', 'asks', token, ask),
  cancelAsk: (token: string, id: number) => call<unknown>('DELETE', `asks/${id}`, token),
  tweets: (q: TweetFilter) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v));
    return call<{ tweets: TwitterTweet[] }>('GET', `tweets?${params}`, null).then((r) => r.tweets);
  },
  accounts: () => call<{ accounts: Account[] }>('GET', 'accounts', null).then((r) => r.accounts),
  lists: () => call<{ lists: List[] }>('GET', 'lists', null).then((r) => r.lists),
  add: (token: string, usernames: string, list: string) => call<TwitterAddResult>('POST', 'accounts', token, { usernames, ...(list && { list }) }),
  setStatus: (token: string, username: string, status: Exclude<AccountStatus, 'not_found'>) => call<unknown>('PATCH', who(username), token, { status }),
  remove: (token: string, username: string) => call<unknown>('DELETE', who(username), token),
  replaceList: (token: string, name: string, usernames: string) => call<TwitterReplaceResult>('PUT', `lists/${encodeURIComponent(name)}`, token, { usernames }),
  deleteList: (token: string, name: string) => call<{ accounts: number }>('DELETE', `lists/${encodeURIComponent(name)}`, token),
};
