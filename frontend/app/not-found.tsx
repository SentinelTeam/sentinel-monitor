import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="story-page">
      <h1 className="story-h1">Not found</h1>
      <p className="muted">There is no story or page at this address.</p>
      <Link href="/daily" className="back">
        ← Daily
      </Link>
    </div>
  );
}
