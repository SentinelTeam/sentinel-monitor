import { parseHTML } from 'linkedom';
import { beforeEach, describe, expect, it } from 'vitest';
import { CURRENT, type KeyEvent, Navigator, type Page } from './navigation';

// A daily page as DigestPage renders it: three points, each with the mark, copy and download controls and its sources.
const point = (n: number) => `
  <article class="dg-point" data-nav id="p${n}">
    <h3>Point ${n}</h3>
    <span class="dg-actions">
      <label class="dg-mark"><input type="checkbox" data-action="mark"> mark</label>
      <button data-action="copy">copy as markdown</button><button data-action="download">download .md</button>
    </span>
    <div class="dg-source"><div class="dg-source-line"><a class="dg-link" href="https://disc.test/${n}" target="_blank">discussion ↗</a></div>
      <div class="dg-source-title"><a href="https://news.test/${n}" target="_blank">Source of point ${n}</a></div></div>
    <details class="dg-why"><summary>Why it’s here</summary></details>
    <details class="dg-more"><summary>2 more sources</summary></details>
  </article>`;
// A weekly row: closed, with its sources fold closed and empty (the page builds the list when the fold opens).
const row = (n: number) => `
  <details class="wk-row" data-nav id="r${n}"><summary>Storyline ${n}</summary>
    <div class="wk-body"><span class="dg-actions"><input type="checkbox" data-action="mark"><button data-action="copy">c</button></span>
      <details class="dg-more"><summary>3 sources</summary></details></div></details>`;

function setup(
  markup: string,
  opts: { hidden?: string[]; tops?: Record<string, number>; neverBuildsList?: boolean; markedBar?: boolean } = {},
) {
  const bar = opts.markedBar
    ? '<div class="marked-bar"><button data-action="download-marked">download all (.md)</button></div>'
    : '';
  const { document } = parseHTML(`<html><body>${markup}${bar}</body></html>`);
  const log = { scrolled: [] as string[], tabs: [] as string[], help: [] as (boolean | undefined)[], slept: 0 };
  const page: Page = {
    items: () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-nav]')).filter((el) => !opts.hidden?.includes(el.id)),
    sections: () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-nav-section]')).filter(
        (el) => !opts.hidden?.includes(el.id),
      ),
    tops: (list) => list.map((el) => opts.tops?.[el.id] ?? 100),
    scrollTo: (el) => void log.scrolled.push(el.id),
    openTab: (url) => void log.tabs.push(url),
    markedDownload: () => document.querySelector<HTMLElement>('[data-action="download-marked"]'),
    // What the page does while the key's work waits: a weekly storyline's sources are built when its fold is open.
    sleep: async () => {
      log.slept++;
      if (opts.neverBuildsList) return;
      for (const fold of Array.from(document.querySelectorAll<HTMLDetailsElement>('details.dg-more'))) {
        if (fold.open && !fold.querySelector('.dg-source-title')) {
          fold.insertAdjacentHTML(
            'beforeend',
            `<div class="dg-source"><div class="dg-source-title"><a href="https://news.test/from-${fold.closest('[data-nav]')!.id}" target="_blank">x</a></div></div>`,
          );
        }
      }
    },
  };
  const nav = new Navigator(page, (show) => void log.help.push(show));
  const clicks: string[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-action]'))) {
    el.addEventListener('click', () =>
      clicks.push(`${el.closest('[data-nav]')?.id ?? 'bar'}:${el.getAttribute('data-action')}`),
    );
  }
  const prevented: string[] = [];
  const press = (key: string, extra: Partial<KeyEvent> = {}) =>
    nav.handle({ key, preventDefault: () => void prevented.push(key), ...extra });
  const currentId = () => document.querySelector(`.${CURRENT}`)?.id ?? null;
  return { document, nav, log, press, clicks, prevented, currentId };
}

describe('moving with j and k', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup([1, 2, 3].map(point).join(''));
  });

  it('j goes to the first point, then the next; k goes back; neither goes past the ends', async () => {
    const seen: (string | null)[] = [];
    for (const key of ['j', 'j', 'j', 'j', 'k', 'k', 'k', 'k']) {
      await t.press(key);
      seen.push(t.currentId());
    }
    expect(seen).toEqual(['p1', 'p2', 'p3', 'p3', 'p2', 'p1', 'p1', 'p1']);
  });

  it('marks exactly one item as current, and scrolls to each one it moves to', async () => {
    await t.press('j');
    await t.press('j');
    expect(t.document.querySelectorAll(`.${CURRENT}`)).toHaveLength(1);
    expect(t.log.scrolled).toEqual(['p1', 'p2']);
  });

  it('stops the browser from scrolling by itself for the keys it takes, and leaves every other key alone', async () => {
    await t.press('j');
    await t.press('ArrowDown');
    await t.press('a');
    expect(t.prevented).toEqual(['j']);
  });

  it('keeps moving while the key is held down', async () => {
    await t.press('j', { repeat: true });
    await t.press('j', { repeat: true });
    expect(t.currentId()).toBe('p2');
  });
});

describe('starting on a page that is scrolled', () => {
  it('j starts at the first point below the top edge, k at the last one above it', async () => {
    const tops = { p1: -900, p2: -300, p3: 120 };
    const down = setup([1, 2, 3].map(point).join(''), { tops });
    await down.press('j');
    expect(down.currentId()).toBe('p3');
    const up = setup([1, 2, 3].map(point).join(''), { tops });
    await up.press('k');
    expect(up.currentId()).toBe('p2');
  });
});

describe('items that are not shown or are gone', () => {
  it('skips an item that is hidden (a weekly storyline under "Show all", closed)', async () => {
    const t = setup([1, 2, 3].map(row).join(''), { hidden: ['r2'] });
    const seen: (string | null)[] = [];
    for (const key of ['j', 'j', 'j']) {
      await t.press(key);
      seen.push(t.currentId());
    }
    expect(seen).toEqual(['r1', 'r3', 'r3']);
  });

  it('starts again when the current item has been folded away or removed from the page', async () => {
    const t = setup([1, 2, 3].map(point).join(''), { hidden: [] });
    await t.press('j');
    await t.press('j'); // p2
    t.document.getElementById('p2')!.remove(); // another page was loaded
    await t.press('j');
    expect(t.currentId()).toBe('p1');
  });

  it('does nothing on a page with no items', async () => {
    const t = setup('<p>No digest yet.</p>');
    await t.press('j');
    await t.press('m');
    expect(t.currentId()).toBeNull();
    expect(t.prevented).toEqual([]);
  });
});

describe('acting on the current item', () => {
  it('m, c and d press the mark, copy and download controls of the current item and no other', async () => {
    const t = setup([1, 2, 3].map(point).join(''));
    await t.press('j');
    await t.press('j');
    await t.press('m');
    await t.press('c');
    await t.press('d');
    expect(t.clicks).toEqual(['p2:mark', 'p2:copy', 'p2:download']);
  });

  it('does nothing for these keys when no item is selected, and does not take the key', async () => {
    const t = setup([1, 2].map(point).join(''));
    for (const key of ['m', 'c', 'd', 'o', 'e']) await t.press(key);
    expect(t.clicks).toEqual([]);
    expect(t.log.tabs).toEqual([]);
    expect(t.prevented).toEqual([]);
  });

  it('acts once for a key that is held down', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('j');
    await t.press('m', { repeat: true });
    await t.press('c', { repeat: true });
    expect(t.clicks).toEqual([]);
    await t.press('m');
    expect(t.clicks).toEqual(['p1:mark']);
  });

  it('o opens the title of the first source, not the discussion link, in a new tab', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('j');
    await t.press('j');
    await t.press('o');
    expect(t.log.tabs).toEqual(['https://news.test/2']);
    expect(t.log.slept).toBe(0);
  });

  it('e opens and closes a weekly storyline, and every fold of a daily point', async () => {
    const weekly = setup([1, 2].map(row).join(''));
    await weekly.press('j');
    await weekly.press('e');
    expect((weekly.document.getElementById('r1') as HTMLDetailsElement).open).toBe(true);
    await weekly.press('e');
    expect((weekly.document.getElementById('r1') as HTMLDetailsElement).open).toBe(false);
    const daily = setup([1, 2].map(point).join(''));
    const folds = (id: string) =>
      Array.from(daily.document.querySelectorAll<HTMLDetailsElement>(`#${id} details`)).map((d) => !!d.open); // linkedom has no default of false, a browser does
    await daily.press('j');
    await daily.press('e');
    expect(folds('p1')).toEqual([true, true]);
    expect(folds('p2')).toEqual([false, false]); // only the current point
    await daily.press('e');
    expect(folds('p1')).toEqual([false, false]);
  });
});

describe('d and Shift+D', () => {
  it('d downloads only the current item; Shift+D downloads all the marked ones, whichever item is current, or none', async () => {
    const t = setup([1, 2].map(point).join(''), { markedBar: true });
    await t.press('D', { shiftKey: true }); // nothing selected: the marked bar does not need a selection
    await t.press('j');
    await t.press('d');
    await t.press('D', { shiftKey: true });
    expect(t.clicks).toEqual(['bar:download-marked', 'p1:download', 'bar:download-marked']);
  });

  it('Shift+D does nothing, and is not taken, when nothing is marked (no bar)', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('D', { shiftKey: true });
    expect(t.clicks).toEqual([]);
    expect(t.prevented).toEqual([]);
  });

  it('Shift+D acts once when it is held down', async () => {
    const t = setup(point(1), { markedBar: true });
    await t.press('D', { shiftKey: true, repeat: true });
    expect(t.clicks).toEqual([]);
  });
});

describe('o on a weekly storyline whose sources are not in the page yet', () => {
  it('opens the storyline and its sources fold, waits for the list, then opens the first source', async () => {
    const t = setup([1, 2].map(row).join(''));
    await t.press('j');
    await t.press('o');
    expect((t.document.getElementById('r1') as HTMLDetailsElement).open).toBe(true);
    expect((t.document.querySelector('#r1 details.dg-more') as HTMLDetailsElement).open).toBe(true);
    expect(t.log.slept).toBeGreaterThan(0);
    expect(t.log.tabs).toEqual(['https://news.test/from-r1']);
  });

  it('gives up after a short wait when the list never comes (12 waits of 40 ms), and opens no tab', async () => {
    const t = setup(row(1), { neverBuildsList: true });
    await t.press('j');
    await t.press('o');
    expect(t.log.tabs).toEqual([]);
    expect(t.log.slept).toBe(12);
  });
});

describe('help and escape', () => {
  it('? shows or hides the help panel, and Escape closes it and clears the current item', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('?');
    await t.press('j');
    await t.press('Escape');
    expect(t.log.help).toEqual([undefined, false]); // `?` toggles; Escape closes
    expect(t.currentId()).toBeNull();
  });

  it('works without any item on the page', async () => {
    const t = setup('<p>Nothing</p>');
    await t.press('?');
    expect(t.log.help).toEqual([undefined]);
  });
});

describe('keys that are not for the shortcuts', () => {
  it('ignores a key pressed with Ctrl, Cmd or Alt, or in a text field', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('j', { ctrlKey: true });
    await t.press('j', { metaKey: true });
    await t.press('j', { target: { tagName: 'INPUT', type: 'text' } });
    expect(t.currentId()).toBeNull();
    expect(t.prevented).toEqual([]);
  });
});

describe('clear', () => {
  it('takes the mark off the current item when the page goes away', async () => {
    const t = setup([1, 2].map(point).join(''));
    await t.press('j');
    t.nav.clear();
    expect(t.currentId()).toBeNull();
  });
});

// A weekly page: a top block and two desks, the second one long.
const sections = `
  <section id="top" data-nav-section><div class="wk-card" data-nav id="c1"></div><div class="wk-card" data-nav id="c2"></div></section>
  <section id="d1" data-nav-section>${[1, 2, 3].map(row).join('')}</section>
  <section id="d2" data-nav-section>${[4, 5].map(row).join('')}</section>`;

describe('jumping between sections with ] and [', () => {
  it('] goes to the first item of the next section and scrolls to the section, [ goes back; neither goes past the ends', async () => {
    const t = setup(sections);
    const seen: (string | null)[] = [];
    for (const key of [']', ']', ']', ']', '[', '[', '[', '[']) {
      await t.press(key);
      seen.push(t.currentId());
    }
    expect(seen).toEqual(['c1', 'r1', 'r4', 'r4', 'r1', 'c1', 'c1', 'c1']);
    expect(t.log.scrolled.slice(0, 3)).toEqual(['top', 'd1', 'd2']);
  });

  it('leaves a section from deep inside it, and j goes on from where the jump landed', async () => {
    const t = setup(sections);
    for (const key of ['j', 'j', 'j', 'j']) await t.press(key); // c1 c2 r1 r2
    await t.press(']');
    expect(t.currentId()).toBe('r4');
    await t.press('j');
    expect(t.currentId()).toBe('r5');
  });

  it('starts from the top of the screen when nothing is current', async () => {
    const t = setup(sections, { tops: { top: -2000, d1: -600, d2: 400 } });
    await t.press(']');
    expect(t.currentId()).toBe('r4');
    const up = setup(sections, { tops: { top: -2000, d1: -600, d2: 400 } });
    await up.press('[');
    expect(up.currentId()).toBe('r1');
  });

  it('skips a section that is not shown, and does nothing on a page without sections', async () => {
    const t = setup(sections, { hidden: ['d1'] });
    await t.press(']');
    await t.press(']');
    expect(t.currentId()).toBe('r4');
    const plain = setup([1, 2].map(point).join(''));
    await plain.press(']');
    expect(plain.currentId()).toBeNull();
  });
});
