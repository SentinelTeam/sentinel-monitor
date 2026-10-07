// Fetch every feed once and report what it actually contains. Writes nothing.
// Run: pnpm collect:news:probe
import Parser from 'rss-parser';
import { mapLimited } from '../../_shared/util';
import { FEEDS } from './config';

const parser = new Parser({ timeout: 20_000 });
const hoursAgo = (d: Date) => (Date.now() - d.getTime()) / 3_600_000;
const pct = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)}%` : '-');

const rows = await mapLimited(FEEDS, 6, async (feed) => {
    try {
      const res = await fetch(feed.url, { headers: feed.headers, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return { feed: feed.name, error: `HTTP ${res.status}` };
      const parsed = await parser.parseString(await res.text());
      const items = parsed.items ?? [];
      const dates = items
        .map((i) => new Date(i.isoDate ?? i.pubDate ?? NaN))
        .filter((d) => !Number.isNaN(d.getTime()));
      const withGuid = items.filter((i) => i.guid ?? i.id).length;
      const guidIsLink = items.filter((i) => (i.guid ?? i.id) && (i.guid ?? i.id) === i.link).length;
      const ages = dates.map(hoursAgo).sort((a, b) => a - b);
      return {
        feed: feed.name,
        items: items.length,
        dated: pct(dates.length, items.length),
        guid: pct(withGuid, items.length),
        'guid=link': pct(guidIsLink, items.length),
        'newest h': ages.length ? Math.round(ages[0]!) : '-',
        'oldest h': ages.length ? Math.round(ages[ages.length - 1]!) : '-',
      };
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } };
      return { feed: feed.name, error: (err.cause?.code ?? err.cause?.message ?? err.message).slice(0, 40) };
    }
});

console.table(rows);
const ok = rows.filter((r) => !('error' in r)) as Array<{ items: number; dated: string }>;
const items = ok.reduce((n, r) => n + r.items, 0);
const undated = ok.reduce((n, r) => n + Math.round(r.items * (1 - (parseInt(r.dated) || 0) / 100)), 0);
console.log(`\n${ok.length}/${FEEDS.length} feeds OK · ${items} items · ${undated} without a usable date (${pct(undated, items)})`);
