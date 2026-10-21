'use client';
// Shown when a page can't load, most often because the reading API isn't running. retry() fetches the page again.
export default function ReaderError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div className="story-page">
      <h1 className="story-h1">This page couldn&apos;t load</h1>
      <p className="muted">{error.message}</p>
      <p className="muted">
        Running locally? Start the reading API with <code>pnpm api:dev</code>, then try again.
      </p>
      <button type="button" className="btn-outline" onClick={retry}>
        Try again
      </button>
    </div>
  );
}
