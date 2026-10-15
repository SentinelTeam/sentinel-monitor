// Settings: what Sentinel follows. One section per source; Twitter is the first. The others (Reddit, news feeds, 4chan) will be
// added as sections of this page, the same way.
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { MOCK_ACCOUNTS } from './mock';
import { TwitterSettings } from './TwitterSettings';

export function SettingsPage() {
  return (
    <>
      <Header place={{ section: 'settings' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title"><h1>Settings</h1></div>
      </div>
      <div className="page st-page">
        <nav className="st-side" aria-label="Sections">
          <span className="st-side-item active" aria-current="page">Twitter</span>
          <span className="st-side-item muted" title="Not here yet">Reddit</span>
          <span className="st-side-item muted" title="Not here yet">News feeds</span>
          <span className="st-side-item muted" title="Not here yet">4chan</span>
        </nav>
        <main className="st-main">
          <TwitterSettings initial={MOCK_ACCOUNTS} />
        </main>
      </div>
    </>
  );
}
