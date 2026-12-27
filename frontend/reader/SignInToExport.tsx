'use client';
// What a person who is not signed in sees where the controls of MarkdownActions would be: a link to the login, which comes back to
// the page they were reading.
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function SignInToExport() {
  const path = usePathname();
  return (
    <span className="dg-actions">
      <Link
        href={`/login?next=${encodeURIComponent(path)}`}
        className="link dg-copy"
        title="Marking, copying and downloading need a sign-in: each use is recorded"
      >
        sign in to export
      </Link>
    </span>
  );
}
