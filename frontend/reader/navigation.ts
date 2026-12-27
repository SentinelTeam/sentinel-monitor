// What a key press does on a digest page: keeps one item as the current one, moves it, and presses the buttons the item already has.
// Everything it needs from the browser comes in through `Page`, so a test can give it a fake one; Shortcuts.tsx gives it the real one.
import {
  actionControl,
  actionFor,
  firstSourceUrl,
  type KeyLike,
  startIndex,
  stepIndex,
  toggleFolds,
} from './shortcuts';

export const CURRENT = 'nav-current';

export interface Page {
  items(): HTMLElement[]; // the items that can be moved to and are shown, in page order
  sections(): HTMLElement[]; // the sections that can be jumped to and are shown, in page order (they hold items)
  tops(items: HTMLElement[]): number[]; // the distance of each one from the top edge of the screen
  scrollTo(item: HTMLElement): void;
  openTab(url: string, item: HTMLElement): void; // `item`: the one whose source it is
  markedDownload(): HTMLElement | null; // the "download all (.md)" button of the marked bar, present while something is marked
  sleep(ms: number): Promise<void>;
}

export interface KeyEvent extends KeyLike {
  repeat?: boolean;
  preventDefault(): void;
}

export class Navigator {
  current: HTMLElement | null = null;

  constructor(
    private page: Page,
    private toggleHelp: (show?: boolean) => void,
  ) {}

  // `scrollTo` is where the screen goes when it is not the item itself (a jump to a section shows the section's heading).
  private select(el: HTMLElement | null, scrollTo: HTMLElement | null = el) {
    this.current?.classList.remove(CURRENT);
    this.current = el;
    el?.classList.add(CURRENT);
    if (scrollTo) this.page.scrollTo(scrollTo);
  }

  // The first source of an item, in a new tab. The sources of a weekly storyline are not in the page until its fold is open, so it opens
  // them and waits for them: a fraction of a second, and a tab opened that soon after the key press is still allowed.
  private async openFirstSource(item: HTMLElement) {
    let url = firstSourceUrl(item);
    if (!url) {
      if (item.matches('details')) (item as HTMLDetailsElement).open = true;
      const sources = item.querySelector<HTMLDetailsElement>('details.dg-more');
      if (sources) sources.open = true;
      for (let i = 0; i < 12 && !url; i++) {
        await this.page.sleep(40);
        url = firstSourceUrl(item);
      }
    }
    if (url) this.page.openTab(url, item);
  }

  // Returns once the key's work is done (opening a source may wait for the page to build its list).
  async handle(e: KeyEvent): Promise<void> {
    const action = actionFor(e);
    if (!action) return;
    if (action === 'help') {
      e.preventDefault();
      this.toggleHelp();
      return;
    }
    if (action === 'escape') {
      this.toggleHelp(false);
      this.select(null);
      return;
    }

    // Shift+D needs no current item: it downloads what is marked, wherever it was marked. With nothing marked there is no button.
    if (action === 'downloadMarked') {
      const button = this.page.markedDownload();
      if (!button || e.repeat) return;
      e.preventDefault();
      button.click();
      return;
    }

    const list = this.page.items();
    if (list.length === 0) return;
    // The current item may be gone (another page was loaded) or hidden (a "Show fewer" folded it away).
    const cur = this.current && list.includes(this.current) ? this.current : null;
    if (!cur && this.current) this.select(null);

    if (action === 'next' || action === 'prev') {
      e.preventDefault(); // a held key keeps moving; the keys below act once
      const dir = action === 'next' ? 1 : -1;
      const at = cur ? list.indexOf(cur) : -1;
      const i = at >= 0 ? stepIndex(at, list.length, dir) : startIndex(this.page.tops(list), dir);
      this.select(list[i] ?? null);
      return;
    }

    if (action === 'nextSection' || action === 'prevSection') {
      e.preventDefault();
      const sections = this.page.sections();
      if (sections.length === 0) return;
      const dir = action === 'nextSection' ? 1 : -1;
      // The section the current item is in; with none, the one at the top of the screen, as j and k start.
      const at = cur ? sections.findIndex((s) => s.contains(cur)) : -1;
      const target =
        sections[at >= 0 ? stepIndex(at, sections.length, dir) : startIndex(this.page.tops(sections), dir)]!;
      this.select(list.find((el) => target.contains(el)) ?? null, target);
      return;
    }

    if (!cur || e.repeat) return; // the other keys need an item, and do not repeat while a key is held
    e.preventDefault();
    if (action === 'open') await this.openFirstSource(cur);
    else if (action === 'expand') toggleFolds(cur);
    else actionControl(cur, action)?.click();
  }

  // The page is going away: take the mark off.
  clear() {
    this.select(null);
  }
}
