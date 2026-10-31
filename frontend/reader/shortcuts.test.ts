import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import {
  actionControl,
  actionFor,
  firstSourceUrl,
  foldsOf,
  HELP,
  isTypingTarget,
  startIndex,
  stepIndex,
  toggleFolds,
} from './shortcuts';

describe('actionFor', () => {
  it('maps ] and [ to the jump between sections', () => {
    expect([']', '['].map((key) => actionFor({ key }))).toEqual(['nextSection', 'prevSection']);
  });

  it('maps each key to its action', () => {
    expect(['j', 'k', 'o', 'm', 'c', 'd', 'e', '?', 'Escape'].map((key) => actionFor({ key }))).toEqual([
      'next',
      'prev',
      'open',
      'mark',
      'copy',
      'download',
      'expand',
      'help',
      'escape',
    ]);
  });

  it('treats a capital letter as the letter (Caps Lock)', () => {
    expect(actionFor({ key: 'J' })).toBe('next');
    expect(actionFor({ key: 'M' })).toBe('mark');
    expect(actionFor({ key: 'D' })).toBe('download'); // Caps Lock: no Shift
  });

  it('takes Shift+D as its own key: download all the marked', () => {
    expect(actionFor({ key: 'D', shiftKey: true })).toBe('downloadMarked');
    expect(actionFor({ key: 'd', shiftKey: false })).toBe('download');
    expect(actionFor({ key: 'D', shiftKey: true, ctrlKey: true })).toBeNull();
    expect(actionFor({ key: 'D', shiftKey: true, target: { tagName: 'INPUT', type: 'text' } })).toBeNull();
  });

  it('ignores every other key, so arrows, Tab, Enter and space keep working as they do', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Tab', 'Enter', ' ', 'a', 'z', 'PageDown', 'F5'])
      expect(actionFor({ key })).toBeNull();
  });

  it('never takes a key pressed with Ctrl, Cmd or Alt: Ctrl+C is copy and Cmd+D is a bookmark', () => {
    expect(actionFor({ key: 'c', ctrlKey: true })).toBeNull();
    expect(actionFor({ key: 'd', metaKey: true })).toBeNull();
    expect(actionFor({ key: 'j', altKey: true })).toBeNull();
  });

  it('never takes a letter typed in a field', () => {
    expect(actionFor({ key: 'j', target: { tagName: 'INPUT', type: 'text' } })).toBeNull();
    expect(actionFor({ key: 'j', target: { tagName: 'TEXTAREA' } })).toBeNull();
    expect(actionFor({ key: 'j', target: { tagName: 'DIV', isContentEditable: true } })).toBeNull();
  });

  it('does take a key while a checkbox or a button has the focus: the mark checkbox is where a keyboard user ends up', () => {
    expect(actionFor({ key: 'm', target: { tagName: 'INPUT', type: 'checkbox' } })).toBe('mark');
    expect(actionFor({ key: 'j', target: { tagName: 'BUTTON' } })).toBe('next');
    expect(actionFor({ key: 'j', target: { tagName: 'A' } })).toBe('next');
  });
});

describe('isTypingTarget', () => {
  it('is true for text fields, search boxes and selects, false for checkboxes, buttons and plain elements', () => {
    expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true); // an input with no type is a text field
    expect(isTypingTarget({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'radio' })).toBe(false);
    expect(isTypingTarget({ tagName: 'BODY' })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('stepIndex', () => {
  it('goes to the next or the previous one and stops at the ends', () => {
    expect(stepIndex(2, 5, 1)).toBe(3);
    expect(stepIndex(2, 5, -1)).toBe(1);
    expect(stepIndex(4, 5, 1)).toBe(4);
    expect(stepIndex(0, 5, -1)).toBe(0);
  });
});

describe('startIndex', () => {
  const tops = [-900, -400, -20, 120, 560, 1100]; // the screen position of the top of each item
  it('next: the first item that starts below the top edge', () => {
    expect(startIndex(tops, 1)).toBe(3);
  });
  it('prev: the last item that starts above the top edge', () => {
    expect(startIndex(tops, -1)).toBe(2);
  });
  it('at the top of the page, next is the first item and prev is the first item too', () => {
    expect(startIndex([40, 300, 800], 1)).toBe(0);
    expect(startIndex([40, 300, 800], -1)).toBe(0);
  });
  it('past the last item, next stays on the last', () => {
    expect(startIndex([-900, -400], 1)).toBe(1);
  });
  it('is -1 when there is no item', () => {
    expect(startIndex([], 1)).toBe(-1);
  });
});

// The markup of a daily point as DigestPage renders it, and of a weekly row as WeeklyDigestPage and Sources do.
const point = parseHTML(`<html><body>
  <article class="dg-point" data-nav>
    <h3>Headline</h3>
    <span class="dg-actions">
      <label class="dg-mark"><input type="checkbox" data-action="mark"> mark</label>
      <button data-action="copy">copy as markdown</button>
      <button data-action="download">download .md</button>
    </span>
    <div class="dg-source"><div class="dg-source-line"><a class="dg-link" href="https://news.ycombinator.com/item?id=1" target="_blank">discussion ↗</a></div>
      <div class="dg-source-title"><a href="https://example.com/article" target="_blank">The article</a></div></div>
    <div class="dg-source"><details class="dg-why"><summary>Why it’s here</summary></details></div>
    <details class="dg-more"><summary>2 more sources</summary></details>
  </article></body></html>`).document.querySelector('article')!;
const row = parseHTML(`<html><body><details class="wk-row" data-nav><summary>Storyline</summary>
  <div class="wk-body"><details class="dg-more"><summary>3 sources</summary></details></div></details></body></html>`).document.querySelector(
  'details.wk-row',
)!;

describe('firstSourceUrl', () => {
  it('takes the title of the first source, not the discussion link that comes before it', () => {
    expect(firstSourceUrl(point)).toBe('https://example.com/article');
  });
  it('falls back to another link out when there is no source title, but never to a discussion link', () => {
    const { document } = parseHTML(
      '<div><a class="dg-link" href="https://x.test/d" target="_blank">discussion</a><a href="https://x.test/a" target="_blank">out</a></div>',
    );
    expect(firstSourceUrl(document.querySelector('div')!)).toBe('https://x.test/a');
    const only = parseHTML(
      '<div><a class="dg-link" href="https://x.test/d" target="_blank">discussion</a></div>',
    ).document.querySelector('div')!;
    expect(firstSourceUrl(only)).toBeNull();
  });
  it('is null for an item with no links yet (the sources of a closed weekly storyline are not in the page)', () => {
    expect(firstSourceUrl(row)).toBeNull();
  });
});

describe('actionControl and expandTarget', () => {
  it('finds the mark checkbox and the copy and download buttons of an item', () => {
    expect(actionControl(point, 'mark')?.tagName).toBe('INPUT');
    expect(actionControl(point, 'copy')?.textContent).toBe('copy as markdown');
    expect(actionControl(point, 'download')?.textContent).toBe('download .md');
  });
});

describe('foldsOf and toggleFolds', () => {
  it('for a weekly storyline, the storyline itself; for a daily point, every fold inside it', () => {
    expect(foldsOf(row)).toEqual([row]);
    expect(foldsOf(point).map((d) => d.className)).toEqual(['dg-why', 'dg-more']);
    expect(foldsOf(parseHTML('<article><p>no fold</p></article>').document.querySelector('article')!)).toEqual([]);
  });

  it('opens all the folds of a point when any is closed, and closes them all when all are open', () => {
    const p = parseHTML(point.outerHTML).document.querySelector('article')!;
    const [why, more] = foldsOf(p);
    why!.open = true; // one open, one closed: opens the other, not closes
    expect(toggleFolds(p)).toBe(true);
    expect([why!.open, more!.open]).toEqual([true, true]);
    toggleFolds(p);
    expect([!!why!.open, !!more!.open]).toEqual([false, false]);
  });

  it('says there was nothing to fold for an item with no fold', () => {
    expect(toggleFolds(parseHTML('<article><p>x</p></article>').document.querySelector('article')!)).toBe(false);
  });
});

describe('HELP', () => {
  it('lists every key that does something', () => {
    const listed = HELP.flatMap((h) => h.keys);
    for (const k of ['j', 'k', 'o', 'm', 'c', 'd', 'shift', 'D', 'e', '?', 'esc']) expect(listed).toContain(k);
    expect(HELP.find((h) => h.keys.includes('d'))!.what).toMatch(/only this one/);
    expect(HELP.find((h) => h.keys.includes('D'))!.what).toMatch(/all the marked/);
  });
});
