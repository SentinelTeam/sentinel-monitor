import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LoginPanel } from '../../auth/LoginPanel';
import { authDisabled, safeNext } from '../../lib/authMode';
import { currentUser } from '../../lib/session';

export const metadata: Metadata = { title: 'Sign in' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const next = safeNext(one(sp.next));
  // Already in (or the login is off on this machine): nothing to do here.
  if (authDisabled() || (await currentUser())) redirect(next);
  return <LoginPanel next={next} error={one(sp.error)} />;
}
