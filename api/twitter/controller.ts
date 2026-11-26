// What each address of /twitter does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { badRequest as bad } from '../lib/http';
import { z } from 'zod';
import { listNameOf, parseUsernames } from '../../collect/twitter/rules';
import {
  TwitterAccountList,
  TwitterAddResult,
  TwitterAsk,
  TwitterAskCreated,
  TwitterAskList,
  TwitterListList,
  TwitterReplaceResult,
} from './schemas';
import { ASK } from '../../analyze/config';
import type { AskStore } from './asks-store';
import type { TwitterStore } from './accounts-store';

const Usernames = z.union([z.string(), z.array(z.string())]);
const AddBody = z.strictObject({ usernames: Usernames, list: z.string().optional() });
const StatusBody = z.strictObject({ status: z.enum(['active', 'paused']) });
const ListBody = z.strictObject({ usernames: Usernames });

const AskBody = z.strictObject({
  filter: z.string().trim().min(5, 'the filter question is too short').max(1000),
  summary: z.string().trim().min(5, 'the summary question is too short').max(1000),
  list: z.string().optional(),
  usernames: Usernames.optional(),
  days: z.number().int().min(1).max(ASK.maxDays).default(ASK.defaultDays),
});

const MAX_USERNAMES = 2_000; // one request: the whole seed is 2,800

const readNames = (u: z.infer<typeof Usernames>) => parseUsernames(Array.isArray(u) ? u.join('\n') : u);

export function twitterController(store: TwitterStore, asks: AskStore) {
  return {
    listAccounts: async (_req: Request, res: Response) => {
      res.json(TwitterAccountList.parse({ accounts: await store.accounts() }));
    },
    listLists: async (_req: Request, res: Response) => {
      res.json(TwitterListList.parse({ lists: await store.lists() }));
    },
    listAsks: async (_req: Request, res: Response) => {
      res.json(TwitterAskList.parse({ asks: await asks.list(50) }));
    },
    getAsk: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad ask id "${req.params.id}"`);
      const found = await asks.get(id);
      if (!found) return void res.status(404).json({ error: `no ask ${id}` });
      res.json(TwitterAsk.parse(found));
    },
    createAsk: async (req: Request, res: Response) => {
      const body = AskBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const { filter, summary, days } = body.data;
      const list = body.data.list === undefined || body.data.list.trim() === '' ? null : listNameOf(body.data.list);
      if (body.data.list?.trim() && list !== body.data.list)
        return bad(res, `"${body.data.list}" is not a list name: lowercase letters, digits, dashes and underscores`);
      const names = body.data.usernames === undefined ? { valid: [], invalid: [] } : readNames(body.data.usernames);
      if (names.invalid.length) return bad(res, `not usernames: ${names.invalid.join(', ')}`);
      if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames`);
      if (!list === !names.valid.length)
        return bad(res, 'give either a list or some accounts, not both and not neither');
      const made = await asks.create({
        filterQuestion: filter,
        summaryQuestion: summary,
        list,
        usernames: names.valid,
        days,
      });
      if ('tooMany' in made) {
        return bad(
          res,
          `${made.tooMany.toLocaleString('en-US')} distinct tweets are in scope; the limit is ${ASK.maxTweets.toLocaleString('en-US')}. Narrow the list or the window`,
        );
      }
      if ('noScope' in made) return bad(res, made.noScope);
      res.status(201).json(TwitterAskCreated.parse(made));
    },
    cancelAsk: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad ask id "${req.params.id}"`);
      const r = await asks.cancel(id);
      if (r === 'unknown') return void res.status(404).json({ error: `no ask ${id}` });
      if (r === 'finished') return void res.status(409).json({ error: `ask ${id} is already finished` });
      res.json({ id, status: 'cancelled' });
    },
    addAccounts: async (req: Request, res: Response) => {
      const body = AddBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const names = readNames(body.data.usernames);
      if (names.valid.length === 0)
        return bad(
          res,
          names.invalid.length ? `none of these is a username: ${names.invalid.join(', ')}` : 'no usernames given',
        );
      if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames at a time`);
      const list = body.data.list === undefined ? null : listNameOf(body.data.list);
      if (body.data.list !== undefined && body.data.list.trim() !== '' && !list)
        return bad(res, `"${body.data.list}" cannot be a list name: use letters, digits and dashes`);
      const result = await store.add(names.valid, list);
      res.json(TwitterAddResult.parse({ ...result, invalid: names.invalid }));
    },
    setAccountStatus: async (req: Request<{ username: string }>, res: Response) => {
      const body = StatusBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const username = String(req.params.username);
      if (!(await store.setStatus(username, body.data.status)))
        return void res.status(404).json({ error: `no account @${username}` });
      res.json({ username, status: body.data.status });
    },
    removeAccount: async (req: Request<{ username: string }>, res: Response) => {
      const username = String(req.params.username);
      const result = await store.remove(username);
      if (result === 'unknown') return void res.status(404).json({ error: `no account @${username}` });
      if (result !== 'removed') {
        return void res.status(409).json({
          error: `@${username} has ${result.hasTweets} stored tweets, and they need the account: pause it instead`,
        });
      }
      res.json({ username, removed: true });
    },
    replaceList: async (req: Request<{ name: string }>, res: Response) => {
      const name = String(req.params.name);
      if (listNameOf(name) !== name)
        return bad(res, `"${name}" is not a list name: lowercase letters, digits and dashes`);
      const body = ListBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const names = readNames(body.data.usernames);
      if (names.invalid.length) return bad(res, `not usernames: ${names.invalid.join(', ')}. Nothing was changed`);
      if (names.valid.length > MAX_USERNAMES) return bad(res, `at most ${MAX_USERNAMES} usernames`);
      res.json(TwitterReplaceResult.parse(await store.replaceList(name, names.valid)));
    },
    removeList: async (req: Request<{ name: string }>, res: Response) => {
      const name = String(req.params.name);
      const accounts = await store.deleteList(name);
      if (accounts === 0) return void res.status(404).json({ error: `no list ${name}` });
      res.json({ name, accounts });
    },
  };
}
