'use client';
// Keyboard shortcuts of the digest pages: j and k move between the points (or storylines), ] and [ between the sections, o opens the first source, m marks, c copies
// as markdown, d downloads, e opens or closes, ? lists the keys. The page marks what can be moved to with `data-nav`; navigation.ts
// keeps one of them as the current one and presses the buttons that are already there. This renders nothing but the help panel.
import { useEffect, useState } from 'react';
import { Navigator, type Page } from './navigation';
import { OPENED } from './ReportReading';
import { HELP } from './shortcuts';

// The real browser: the items that have a box (a storyline hidden under "Show all" has none), the screen, the new tab.
const browser: Page = {
  items: () =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-nav]')).filter((el) => el.getClientRects().length > 0),
  sections: () =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-nav-section]')).filter(
      (el) => el.getClientRects().length > 0,
    ),
  tops: (list) => list.map((el) => el.getBoundingClientRect().top),
  scrollTo: (el) => el.scrollIntoView({ block: 'start' }), // each item has a scroll-margin-top, so its title is not under the edge
  openTab: (url, item) => {
    window.open(url, '_blank', 'noopener,noreferrer');
    item.dispatchEvent(new CustomEvent(OPENED, { bubbles: true })); // ReportReading reports it, when it is on the page
  },
  markedDownload: () => document.querySelector<HTMLElement>('[data-action="download-marked"]'),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function Shortcuts() {
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const nav = new Navigator(browser, (show) => setHelp((h) => show ?? !h));
    const onKey = (e: KeyboardEvent) => void nav.handle(e);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      nav.clear();
    };
  }, []);

  if (!help) return null;
  return (
    <div className="kb-help" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setHelp(false)}>
      <div className="kb-help-title">
        Keyboard <span>esc to close</span>
      </div>
      <dl>
        {HELP.map((h) => (
          <div key={h.what} className="kb-row">
            <dt>
              {h.keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dt>
            <dd>{h.what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
