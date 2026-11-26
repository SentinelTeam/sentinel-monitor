import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="story-page">
      <h1 className="story-h1">Not found</h1>
      <p className="muted">There is no page at this address.</p>
      <Link href="/digest" className="back">
        ← Digest
      </Link>
    </div>
  );
}
