// Turn an arXiv Atom entry into a news_articles row. Pure: no network and no database.
import { plainText } from '../../_shared/util';
import type { NewsArticleInsert } from '../../../store/schema';
import type { ArxivItem } from './fetch';

const MAX_AUTHORS = 3;

// "http://arxiv.org/abs/2610.13948v2" -> "2610.13948". The version is dropped so a new version of a paper is not a new row.
// Old ids keep their archive: "http://arxiv.org/abs/hep-th/9901001v1" -> "hep-th/9901001".
export function paperId(id: string | undefined): string | null {
  const m = id?.match(/arxiv\.org\/abs\/(.+?)(?:v\d+)?$/);
  return m?.[1] ?? null;
}

// Null when the entry has no id or no title.
export function toArticle(item: ArxivItem, fetchedAt: Date): NewsArticleInsert | null {
  const id = paperId(item.id);
  const title = plainText(item.title ?? '');
  if (!id || !title) return null;

  const names = (item.authors ?? []).map((a) => a.name?.[0]?.trim()).filter((n): n is string => !!n);
  const author = names.length
    ? names.slice(0, MAX_AUTHORS).join(', ') + (names.length > MAX_AUTHORS ? ' et al.' : '')
    : null;

  // The primary category first, then the others, without repeats.
  const categories = [item.primary?.$?.term, ...(item.cats ?? []).map((c) => c.$?.term)].filter(
    (c): c is string => !!c,
  );

  // The first version's date; the date of a later version would move an old paper to today.
  const published = new Date(item.published ?? item.isoDate ?? NaN);
  const abstract = plainText(item.summary ?? item.contentSnippet ?? '');
  return {
    origin: 'arxiv',
    externalId: id,
    url: `https://arxiv.org/abs/${id}`,
    title,
    body: abstract || null,
    author,
    lang: 'en',
    feedTags: ['arxiv', ...new Set(categories)],
    publishedAt: Number.isNaN(published.getTime()) || published > fetchedAt ? fetchedAt : published,
    collectedAt: fetchedAt,
    // The abstract is all the text there is (the page has the same abstract, the paper is a PDF): the article text
    // service has nothing to add, so it is told not to look. Without this it would fetch ~500 arxiv.org pages a day.
    textStatus: 'kept',
    textReadyAt: fetchedAt,
  };
}
