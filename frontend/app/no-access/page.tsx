import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ROLES, ROLE_HELP, type Role } from '../../lib/roles';
import { reportLinks } from '../../lib/urls';
import { requireUser } from '../../lib/session';
import { Header } from '../../reader/Header';

export const metadata: Metadata = { title: 'No access' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

// Where a person goes who asked for a page their role does not open: what their role is, what the page needs, and who can change that.
export default async function NoAccess({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const me = await requireUser();
  const asked = one((await searchParams).need);
  const need = ROLES.find((r) => r === asked) as Role | undefined;
  return (
    <>
      <Header place={null} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>No access</h1>
        </div>
      </div>
      <div className="page st-main">
        <p>
          You are signed in as <b>{me.email}</b>, with the role <b>{me.role}</b> ({ROLE_HELP[me.role]}).
          {need ? (
            <>
              {' '}
              This page needs the <b>{need}</b> role.
            </>
          ) : (
            <> This page needs a bigger role than yours.</>
          )}
        </p>
        <p className="muted">An administrator can change your role. Ask them, then reload.</p>
        <p>
          <Link href="/digest" className="accent">
            ← Back to the Digest
          </Link>
        </p>
      </div>
    </>
  );
}
