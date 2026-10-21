// One pass: take the rows still 'pending', fetch their pages, write the text, mark them ready.
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../store/db';
import { newsArticles } from '../../store/schema';
import { mapLimited } from '../_shared/util';
import { TEXT_CONFIG } from './config';
import { decide, type Row } from './decide';
import { getArticleText } from './article';

const FIELDS = {
  id: newsArticles.id,
  origin: newsArticles.origin,
  url: newsArticles.url,
  body: newsArticles.body,
  publishedAt: newsArticles.publishedAt,
};

// Returns how many rows it handled, so the caller knows whether to go straight on.
export async function runOnce(): Promise<number> {
  const rows: Row[] = await db
    .select(FIELDS)
    .from(newsArticles)
    .where(eq(newsArticles.textStatus, 'pending'))
    .orderBy(asc(newsArticles.collectedAt))
    .limit(TEXT_CONFIG.batchSize);
  if (rows.length === 0) return 0;

  const counts = { kept: 0, fetched: 0, failed: 0 };
  await mapLimited(rows, TEXT_CONFIG.concurrency, async (row) => {
    let extracted: string | null = null;
    let publishedTime: string | null = null;
    let why = '';
    const needsPage = (row.body?.length ?? 0) < TEXT_CONFIG.keepIfBodyAtLeast;
    if (needsPage && row.url) {
      const result = await getArticleText(row.url);
      if ('text' in result) {
        extracted = result.text;
        publishedTime = result.publishedTime ?? null;
      } else why = result.why;
    } else if (needsPage) why = 'no url';

    const outcome = decide(row, extracted, publishedTime);
    counts[outcome.status]++;
    if (outcome.status === 'failed') console.log(`  failed ${row.origin} #${row.id}: ${why || 'text too short'}`);
    await db
      .update(newsArticles)
      .set({
        textStatus: outcome.status,
        textReadyAt: new Date(),
        ...(outcome.body !== undefined && { body: outcome.body }),
        // The page proved the article older than the date GDELT gave it; collected_at still says when we saw it.
        ...(outcome.publishedAt && { publishedAt: outcome.publishedAt }),
      })
      // Only if still pending: a second copy of the service must not undo a result.
      .where(and(eq(newsArticles.id, row.id), eq(newsArticles.textStatus, 'pending')));
  });
  console.log(
    `${new Date().toISOString()} ${rows.length} rows · ${counts.fetched} fetched · ${counts.kept} kept · ${counts.failed} failed`,
  );
  return rows.length;
}
