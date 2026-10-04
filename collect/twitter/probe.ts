// Fetch the first timeline page of a few accounts and print what came back, without writing anything.
// One request per account. Run: pnpm collect:twitter:probe [-- WhiteHouse Reuters ...]
import { TwitterClient } from './client';
import { toTweetRow } from './timeline';

const names = process.argv.slice(2).filter((a) => a !== '--');
const accounts = names.length ? names : ['WhiteHouse', 'Reuters', 'NWSSWPC'];
const api = TwitterClient.fromEnv();
const now = new Date();

const results = [];
for (const username of accounts) {
  try {
    const page = await api.timeline(username);
    if (!page) {
      results.push({ username, result: 'not found (empty response)' });
      continue;
    }
    const entries = page.timeline ?? [];
    const times = entries.map((t) => new Date(t.created_at).getTime()).filter(Number.isFinite);
    const spanHours = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / 3_600_000 : null;
    results.push({
      username,
      result: page.user?.status ?? page.status,
      userId: page.user?.rest_id,
      tweets: entries.length,
      retweets: entries.filter((t) => t.retweeted_tweet).length,
      replies: entries.filter((t) => t.reply_to).length,
      perDay: spanHours ? Math.round((entries.length / spanHours) * 24) : null,
      nextCursor: Boolean(page.next_cursor),
    });
    const sample = entries[0] && toTweetRow(entries[0], { id: 0, username }, now);
    if (sample) console.log(`@${username} newest:`, { ...sample, body: sample.body?.slice(0, 120) });
  } catch (e) {
    results.push({ username, result: `error: ${(e as Error).message.slice(0, 80)}` });
  }
}
console.table(results);
console.log(api.status());
