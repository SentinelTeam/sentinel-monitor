// What to write into a row, given its current body and what (if anything) the page gave. Pure code.
import { TEXT_CONFIG } from './config';

export interface Row {
  id: number;
  origin: string;
  url: string | null;
  body: string | null;
}

export type Outcome = { status: 'kept' | 'failed'; body?: undefined } | { status: 'fetched'; body: string };

// A body that is already an article is kept. Otherwise the page's text replaces the snippet, except for GDELT, whose
// one-line casualty count is information the page doesn't have, so it stays as the first line.
export function decide(row: Row, extracted: string | null): Outcome {
  if ((row.body?.length ?? 0) >= TEXT_CONFIG.keepIfBodyAtLeast) return { status: 'kept' };
  if (!extracted || extracted.length < TEXT_CONFIG.minTextChars) return { status: 'failed' };
  const body = row.origin === 'gdelt' && row.body ? `${row.body}\n\n${extracted}` : extracted;
  return { status: 'fetched', body };
}
