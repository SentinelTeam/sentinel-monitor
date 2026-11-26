// Settings → Analysis, Usage: what each kind of item cost and yielded over the last days. The counts are exact; the cost is an estimate (the spend
// is recorded by stage, not by item: api/analysis-settings/usage.ts). Asked for on its own, inside a Suspense, because the first count takes about 12 s.
import { getAnalysisUsage } from '../lib/api';
import * as f from '../lib/format';

const KINDS: Record<string, string> = {
  news_article: 'News',
  tweet: 'Tweets',
  reddit_post: 'Reddit posts',
  reddit_comment: 'Reddit comments',
  chan_post: '4chan posts',
};

const INFO =
  'Items queued in the last 7 days. Judged: read by stage 1. Passed: went on to stage 2. Kept: passed stage 2, so they can be in a report; the percentage is of the items stage 2 read. Cost: an estimate of stage 1 and stage 2 together, split between the kinds (the spend is recorded by stage, not by item: stage 1 by items judged, stage 2 by text read). The daily report, places and the rest are not in it.';

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '–');
const money = (usd: number) =>
  usd < 0.1 ? `$${usd.toFixed(3)}` : usd < 10 ? `$${usd.toFixed(2)}` : `$${Math.round(usd)}`;

export function UsageFallback() {
  return (
    <section className="as-section">
      <h3>Usage</h3>
      <p className="muted as-note">Counting the last 7 days. The first count takes about 12 seconds.</p>
    </section>
  );
}

export async function AnalysisUsage() {
  const usage = await getAnalysisUsage();
  return (
    <section className="as-section">
      <h3>
        Usage, last {usage.days} days
        <span className="info">
          <button type="button" className="info-icon" aria-label="About usage">
            i
          </button>
          <span className="info-tip" role="tooltip">
            {INFO}
          </span>
        </span>
      </h3>
      {usage.kinds.length === 0 ? (
        <p className="muted as-note">Nothing counted yet.</p>
      ) : (
        <>
          <div className="as-use as-use-head" aria-hidden="true">
            <span>Kind</span>
            <span>Judged</span>
            <span>Passed</span>
            <span>Kept</span>
            <span>Cost</span>
            <span>Per kept</span>
          </div>
          {usage.kinds.map((k) => (
            <div key={k.kind} className="as-use">
              <span>{KINDS[k.kind] ?? k.kind}</span>
              <span className="mono">{f.num(k.judged1)}</span>
              <span className="mono">
                {f.num(k.passed1)} <span className="muted">{pct(k.passed1, k.judged1)}</span>
              </span>
              <span className="mono">
                {f.num(k.passed2)} <span className="muted">{pct(k.passed2, k.judged2)}</span>
              </span>
              <span className="mono">{money(k.estimateUsd)}</span>
              <span className="mono">{k.perKeptUsd === null ? '–' : money(k.perKeptUsd)}</span>
            </div>
          ))}
          {usage.at && <p className="muted as-note">Counted {usage.at.slice(11, 16)} UTC. The cost is an estimate.</p>}
        </>
      )}
    </section>
  );
}
