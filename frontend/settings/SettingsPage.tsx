// Settings: what Sentinel follows. One section per source; Twitter is the first. The others (Reddit, news feeds, 4chan) will be
// added as sections of this page, the same way.
import { connection } from 'next/server';
import { getTwitterAccounts, getTwitterLists } from '../lib/api';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { requireUser } from '../lib/session';
import { TwitterSettings } from './TwitterSettings';

// Reddit, News feeds and 4chan have no settings yet: they were greyed-out names with nothing behind them, so they are hidden.
// Set to true to show them again when one of them gets a section.
const SHOW_OTHER_SOURCES = false;

export async function SettingsPage() {
  // Render per request: the accounts come from the reading API, which does not exist while the image is built.
  await connection();
  const me = await requireUser();
  const [accounts, lists] = await Promise.all([getTwitterAccounts(), getTwitterLists()]);

  return (
    <>
      <Header place={{ section: 'settings' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title"><h1>Settings</h1></div>
      </div>
      <div className="page st-page">
        <nav className="st-side" aria-label="Sections">
          <span className="st-side-item active" aria-current="page">Twitter</span>
          {SHOW_OTHER_SOURCES && (
            <>
              <span className="st-side-item muted" title="Not here yet">Reddit</span>
              <span className="st-side-item muted" title="Not here yet">News feeds</span>
              <span className="st-side-item muted" title="Not here yet">4chan</span>
            </>
          )}
        </nav>
        <main className="st-main">
          <TwitterSettings initialAccounts={accounts} initialLists={lists} canChange={me.admin} />
        </main>
      </div>
    </>
  );
}
