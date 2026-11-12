// Ask has two tabs. Event lookup (the first): describe something that just happened and see what the kept items say about it, in seconds
// (analyze/steps/lookup.ts). Twitter list: put a question to every tweet of a list; a worker judges them and writes one answer
// (analyze/steps/ask.ts). Both are done by the asks worker; the pages make the request and read how it goes.
import Link from 'next/link';
import { connection } from 'next/server';
import { getLookups, getTwitterAsks, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { AskHome } from './AskHome';
import { LookupHome } from './LookupHome';

export async function AskPage({ mode }: { mode?: string }) {
  // Render per request: the asks come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('analyst');
  const list = mode === 'list';
  return (
    <>
      <Header place={{ section: 'ask' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Ask</h1>
        </div>
      </div>
      <div className="page st-main">
        <nav className="st-tabs" aria-label="Kind of ask">
          <Link href="/ask" className={list ? undefined : 'on'} aria-current={list ? undefined : 'page'}>
            Event lookup
          </Link>
          <Link href="/ask?mode=list" className={list ? 'on' : undefined} aria-current={list ? 'page' : undefined}>
            Twitter list
          </Link>
        </nav>
        {list ? await twitterTab() : <LookupHome lookups={await getLookups()} />}
      </div>
    </>
  );
}

async function twitterTab() {
  const [asks, lists] = await Promise.all([getTwitterAsks(), getTwitterLists()]);
  return <AskHome asks={asks} lists={lists} />;
}
