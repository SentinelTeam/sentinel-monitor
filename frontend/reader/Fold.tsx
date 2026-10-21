'use client';
// The first `initial` rows of a section, the rest behind "Show N more". Rows are rendered on the server.
import { useState, type ReactNode } from 'react';

export function Fold({
  items,
  initial,
  showLabel,
  hideLabel,
  after,
  aside,
}: {
  items: ReactNode[];
  initial: number;
  showLabel: string;
  hideLabel: string;
  after?: ReactNode; // shown below the rows, folded or not (single-source stories)
  aside?: ReactNode; // right side of the footer ("All 28 in Iran →")
}) {
  const [open, setOpen] = useState(false);
  const canFold = items.length > initial;
  return (
    <>
      {open ? items : items.slice(0, initial)}
      {after}
      {(canFold || aside) && (
        <div className="fold-foot">
          {canFold ? (
            <button type="button" className="link accent" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? hideLabel : showLabel}
            </button>
          ) : (
            <span />
          )}
          {aside}
        </div>
      )}
    </>
  );
}
