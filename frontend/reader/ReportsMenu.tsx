'use client';
// "Reports ▾": the four reports in a menu. Closes on a pick, a click outside, or Escape.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

export function ReportsMenu({
  items,
  current,
}: {
  items: { key: string; label: string; href: string }[];
  current: string | null; // the report on screen, if any
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        type="button"
        className={`nav-item${current ? ' active' : ''}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Reports <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="menu" role="menu">
          {items.map((i) => (
            <Link
              key={i.key}
              href={i.href}
              role="menuitem"
              aria-current={i.key === current ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {i.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
