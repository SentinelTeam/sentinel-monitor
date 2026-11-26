// What the routes of every feature share.
import type { Response } from 'express';
import { ItemKind } from './schemas';

export function badRequest(res: Response, error: string): void {
  res.status(400).json({ error });
}

// ?kind=tweet,reddit_post: one or more item kinds separated by commas. Missing or empty: undefined (the caller decides what that means).
// A kind we do not have: 'unknown'.
export function kindsOf(kind: string | undefined): ItemKind[] | undefined | 'unknown' {
  if (kind === undefined || kind === '') return undefined;
  const parsed = kind.split(',').map((k) => ItemKind.safeParse(k.trim()));
  return parsed.every((k) => k.success) ? parsed.map((k) => k.data) : 'unknown';
}

export const unknownKind = (kind: string | undefined) => `unknown kind "${kind}": use ${ItemKind.options.join(', ')}`;
