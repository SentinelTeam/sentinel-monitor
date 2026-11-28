// What to write into a row, given its current body and what (if anything) the page gave. Pure code.
import { TEXT_CONFIG } from './config';

export interface Row {
  id: number;
  origin: string;
  url: string | null;
  body: string | null;
  publishedAt: Date;
}

// publishedAt is set only when the page proved the article older than the stored date (see olderPageDate).
export type Outcome = ({ status: 'kept' | 'failed'; body?: undefined } | { status: 'fetched'; body: string }) & {
  publishedAt?: Date;
};

// The page's own date, when it should replace the stored one: a GDELT row, a parseable date, not in the future, not
// absurdly early, and at least minGapDays older than the stored date. Otherwise null.
export function olderPageDate(row: Row, publishedTime: string | null | undefined, now = new Date()): Date | null {
  const cfg = TEXT_CONFIG.pageDate;
  if (!publishedTime || !cfg.origins.includes(row.origin)) return null;
  const page = new Date(publishedTime);
  if (Number.isNaN(page.getTime()) || page > now || page < new Date(cfg.earliest)) return null;
  return row.publishedAt.getTime() - page.getTime() >= cfg.minGapDays * 86_400_000 ? page : null;
}

// What is stored as the reason of a failure (news_articles.text_error): what the fetch said, or that the text it got was too short
// to be an article. One line, cut to a length that is still readable in a count by cause.
export const TEXT_ERROR_MAX = 300;
export function failureReason(why: string): string {
  const line = (why || 'text too short').replace(/\s+/g, ' ').trim();
  return line.length > TEXT_ERROR_MAX ? `${line.slice(0, TEXT_ERROR_MAX - 1)}…` : line;
}

// A body that is already an article is kept. Otherwise the page's text replaces the snippet, except for GDELT, whose
// one-line casualty count is information the page doesn't have, so it stays as the first line.
export function decide(row: Row, extracted: string | null, publishedTime?: string | null): Outcome {
  // A kept row was never fetched, so there is no page date to look at.
  if ((row.body?.length ?? 0) >= TEXT_CONFIG.keepIfBodyAtLeast) return { status: 'kept' };
  // The date is worth taking even when the text is too short to use.
  const publishedAt = olderPageDate(row, publishedTime);
  const date = publishedAt ? { publishedAt } : {};
  if (!extracted || extracted.length < TEXT_CONFIG.minTextChars) return { status: 'failed', ...date };
  const body = row.origin === 'gdelt' && row.body ? `${row.body}\n\n${extracted}` : extracted;
  return { status: 'fetched', body, ...date };
}
