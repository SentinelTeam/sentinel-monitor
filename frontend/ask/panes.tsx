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
const DEFAULT_CHAT = 460; // the conversation's width, in px
const MIN_CHAT = 300;
const MIN_VIEWS = 320;
const STEP = 24; // px a key press moves the handle
const KEPT = 'research.workspace';

export function usePanes(): {
  mode: Mode;
  changeMode: (mode: Mode) => void;
  rootProps: { ref: RefObject<HTMLDivElement | null>; className: string; style: CSSProperties };
  handle: ReactNode;
} {
  const [mode, setMode] = useState<Mode>('split');
  const [chatPx, setChatPx] = useState(DEFAULT_CHAT);
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const px = useRef(DEFAULT_CHAT); // the width now, for the handlers that run before a render
  useEffect(() => {
    try {
      const kept = JSON.parse(window.localStorage.getItem(KEPT) ?? 'null') as { mode?: string; chatPx?: number } | null;
      if (kept?.mode === 'split' || kept?.mode === 'views' || kept?.mode === 'chat') setMode(kept.mode);
      if (typeof kept?.chatPx === 'number' && Number.isFinite(kept.chatPx)) {
        px.current = Math.max(MIN_CHAT, Math.min(kept.chatPx, 2000));
        setChatPx(px.current);
      }
    } catch {
      /* nothing kept, or it can not be read: the defaults do */
    }
  }, []);
  const keep = (m: Mode, width: number) => {
    try {
      window.localStorage.setItem(KEPT, JSON.stringify({ mode: m, chatPx: width }));
    } catch {
      /* not kept */
    }
  };
  const changeMode = (m: Mode) => {
    setMode(m);
    keep(m, px.current);
  };
  // The width of the conversation, between its smallest and what leaves the views their smallest.
  const setWidth = (width: number) => {
    const total = box.current?.getBoundingClientRect().width ?? 1200;
    px.current = Math.round(Math.max(MIN_CHAT, Math.min(width, Math.max(MIN_CHAT, total - MIN_VIEWS - 20))));
    setChatPx(px.current);
  };
  const onHandleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // The handle is on the left of the conversation: left makes it wider, right narrower.
    if (e.key === 'ArrowLeft') setWidth(px.current + STEP);
    else if (e.key === 'ArrowRight') setWidth(px.current - STEP);
    else if (e.key === 'Enter' || e.key === 'Home') setWidth(DEFAULT_CHAT);
    else return;
    e.preventDefault();
    keep(mode, px.current);
  };

  const handle =
    mode === 'split' ? (
      <div
        className="st-ws-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the views and the conversation. Arrow keys move it, Enter resets it."
        aria-valuemin={MIN_CHAT}
        aria-valuenow={chatPx}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragging || !box.current) return;
          setWidth(box.current.getBoundingClientRect().right - e.clientX - 10);
        }}
        onPointerUp={() => {
          setDragging(false);
          keep(mode, px.current);
        }}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => {
          setWidth(DEFAULT_CHAT);
          keep(mode, DEFAULT_CHAT);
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
      style: { '--chat-w': `${chatPx}px` } as CSSProperties,
    },
    handle,
  };
}
