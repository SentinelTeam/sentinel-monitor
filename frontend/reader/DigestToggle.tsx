import Link from 'next/link';

// Day | Week | AI, on the digest pages: the daily digest,
// the weekly digest and the weekly digest about AI.
// Beside them, the forecasting questions and their performance.
export function DigestToggle({ current }: { current: 'day' | 'week' | 'ai' | 'questions' | 'performance' }) {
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

        <Link href="/digest/performance" aria-current={current === 'performance' ? 'true' : undefined}>
          Performance
        </Link>
      </div>
    </>
  );
}
