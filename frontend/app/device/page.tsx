import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { DevicePanel } from '../../auth/DevicePanel';
import { currentUser } from '../../lib/session';

export const metadata: Metadata = { title: 'Sign in a terminal' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

// Where `pnpm tui login` sends a person: the code their terminal shows, to approve or refuse. The terminal then has a session of this person
// (api/auth/auth.ts). It needs a person signed in: whoever is not goes to the login and comes back here with the code.
export default async function Device({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const code = one((await searchParams).user_code);
  const me = await currentUser();
  if (!me)
    redirect(`/login?next=${encodeURIComponent(code ? `/device?user_code=${encodeURIComponent(code)}` : '/device')}`);
  return <DevicePanel code={code} email={me.email} role={me.role} />;
}
