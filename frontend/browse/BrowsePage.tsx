// Browse: the items we store, one by one, of every source (news, Reddit posts and comments, tweets, 4chan), newest first. Not the analysis:
// an item shows whether or not it was ever judged, so this is the place to check that a source is being collected, or to look for something.
// It is the last tab of Research (ask/ResearchTabs.tsx), at its own address, /browse.
import { connection } from 'next/server';
import { ResearchTabs } from '../ask/ResearchTabs';
import { getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { Header } from '../reader/Header';
import { BrowseView } from './BrowseView';
import type { Filters } from './browse';

export async function BrowsePage({ filters }: { filters: Filters }) {
  await connection();
  await requireRole('analyst');
  const lists = await getTwitterLists();
  return (
    <>
      <Header place={{ section: 'research' }} />
      <div className="head">
        <div className="head-title">
          <h1>Research</h1>
        </div>
      </div>
      <div className="page st-main">
        <ResearchTabs current="browse">
          <span className="info">
            <button type="button" className="info-icon" aria-label="About Browse">
              i
            </button>
            <span className="info-tip" role="tooltip">
              Every item we have stored, newest first, whether or not the analysis ever judged it. Pick a kind, name a
              source (part of a feed, subreddit, account or board is enough), or search the words. Searching a big
              source over a long period can take too long: shorten the period or name a source.
            </span>
          </span>
        </ResearchTabs>
        <BrowseView lists={lists} initial={filters} />
      </div>
    </>
  );
}
