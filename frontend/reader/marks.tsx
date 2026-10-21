// Small marks used across the reading pages.

// One square per independent source, news feeds first: filled = news feed, outline = subreddit or X account.
// Deliberately no combined confidence score: nothing checks claims yet.
export function Squares({
  news,
  social,
  size,
  weak,
}: {
  news: number;
  social: number;
  size: 7 | 8 | 9 | 14;
  weak?: boolean;
}) {
  const MAX = 9;
  const kinds = [...Array<'news'>(news).fill('news'), ...Array<'social'>(social).fill('social')].slice(0, MAX);
  return (
    <span
      className={`squares squares-${size}`}
      aria-label={`${news} news ${news === 1 ? 'feed' : 'feeds'}, ${social} social ${social === 1 ? 'source' : 'sources'}`}
    >
      {kinds.map((k, i) => (
        <span key={i} className={`sq sq-${size}${k === 'news' ? ' sq-news' : ''}${weak ? ' sq-weak' : ''}`} />
      ))}
    </span>
  );
}

// Evidence per day as bars; an empty day is a thin line. Heights cap at 10 items.
export function Strip({ values, width, height }: { values: number[]; width: number; height: number }) {
  return (
    <span className="strip" style={{ width, height }} aria-label={`evidence per day: ${values.join(', ')}`}>
      {values.map((v, i) => (
        <span
          key={i}
          className={v ? undefined : 'zero'}
          style={{ height: v ? Math.max(2, Math.round((Math.min(v, 10) / 10) * height)) : 1 }}
        />
      ))}
    </span>
  );
}
