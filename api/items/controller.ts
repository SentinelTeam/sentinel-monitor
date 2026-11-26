// What each address of /items does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { listNameOf } from '../../collect/twitter/rules';
import { ItemKind } from '../lib/schemas';
import { badRequest, kindsOf, unknownKind } from '../lib/http';
import { BrowseItemList } from './schemas';
import type { ItemStore } from './store';

const BROWSE_MAX_DAYS = 30; // how far back a browse may start: the tables are large, and older items are not what one browses
const ItemsQuery = z.object({
  kind: z.string().optional(), // one or more of the item kinds, separated by commas; missing: all of them
  source: z.string().trim().max(100).optional(),
  q: z.string().trim().min(2).max(200).optional(),
  list: z.string().optional(), // tweets only
  since: z.coerce.date().optional(), // default: the last 24 hours
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function itemsController(store: ItemStore) {
  return {
    list: async (req: Request, res: Response) => {
      const query = ItemsQuery.safeParse(req.query);
      if (!query.success) return badRequest(res, z.prettifyError(query.error));
      const { kind, source, q, list, before, limit } = query.data;
      const asked = kindsOf(kind);
      if (asked === 'unknown') return badRequest(res, unknownKind(kind));
      let wanted: ItemKind[] = asked ?? [...ItemKind.options];
      if (list !== undefined) {
        if (listNameOf(list) !== list)
          return badRequest(res, `"${list}" is not a list name: lowercase letters, digits, dashes and underscores`);
        if (asked && !asked.every((k) => k === 'tweet'))
          return badRequest(res, 'a list holds Twitter accounts: use kind=tweet with it');
        wanted = ['tweet'];
      }
      const since = query.data.since ?? new Date(Date.now() - 86_400_000);
      if (since.getTime() < Date.now() - BROWSE_MAX_DAYS * 86_400_000)
        return badRequest(res, `since is more than ${BROWSE_MAX_DAYS} days back`);
      try {
        const found = await store.items({
          kinds: [...new Set(wanted)],
          source: source || undefined,
          list,
          q,
          since,
          before,
          limit,
        });
        res.json(BrowseItemList.parse({ items: found }));
      } catch (err) {
        // Postgres cancelled the query: it ran past the time the store allows.
        if ((err as { code?: string }).code === '57014')
          return badRequest(res, 'that search takes too long: shorten the period, or name a source or a kind');
        throw err;
      }
    },
  };
}
