import Link from 'next/link';

// Day | Week | AI, on the digest pages: the daily digest, the weekly digest and the weekly digest about AI. Beside them, on its own, the
// link to the forecasting questions written from the weekly digest: they are not a digest.
export function DigestToggle({ current }: { current: 'day' | 'week' | 'ai' | 'questions' }) {
  return (
    <>
      <div className="segmented" role="group" aria-label="Digest">
        <Link href="/digest" aria-current={current === 'day' ? 'true' : undefined}>
          Day
        </Link>
        <Link href="/digest/week" aria-current={current === 'week' ? 'true' : undefined}>
          Week
        </Link>
        <Link href="/digest/ai/week" aria-current={current === 'ai' ? 'true' : undefined}>
          AI
        </Link>
      </div>
      <div className="segmented alone">
        <Link href="/digest/questions" aria-current={current === 'questions' ? 'true' : undefined}>
          Questions
        </Link>
      </div>
    </>
  );
}
