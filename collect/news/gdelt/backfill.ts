// Backfill: the GKG files of the past days, through the same filter and the same store as the live collector.
// GDELT publishes one GKG file every 15 minutes (96 a day) and keeps them for years; the live collector only reads the
// newest. Safe to run twice: rows have the same unique key as the live ones, so a second run inserts nothing new.
// Run: pnpm collect:gdelt:backfill [-- --days 7] [-- --concurrency 4] [-- --from 2026-10-03 --to 2026-10-10]
import { mapLimited } from '../../_shared/util';
import { save } from '../_shared/save';
import type { NewsArticleInsert } from '../../../store/schema';
import { downloadGkg, GkgNotFound } from './fetch';
import { isGoodHost, parseGkg, toArticle } from './transform';

const FILE_MS = 15 * 60_000;
const pad = (n: number) => String(n).padStart(2, '0');

// A file's name: the UTC time it covers, YYYYMMDDHHMMSS.
export const stampOf = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;

// The files in [from, to): one every 15 minutes, on the quarter hour, oldest first.
export function fileStamps(from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let t = Math.ceil(from.getTime() / FILE_MS) * FILE_MS; t < to.getTime(); t += FILE_MS)
    out.push(stampOf(new Date(t)));
  return out;
}

export const fileUrl = (stamp: string) => `http://data.gdeltproject.org/gdeltv2/${stamp}.gkg.csv.zip`;

export interface BackfillOptions {
  from: Date;
  to: Date;
  concurrency: number;
  retries?: number; // extra tries for a file that failed for a reason other than "not found"
  retryWaitMs?: number;
  log?: (message: string) => void;
}

export interface BackfillResult {
  files: number; // asked for
  downloaded: number;
  missing: string[]; // not on GDELT's servers (a gap in their files): not an error
  failed: string[]; // could not be read after the retries: run again
  articles: number; // over the casualty cut, before removing duplicates
  inserted: number; // new rows
}

const FLUSH_AT = 500;

export async function runBackfill(opts: BackfillOptions): Promise<BackfillResult> {
  const log = opts.log ?? (() => {});
  const retries = opts.retries ?? 2;
  const retryWaitMs = opts.retryWaitMs ?? 2_000;
  const stamps = fileStamps(opts.from, opts.to);
  const importedAt = new Date(); // collected_at: when WE collected it; published_at comes from GDELT
  const result: BackfillResult = {
    files: stamps.length,
    downloaded: 0,
    missing: [],
    failed: [],
    articles: 0,
    inserted: 0,
  };
  const pending: NewsArticleInsert[] = [];
  const started = Date.now();
  let done = 0;

  const flush = async () => {
    const rows = pending.splice(0); // taken before the await, so two files finishing together do not save the same rows
    if (rows.length) result.inserted += await save(rows);
  };

  await mapLimited(stamps, opts.concurrency, async (stamp) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const text = await downloadGkg(fileUrl(stamp));
        const articles = parseGkg(text)
          .filter((n) => isGoodHost(n.link))
          .map((n) => toArticle(n, importedAt));
        result.downloaded++;
        result.articles += articles.length;
        pending.push(...articles);
        break;
      } catch (e) {
        if (e instanceof GkgNotFound) {
          result.missing.push(stamp);
          break;
        }
        if (attempt >= retries) {
          result.failed.push(stamp);
          log(`${stamp}: gave up: ${(e as Error).message}`);
          break;
        }
        await new Promise((r) => setTimeout(r, retryWaitMs * (attempt + 1)));
      }
    }
    // Outside the try above: a database error must stop the run, not be taken for a bad download.
    if (pending.length >= FLUSH_AT) await flush();
    done++;
    if (done % 25 === 0 || done === stamps.length) {
      const secs = (Date.now() - started) / 1000;
      const eta =
        done < stamps.length ? ` · about ${Math.ceil(((secs / done) * (stamps.length - done)) / 60)} min left` : '';
      log(`${done}/${stamps.length} files · ${result.articles} articles · ${result.inserted} new saved${eta}`);
    }
  });
  await flush();
  return result;
}
