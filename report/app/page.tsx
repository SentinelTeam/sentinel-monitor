import { redirect } from 'next/navigation';
import { latestDigestDate } from '../lib/digests';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const date = await latestDigestDate();
  if (date) redirect(`/d/${date}`);
  return (
    <main className="empty">
      <h1>No digest yet</h1>
      <p>
        Generate one with <code>pnpm digest</code>.
      </p>
    </main>
  );
}
