// Research is the page where a question is asked. Its first and main tab is Research: a question that needs several searches of the kept items and
// the web, which the agent works through alone or with a person steering it between rounds, and answers with a sourced report (analyze/research/).
// Two more tabs here are smaller tools: Quick lookup (describe something that just happened and see what the kept items say, in seconds,
// analyze/steps/lookup.ts) and Tweet lists (put a question to every tweet of a list; a worker judges them and writes one answer, analyze/steps/ask.ts).
// Lookups and lists are done by the asks worker, research by its own; the pages make the request and read how it goes.
// The last tab, Browse, is a page of its own (browse/BrowsePage.tsx); the tabs are in ask/ResearchTabs.tsx.
// It used to be called Ask, with Event lookup as its first tab: the old addresses (/ask...) are sent here by next.config.ts.
import { connection } from 'next/server';
import { getLookups, getResearchRuns, getTwitterAsks, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { Header } from '../reader/Header';
import { AskHome } from './AskHome';
import { LookupHome } from './LookupHome';
import { ResearchNew } from './ResearchNew';
import { ResearchTabs } from './ResearchTabs';

export async function ResearchPage({ mode }: { mode?: string }) {
  // Render per request: the asks come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('analyst');
  const tweets = mode === 'tweets';
  const lookup = mode === 'lookup';
  return (
    <>
      <Header place={{ section: 'research' }} />
      <div className="head">
        <div className="head-title">
          <h1>Research</h1>
        </div>
      </div>
      <div className="page st-main">
        <ResearchTabs current={tweets ? 'tweets' : lookup ? 'lookup' : 'research'} />
        {tweets ? (
          await twitterTab()
        ) : lookup ? (
          <LookupHome lookups={await getLookups()} />
        ) : (
          <ResearchNew runs={await getResearchRuns()} />
        )}
      </div>
    </>
  );
}

async function twitterTab() {
  const [asks, lists] = await Promise.all([getTwitterAsks(), getTwitterLists()]);
  return <AskHome asks={asks} lists={lists} />;
}
