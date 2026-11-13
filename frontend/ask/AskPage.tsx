// Ask has three tabs. Event lookup (the first): describe something that just happened and see what the kept items say about it, in seconds
// (analyze/steps/lookup.ts). Research: a question that needs several searches of the kept items and the web, followed live and answered with a
// sourced report (analyze/research/). Twitter list: put a question to every tweet of a list; a worker judges them and writes one answer
// (analyze/steps/ask.ts). Lookups and lists are done by the asks worker, research by its own; the pages make the request and read how it goes.
import Link from 'next/link';
import { connection } from 'next/server';
import { getLookups, getResearchRuns, getTwitterAsks, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { AskHome } from './AskHome';
import { LookupHome } from './LookupHome';
import { ResearchHome } from './ResearchHome';

export async function AskPage({ mode }: { mode?: string }) {
  // Render per request: the asks come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('analyst');
  const list = mode === 'list';
  const research = mode === 'research';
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
          <Link
            href="/ask"
            className={list || research ? undefined : 'on'}
            aria-current={list || research ? undefined : 'page'}
          >
            Event lookup
          </Link>
          <Link
            href="/ask?mode=research"
            className={research ? 'on' : undefined}
            aria-current={research ? 'page' : undefined}
          >
            Research
          </Link>
          <Link href="/ask?mode=list" className={list ? 'on' : undefined} aria-current={list ? 'page' : undefined}>
            Twitter list
          </Link>
        </nav>
        {list ? (
          await twitterTab()
        ) : research ? (
          <ResearchHome runs={await getResearchRuns()} />
        ) : (
          <LookupHome lookups={await getLookups()} />
        )}
      </div>
    </>
  );
}

async function twitterTab() {
  const [asks, lists] = await Promise.all([getTwitterAsks(), getTwitterLists()]);
  return <AskHome asks={asks} lists={lists} />;
}
