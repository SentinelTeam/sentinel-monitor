// What the pages ask of the API from the browser, through the proxy in app/api, as the person who is signed in. A session that ran out
// sends the person to the login; a change the person may not make comes back as the server's message.
import type {
  ApiUser,
  ModelHosts,
  ModelOption,
  ReaderAction,
  BrowseItem,
  ForecastRating,
  TwitterAddResult,
  Lookup,
  Research,
  ResearchCommandBody,
  ResearchReportSaved,
  ResearchSearchResult,
  TwitterAsk,
  TwitterAskSummary,
  TwitterReplaceResult,
  WeeklySourceItems,
} from '../../api/schemas';
import type { Account, AccountStatus, List } from '../settings/twitter';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 && typeof window !== 'undefined') {
    window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) throw new ApiError(json?.error ?? res.statusText, res.status);
  return json as T;
}

// The items of one source in a weekly digest (the week by its last day; `topic` for a weekly about a topic), for the page read by source.
export const getWeeklySourceItems = (weekEnd: string, source: string, topic?: string) =>
  call<WeeklySourceItems>(
    'GET',
    `weekly-digests/${weekEnd}/items?source=${encodeURIComponent(source)}${topic ? `&topic=${encodeURIComponent(topic)}` : ''}`,
  );

// What the person thinks of a forecasting question (analysts and above): four marks from 1 to 5, or null, and notes.
export const rateForecastQuestion = (id: number, rating: ForecastRating) =>
  call<ForecastRating>('PUT', `forecast-questions/${id}/rating`, rating);

// Says what the person just did with a point or a storyline (marked it, copied it, downloaded it), so that it is kept with their name.
// These need a person: with nobody signed in the call sends the browser to the login, and it throws.
export const recordActions = (actions: ReaderAction[]) =>
  call<null>('POST', 'reader-actions', { client: 'web', actions });

const who = (username: string) => `twitter/accounts/${encodeURIComponent(username)}`;

export interface ItemsFilter {
  kind?: string; // one or more kinds, separated by commas
  source?: string;
  q?: string;
  list?: string;
  since?: string; // ISO time
  before?: string; // ISO time: at or before this
  limit?: number;
}

export interface NewAsk {
  filter: string;
  summary: string;
  list?: string;
  usernames?: string;
  days: number;
}

export const researchApi = {
  run: (id: number) => call<Research>('GET', `research/${id}`),
  // `document`: the person's own text to start from (optional).
  start: (question: string, days: number, mode: 'auto' | 'supervised' = 'auto', document?: string) =>
    call<{ id: number }>('POST', 'research', { question, days, mode, ...(document ? { document } : {}) }),
  cancel: (id: number) => call<unknown>('DELETE', `research/${id}`),
  // A person's edit of a finished report (the citations are checked again; the answer says what was taken out), and the model's text put back.
  editReport: (id: number, text: string) => call<ResearchReportSaved>('PUT', `research/${id}/report`, { text }),
  restoreReport: (id: number) => call<ResearchReportSaved>('POST', `research/${id}/report/restore`),
  // A question about the run, answered by the worker from what the run holds (no new search); the answer arrives in the run's `questions`.
  ask: (id: number, question: string) =>
    call<{ id: number; questionId: number }>('POST', `research/${id}/questions`, { question }),
  // Give an answer to the main agent of a session that waits: the next round, or the report, takes it into account.
  useAnswer: (id: number, question: number) => call<unknown>('POST', `research/${id}/questions/${question}/use`),
  // A person steering a supervised session (api/research/routes.ts): change a lead's choice, start the next round, or write the report now.
  command: (id: number, body: ResearchCommandBody) => call<unknown>('POST', `research/${id}/commands`, body),
  // A lead the person adds by hand (what to look into, why it matters, how to check it).
  addLead: (id: number, lead: { text: string; matters?: string; howToCheck?: string }) =>
    call<unknown>('POST', `research/${id}/leads`, lead),
  // A search by hand over our items or the discussions; the latest results can then be attached to a lead (as a new one or an existing one).
  search: (
    id: number,
    query: string,
    source: 'items' | 'discussions',
    mode: 'both' | 'words' | 'meaning' = 'both',
    days?: number,
  ) => call<ResearchSearchResult>('POST', `research/${id}/searches`, { query, source, mode, days }),
  star: (id: number, key: string, starred: boolean) => call<unknown>('POST', `research/${id}/stars`, { key, starred }),
  addItems: (id: number, refs: string[]) => call<unknown>('POST', `research/${id}/items`, { refs }),
  addLeadItems: (id: number, lead: string, refs: string[]) =>
    call<unknown>('POST', `research/${id}/leads/${lead}/items`, { refs }),
  // "Check it now": one search for a lead; its findings wait to be used or discarded.
  check: (id: number, lead: string) => call<unknown>('POST', `research/${id}/checks`, { lead }),
  // An agent sent to find something out in the person's own words: the same job as a check, with a question instead of a lead.
  dispatch: (id: number, question: string) => call<unknown>('POST', `research/${id}/checks`, { question }),
  // Use a finished check (`as`: give it to the main agent, turn its open points into leads, or both) or discard it.
  decide: (id: number, check: number, decision: 'use' | 'discard', as?: 'agent' | 'leads' | 'both') =>
    call<unknown>('POST', `research/${id}/checks/${check}`, as ? { decision, as } : { decision }),
};
export const lookupApi = {
  lookup: (id: number) => call<Lookup>('GET', `lookups/${id}`),
  start: (description: string, days: number) => call<{ id: number }>('POST', 'lookups', { description, days }),
  cancel: (id: number) => call<unknown>('DELETE', `lookups/${id}`),
};

export const twitterApi = {
  asks: () => call<{ asks: TwitterAskSummary[] }>('GET', 'twitter/asks').then((r) => r.asks),
  ask: (id: number) => call<TwitterAsk>('GET', `twitter/asks/${id}`),
  startAsk: (ask: NewAsk) => call<{ id: number; total: number; estimateUsd: number }>('POST', 'twitter/asks', ask),
  cancelAsk: (id: number) => call<unknown>('DELETE', `twitter/asks/${id}`),
  accounts: () => call<{ accounts: Account[] }>('GET', 'twitter/accounts').then((r) => r.accounts),
  lists: () => call<{ lists: List[] }>('GET', 'twitter/lists').then((r) => r.lists),
  add: (usernames: string, list: string) =>
    call<TwitterAddResult>('POST', 'twitter/accounts', { usernames, ...(list && { list }) }),
  setStatus: (username: string, status: Exclude<AccountStatus, 'not_found'>) =>
    call<unknown>('PATCH', who(username), { status }),
  remove: (username: string) => call<unknown>('DELETE', who(username)),
  replaceList: (name: string, usernames: string) =>
    call<TwitterReplaceResult>('PUT', `twitter/lists/${encodeURIComponent(name)}`, { usernames }),
  deleteList: (name: string) => call<{ accounts: number }>('DELETE', `twitter/lists/${encodeURIComponent(name)}`),
};

export const itemsApi = {
  items: (f: ItemsFilter) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') params.set(k, String(v));
    return call<{ items: BrowseItem[] }>('GET', `items?${params}`).then((r) => r.items);
  },
};

// The Users screen (administrators only).
export const usersApi = {
  list: () => call<{ users: ApiUser[] }>('GET', 'users').then((r) => r.users),
  setRole: (id: string, role: string) => call<unknown>('PATCH', `users/${encodeURIComponent(id)}`, { role }),
  ban: (id: string, reason: string) =>
    call<unknown>('POST', `users/${encodeURIComponent(id)}/ban`, reason.trim() ? { reason: reason.trim() } : {}),
  unban: (id: string) => call<unknown>('POST', `users/${encodeURIComponent(id)}/unban`, {}),
};

// The models a setting could use (Settings → Analysis: administrators only).
export const modelsApi = {
  list: () => call<{ models: ModelOption[] }>('GET', 'models').then((r) => r.models),
  hosts: (model: string) => call<ModelHosts>('GET', `models/hosts?model=${encodeURIComponent(model)}`),
  // hosts: null leaves the pin to the defaults, a list pins to those hosts, [] pins none.
  use: (key: string, model: string, hosts: string[] | null) =>
    call<unknown>('PUT', `analysis-settings/models/${encodeURIComponent(key)}`, { model, hosts }),
  reset: (key: string) => call<unknown>('DELETE', `analysis-settings/models/${encodeURIComponent(key)}`),
};
