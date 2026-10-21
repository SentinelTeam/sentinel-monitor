// A text written sentence by sentence, each sentence with the sources that support it as small numbered markers that link straight
// to the article, tweet or Reddit post. The model matched sentences to sources; hovering a marker shows which source it is, so a
// reader can check it.
import type { WeeklyDigest } from '../../api/contract';
import * as f from '../lib/format';
import { KIND_CLASS } from './kinds';

export type Claim = { text: string; sources: string[] };
export type SourceItem = WeeklyDigest['points'][string]['items'][number];

export function Claims({ claims, items }: { claims: Claim[]; items: Map<string, SourceItem> }) {
  // Numbered first, so rendering only reads the numbers and never changes anything.
  let n = 0;
  const numbered = claims.map((c) => ({
    text: c.text,
    cites: c.sources.flatMap((key) => {
      const it = items.get(key);
      return it ? [{ key, it, n: ++n }] : [];
    }),
  }));
  return (
    <>
      {numbered.map((c, i) => (
        <span key={i}>
          {c.text}
          {c.cites.map(({ key, it, n }) => {
            const title = `${it.title} · ${f.sourceName(it.source)} (${f.ITEM_KIND_LABEL[it.kind]})`;
            return it.url ? (
              <a
                key={key}
                className={`wk-cite kind-${KIND_CLASS[it.kind]}`}
                href={it.url}
                target="_blank"
                rel="noopener noreferrer"
                title={title}
              >
                {n}
              </a>
            ) : (
              <span key={key} className={`wk-cite kind-${KIND_CLASS[it.kind]}`} title={title}>
                {n}
              </span>
            );
          })}{' '}
        </span>
      ))}
    </>
  );
}
