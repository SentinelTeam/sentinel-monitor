'use client';
// The two sides of the research pages (the views on the left, the conversation on the right) can be pulled apart, or one can take the whole width:
// `split` (both, the handle between them is dragged), `views` or `chat`. Kept in the browser, so the next page opens as it was left.
// Used by the workspace of a run (ResearchWorkspace.tsx) and by the page where a question is asked (ResearchNew.tsx).
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';

export type Mode = 'split' | 'views' | 'chat';
// The conversation takes a share of the row, so the proportion holds on a wide screen and a narrow one: 75% for it, 25% for the views.
const DEFAULT_PCT = 75;
const OLD_DEFAULT_PCT = 80; // the default of the version before: kept in the browser by a click on Expand, it is not a choice, so it is not read
const HANDLE = 20; // the handle's width, in px
const MIN_CHAT = 300; // px: the least the conversation gets
const MIN_VIEWS = 220; // px: the least the views get
const STEP = 2; // % a key press moves the handle
const KEPT = 'research.workspace';

export function usePanes(): {
  mode: Mode;
  changeMode: (mode: Mode) => void;
  rootProps: { ref: RefObject<HTMLDivElement | null>; className: string; style: CSSProperties };
  handle: ReactNode;
} {
  const [mode, setMode] = useState<Mode>('split');
  const [chatPct, setChatPct] = useState(DEFAULT_PCT);
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pct = useRef(DEFAULT_PCT); // the share now, for the handlers that run before a render
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(KEPT) ?? 'null') as {
        mode?: string;
        chatPct?: number;
      } | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the browser's storage after the first render on purpose: the server cannot know it, and reading it while rendering would not match what the server sent
      if (kept?.mode === 'split' || kept?.mode === 'views' || kept?.mode === 'chat') setMode(kept.mode);
      // (what an earlier version kept was a width in px, `chatPx`: it is not read, the default share applies)
      if (
        typeof kept?.chatPct === 'number' &&
        kept.chatPct >= 10 &&
        kept.chatPct <= 95 &&
        kept.chatPct !== OLD_DEFAULT_PCT
      ) {
        pct.current = kept.chatPct;
        setChatPct(kept.chatPct);
      }
    } catch {
      /* nothing kept, or it can not be read: the defaults do */
    }
  }, []);
  const keep = (m: Mode, share: number) => {
    try {
      window.localStorage.setItem(KEPT, JSON.stringify({ mode: m, chatPct: share }));
    } catch {
      /* not kept */
    }
  };
  const changeMode = (m: Mode) => {
    setMode(m);
    keep(m, pct.current);
  };
  // The share of the row for the conversation, between its smallest and what leaves the views their smallest (the row less the handle).
  const setShare = (share: number) => {
    const total = Math.max(1, (box.current?.getBoundingClientRect().width ?? 1200) - HANDLE);
    const lo = (MIN_CHAT / total) * 100;
    const hi = Math.max(lo, 100 - (MIN_VIEWS / total) * 100);
    pct.current = Math.round(Math.max(lo, Math.min(share, hi)) * 10) / 10;
    setChatPct(pct.current);
  };
  const onHandleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // The handle is on the left of the conversation: left makes it wider, right narrower.
    if (e.key === 'ArrowLeft') setShare(pct.current + STEP);
    else if (e.key === 'ArrowRight') setShare(pct.current - STEP);
    else if (e.key === 'Enter' || e.key === 'Home') setShare(DEFAULT_PCT);
    else return;
    e.preventDefault();
    keep(mode, pct.current);
  };

  const handle =
    mode === 'split' ? (
      <div
        className="st-ws-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the views and the conversation. Arrow keys move it, Enter resets it."
        aria-valuemin={10}
        aria-valuemax={90}
        aria-valuenow={Math.round(chatPct)}
        aria-valuetext={`The conversation has ${Math.round(chatPct)}% of the width`}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragging || !box.current) return;
          const r = box.current.getBoundingClientRect();
          // The handle's middle is under the pointer: the conversation is what lies right of the handle.
          setShare(((r.right - e.clientX - HANDLE / 2) / Math.max(1, r.width - HANDLE)) * 100);
        }}
        onPointerUp={() => {
          setDragging(false);
          keep(mode, pct.current);
        }}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => {
          setShare(DEFAULT_PCT);
          keep(mode, DEFAULT_PCT);
        }}
        onKeyDown={onHandleKey}
      />
    ) : null;

  return {
    mode,
    changeMode,
    rootProps: {
      ref: box,
      className: `st-ws st-ws-m-${mode}${dragging ? ' dragging' : ''}`,
      style: { '--chat-frac': chatPct / 100 } as CSSProperties,
    },
    handle,
  };
}
