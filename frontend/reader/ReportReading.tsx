'use client';
// Reports two things a signed-in reader does on the Daily and Weekly pages, besides the controls of MarkdownActions: opening a source
// of a point or storyline (`open`) and unfolding it, its notes or its other sources (`expand`). The pages put what a point is in
// `data-report` (reportOf, in marked.ts); this listens on the whole page, so nothing else has to know. It renders nothing, and is only
// on the page for a person who is signed in (SignedIn). A report that fails is dropped: the link has opened all the same.
import { useEffect } from 'react';
import type { ReaderAction } from '../../api/schemas';
import { recordActions } from '../lib/browserApi';

export const OPENED = 'reader:opened'; // what Shortcuts sends from an item when the o key opens its first source

function reported(from: EventTarget | null): Omit<ReaderAction, 'action'> | null {
  const holder = from instanceof Element ? from.closest<HTMLElement>('[data-report]') : null;
  try {
    return holder ? (JSON.parse(holder.dataset.report!) as Omit<ReaderAction, 'action'>) : null;
  } catch {
    return null;
  }
}

export function ReportReading() {
  useEffect(() => {
    let last = ''; // one key can unfold several folds of a point at once: that is one expand
    const send = (action: 'open' | 'expand', from: EventTarget | null) => {
      const what = reported(from);
      if (!what) return;
      const key = `${action} ${what.target}`;
      if (action === 'expand' && key === last) return;
      last = key;
      setTimeout(() => (last = last === key ? '' : last), 500);
      recordActions([{ action, ...what }]).catch(() => {});
    };
    // A link to somewhere else (a source, its discussion), by the left or the middle button.
    const onClick = (e: MouseEvent) => {
      if (e.button > 1) return;
      if (e.target instanceof Element && e.target.closest('a[href^="http"]')) send('open', e.target);
    };
    const onOpened = (e: Event) => send('open', e.target);
    // `toggle` does not bubble: it is caught on its way down.
    const onToggle = (e: Event) => {
      if (e.target instanceof HTMLDetailsElement && e.target.open) send('expand', e.target);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('auxclick', onClick);
    document.addEventListener(OPENED, onOpened);
    document.addEventListener('toggle', onToggle, true);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('auxclick', onClick);
      document.removeEventListener(OPENED, onOpened);
      document.removeEventListener('toggle', onToggle, true);
    };
  }, []);
  return null;
}
