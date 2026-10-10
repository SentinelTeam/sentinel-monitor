import Link from 'next/link';

// Day | Week, on both digest pages.
export function DigestToggle({ current, weekHref = '/digest/week', dayHref = '/digest' }: { current: 'day' | 'week'; weekHref?: string; dayHref?: string }) {
  return (
    <div className="segmented" role="group" aria-label="Period">
      <Link href={dayHref} aria-current={current === 'day' ? 'true' : undefined}>Day</Link>
      <Link href={weekHref} aria-current={current === 'week' ? 'true' : undefined}>Week</Link>
    </div>
  );
}
