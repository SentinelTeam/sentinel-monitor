// Research is the page where a question is asked. Its first and main tab is Research: a question that needs several searches of the kept items and
// the web, which the agent works through alone or with a person steering it between rounds, and answers with a sourced report (analyze/research/).
// The other two are smaller tools: Quick lookup (describe something that just happened and see what the kept items say, in seconds,
// analyze/steps/lookup.ts) and Tweet lists (put a question to every tweet of a list; a worker judges them and writes one answer, analyze/steps/ask.ts).
// Lookups and lists are done by the asks worker, research by its own; the pages make the request and read how it goes.
// It used to be called Ask, with Event lookup as its first tab: the old addresses (/ask...) are sent here by next.config.ts.
import Link from 'next/link';
import { connection } from 'next/server';
import { getLookups, getResearchRuns, getTwitterAsks, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { AskHome } from './AskHome';
import { LookupHome } from './LookupHome';
import { ResearchHome } from './ResearchHome';

// The tabs (Research, Quick lookup, Tweet lists) are hidden for now (2026-11-16): the page is the research form and its runs. The other two are
// still there at ?mode=lookup and ?mode=tweets, and the runs of each at their own addresses. Set this to true to show the tabs again.
const SHOW_TABS = false;

export async function ResearchPage({ mode }: { mode?: string }) {
  // Render per request: the asks come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('analyst');
  const tweets = mode === 'tweets';
  const lookup = mode === 'lookup';
  const research = !tweets && !lookup; // the main tab
  return (
    <>
      <Header place={{ section: 'research' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Research</h1>
        </div>
      </div>
      <div className="page st-main">
        {SHOW_TABS && (
          <nav className="st-tabs" aria-label="What to do">
            <Link href="/research" className={research ? 'on' : undefined} aria-current={research ? 'page' : undefined}>
              Research
            </Link>
            <Link
              href="/research?mode=lookup"
              className={lookup ? 'on' : undefined}
              aria-current={lookup ? 'page' : undefined}
            >
              Quick lookup
            </Link>
            <Link
              href="/research?mode=tweets"
              className={tweets ? 'on' : undefined}
              aria-current={tweets ? 'page' : undefined}
            >
              Tweet lists
            </Link>
          </nav>
        )}
        {tweets ? (
          await twitterTab()
        ) : lookup ? (
          <LookupHome lookups={await getLookups()} />
        ) : (
          <ResearchHome runs={await getResearchRuns()} />
        )}
      </div>
    </>
  );
}

async function twitterTab() {
  const [asks, lists] = await Promise.all([getTwitterAsks(), getTwitterLists()]);
  return <AskHome asks={asks} lists={lists} />;
}
