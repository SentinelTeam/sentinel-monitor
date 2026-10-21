'use client';
// The frame the map and its list sit in, and the button that makes it the whole window: it covers the header and everything else (the page
// underneath stays where it was), and Esc or the same button brings it back. Whether it is full stays through a click on a country,
// as the page around changes. The map and the list come in as children, drawn on the server.
import { useEffect, useState, type ReactNode } from 'react';

export function MapFrame({ children }: { children: ReactNode }) {
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // nothing scrolls behind the map
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [full]);

  return (
    <div className={`map-full${full ? ' is-full' : ''}`}>
      {children}
      <button
        type="button"
        className="map-fs"
        onClick={() => setFull(!full)}
        aria-pressed={full}
        aria-label={full ? 'Leave full window' : 'Map in the full window'}
        title={full ? 'Leave full window (Esc)' : 'Map in the full window'}
      >
        {full ? '✕' : '⤢'}
      </button>
    </div>
  );
}
