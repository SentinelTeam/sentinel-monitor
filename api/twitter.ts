// The settings routes for Twitter: which accounts we follow and the lists they are in. Mounted by api/app.ts.
//   GET    /twitter/accounts                      every account: lists, tier, status, when it is checked next
//   POST   /twitter/accounts                      { usernames, list? } follow these, optionally in a list      (needs the token)
//   PATCH  /twitter/accounts/:username            { status: "active" | "paused" }                               (needs the token)
//   DELETE /twitter/accounts/:username            stop following; only if no tweet of it is stored              (needs the token)
//   GET    /twitter/lists                         every list with its members
//   POST   /twitter/asks                          { filter, summary, list | usernames, days? } a question over the tweets of a list     (needs the token)
//   GET    /twitter/asks                          the asks made, newest first
//   GET    /twitter/asks/:id                      one ask: progress, the answer when done, the tweets that passed
//   DELETE /twitter/asks/:id                      cancel it                                                                       (needs the token)
//   GET    /twitter/tweets?list=&user=&since=&before=&limit=   the tweets stored, newest first (limit 1–500, default 100).
//          since and before are inclusive; to page, pass the last tweet's time as before and skip the ids you already have
//   PUT    /twitter/lists/:name                   { usernames } the list holds exactly these accounts           (needs the token)
//   DELETE /twitter/lists/:name                   the accounts stay followed, without the list                   (needs the token)
// `usernames` is an array or one pasted text (one per line, commas or spaces; @name and x.com/name links are read).
// Reading is open, like the rest of the API. Changing needs `Authorization: Bearer <API_WRITE_TOKEN>`; with no token configured, changes are refused.
import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import { listNameOf, parseUsernames } from '../collect/twitter/rules';
import { TwitterAccountList, TwitterAddResult, TwitterAsk, TwitterAskCreated, TwitterAskList, TwitterListList, TwitterReplaceResult, TwitterTweetList } from './contract';
import { ASK } from '../analyze/config';
import type { AskStore } from './twitter-asks';
import type { TwitterStore } from './twitter-accounts';

const Usernames = z.union([z.string(), z.array(z.string())]);
const AddBody = z.strictObject({ usernames: Usernames, list: z.string().optional() });
const StatusBody = z.strictObject({ status: z.enum(['active', 'paused']) });
const ListBody = z.strictObject({ usernames: Usernames });

const TweetsQuery = z.object({
  list: z.string().optional(),
  user: z.string().optional(),
  since: z.coerce.date().optional(),
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const AskBody = z.strictObject({
  filter: z.string().trim().min(5, 'the filter question is too short').max(1000),
  summary: z.string().trim().min(5, 'the summary question is too short').max(1000),
  list: z.string().optional(),
  usernames: Usernames.optional(),
  days: z.number().int().min(1).max(ASK.maxDays).default(ASK.defaultDays),
});

const MAX_USERNAMES = 2_000; // one request: the whole seed is 2,800

const digest = (s: string) => createHash('sha256').update(s).digest();

export function twitterRouter(store: TwitterStore, writeToken: string | undefined, asks: AskStore): Router {
  const router = Router();
  router.use(express.json({ limit: '256kb' }));

  const needToken: RequestHandler = (req, res, next) => {
    if (!writeToken) return void res.status(503).json({ error: 'changes are off: API_WRITE_TOKEN is not set on the server' });
    const given = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    if (!given || !timingSafeEqual(digest(given), digest(writeToken))) return void res.status(401).json({ error: 'a valid token is needed to change settings' });
    next();
  };

  router.get('/accounts', async (_req, res) => {
    res.json(TwitterAccountList.parse({ accounts: await store.accounts() }));
  });

  router.get('/lists', async (_req, res) => {
    res.json(TwitterListList.parse({ lists: await store.lists() }));
  });

  router.get('/tweets', async (req, res) => {
    const q = TweetsQuery.safeParse(req.query);
    if (!q.success) return bad(res, z.prettifyError(q.error));
    const { list, user, ...rest } = q.data;
    if (list !== undefined && listNameOf(list) !== list) return bad(res, `"${list}" is not a list name: lowercase letters, digits, dashes and underscores`);
    if (user !== undefined && parseUsernames(user).valid[0] !== user) return bad(res, `"${user}" is not a username`);
    res.json(TwitterTweetList.parse({ tweets: await store.tweets({ ...rest, ...(list && { list }), ...(user && { user }) }) }));
  });

  router.get('/asks', async (_req, res) => {
    res.json(TwitterAskList.parse({ asks: await asks.list(50) }));
  });

  router.get('/asks/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad ask id "${req.params.id}"`);
    const found = await asks.get(id);
    if (!found) return void res.status(404).json({ error: `no ask ${id}` });
    res.json(TwitterAsk.parse(found));
  });

  router.post('/asks', needToken, async (req, res) => {
    const body = AskBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const { filter, summary, days } = body.data;
    const list = body.data.list === undefined || body.data.list.trim() === '' ? null : listNameOf(body.data.list);
    if (body.data.list?.trim() && list !== body.data.list) return bad(res, `"${body.data.list}" is not a list name: lowercase letters, digits, dashes and underscores`);
    const names = body.data.usernames === undefined ? { valid: [], invalid: [] } : readNames(body.data.usernames);
    if (names.invalid.length) return bad(res, `not usernames: ${names.invalid.join(', ')}`);
    if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames`);
    if (!list === !names.valid.length) return bad(res, 'give either a list or some accounts, not both and not neither');
    const made = await asks.create({ filterQuestion: filter, summaryQuestion: summary, list, usernames: names.valid, days });
    if ('tooMany' in made) {
      return bad(res, `${made.tooMany.toLocaleString('en-US')} distinct tweets are in scope; the limit is ${ASK.maxTweets.toLocaleString('en-US')}. Narrow the list or the window`);
    }
    if ('noScope' in made) return bad(res, made.noScope);
    res.status(201).json(TwitterAskCreated.parse(made));
  });

  router.delete('/asks/:id', needToken, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad ask id "${req.params.id}"`);
    const r = await asks.cancel(id);
    if (r === 'unknown') return void res.status(404).json({ error: `no ask ${id}` });
    if (r === 'finished') return void res.status(409).json({ error: `ask ${id} is already finished` });
    res.json({ id, status: 'cancelled' });
  });

  router.post('/accounts', needToken, async (req, res) => {
    const body = AddBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const names = readNames(body.data.usernames);
    if (names.valid.length === 0) return bad(res, names.invalid.length ? `none of these is a username: ${names.invalid.join(', ')}` : 'no usernames given');
    if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames at a time`);
    const list = body.data.list === undefined ? null : listNameOf(body.data.list);
    if (body.data.list !== undefined && body.data.list.trim() !== '' && !list) return bad(res, `"${body.data.list}" cannot be a list name: use letters, digits and dashes`);
    const result = await store.add(names.valid, list);
    res.json(TwitterAddResult.parse({ ...result, invalid: names.invalid }));
  });

  router.patch('/accounts/:username', needToken, async (req, res) => {
    const body = StatusBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const username = String(req.params.username);
    if (!(await store.setStatus(username, body.data.status))) return void res.status(404).json({ error: `no account @${username}` });
    res.json({ username, status: body.data.status });
  });

  router.delete('/accounts/:username', needToken, async (req, res) => {
    const username = String(req.params.username);
    const result = await store.remove(username);
    if (result === 'unknown') return void res.status(404).json({ error: `no account @${username}` });
    if (result !== 'removed') {
      return void res.status(409).json({ error: `@${username} has ${result.hasTweets} stored tweets, and they need the account: pause it instead` });
    }
    res.json({ username, removed: true });
  });

  router.put('/lists/:name', needToken, async (req, res) => {
    const name = String(req.params.name);
    if (listNameOf(name) !== name) return bad(res, `"${name}" is not a list name: lowercase letters, digits and dashes`);
    const body = ListBody.safeParse(req.body);
    if (!body.success) return bad(res, z.prettifyError(body.error));
    const names = readNames(body.data.usernames);
    if (names.invalid.length) return bad(res, `not usernames: ${names.invalid.join(', ')}. Nothing was changed`);
    if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames`);
    res.json(TwitterReplaceResult.parse(await store.replaceList(name, names.valid)));
  });

  router.delete('/lists/:name', needToken, async (req, res) => {
    const name = String(req.params.name);
    const accounts = await store.deleteList(name);
    if (accounts === 0) return void res.status(404).json({ error: `no list ${name}` });
    res.json({ name, accounts });
  });

  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.')) return bad(res, 'the body must be JSON, up to 256 KB');
    next(err);
  }) as express.ErrorRequestHandler);

  return router;
}

const readNames = (u: z.infer<typeof Usernames>) => parseUsernames(Array.isArray(u) ? u.join('\n') : u);

function bad(res: Response, error: string): void {
  res.status(400).json({ error });
}
