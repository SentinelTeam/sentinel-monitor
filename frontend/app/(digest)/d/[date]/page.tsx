import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { DigestDesk, DigestStory } from '../../../../digest/schema';
import { digestFor } from '../../../../lib/digests';

export const dynamic = 'force-dynamic';

const KIND_LABEL = { news_article: 'news', reddit_post: 'post', reddit_comment: 'comment', tweet: 'tweet' } as const;

const fmtDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
const deskId = (scope: string) => scope.replace(/[^a-z0-9]+/gi, '-').toLowerCase();

function Story({ story, bucket }: { story: DigestStory; bucket: 'new' | 'moved' | 'weak' }) {
  return (
    <article className={`story story-${bucket}`}>
      <header>
        <span className={`chip chip-${bucket}`}>{bucket}</span>
        <h3>{story.title}</h3>
      </header>
      <p className="meta">
        relevance {story.relevance}/10 · {story.sources} {story.sources === 1 ? 'source' : 'sources'} · first seen{' '}
        {fmtTime(story.firstSeen)} · last {fmtTime(story.lastSeen)}
      </p>
      {story.summary && <p className="summary">{story.summary}</p>}
      {story.items.length > 0 && (
        <ul className="items">
          {story.items.map((item, i) => (
            <li key={i}>
              <span className="src">
                {item.source} · {KIND_LABEL[item.kind]}
              </span>
              {item.url ? (
                <a href={item.url} target="_blank" rel="noreferrer">
                  {item.text}
                </a>
              ) : (
                <span>{item.text}</span>
              )}
              {item.note && <span className="note">{item.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function Desk({ desk }: { desk: DigestDesk }) {
  return (
    <section className="desk" id={deskId(desk.scope)}>
      <h2>
        {desk.label} <span className="scope">{desk.scope}</span>
      </h2>
      {desk.new.map((s) => (
        <Story key={s.storyId} story={s} bucket="new" />
      ))}
      {desk.moved.map((s) => (
        <Story key={s.storyId} story={s} bucket="moved" />
      ))}
      {desk.weak.length > 0 && (
        <details className="weak">
          <summary>
            {desk.weak.length} weak {desk.weak.length === 1 ? 'story' : 'stories'}: a single source so far
          </summary>
          {desk.weak.map((s) => (
            <Story key={s.storyId} story={s} bucket="weak" />
          ))}
        </details>
      )}
    </section>
  );
}

export default async function DigestPage({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  const digest = await digestFor(date);
  if (!digest) notFound();
  const { content, prev, next } = digest;
  const total = (k: 'new' | 'moved' | 'weak') => content.desks.reduce((n, d) => n + d[k].length, 0);

  return (
    <div className="page">
      <header className="top">
        <div>
          <p className="eyebrow">Sentinel digest</p>
          <h1>{fmtDay(content.date)}</h1>
          <p className="meta">
            {total('new')} new · {total('moved')} moved · {total('weak')} weak across {content.desks.length} desks · generated{' '}
            {fmtTime(content.generatedAt)} · covers the previous {content.windowHours} hours
          </p>
        </div>
        <nav className="days">
          {prev ? <Link href={`/d/${prev}`}>← {prev}</Link> : <span />}
          {next ? <Link href={`/d/${next}`}>{next} →</Link> : <span />}
        </nav>
      </header>

      <div className="layout">
        <nav className="desks" aria-label="Desks">
          {content.desks.map((d) => (
            <a key={d.scope} href={`#${deskId(d.scope)}`} className={d.new.length + d.moved.length ? '' : 'quiet'}>
              <span>{d.label}</span>
              <span className="counts">
                {d.new.length}·{d.moved.length}·{d.weak.length}
              </span>
            </a>
          ))}
          <p className="legend">new · moved · weak</p>
        </nav>
        <main>
          {content.desks.map((d) => (
            <Desk key={d.scope} desk={d} />
          ))}
        </main>
      </div>
    </div>
  );
}
