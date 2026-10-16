// Settings → Users: who has signed in and which role each has. For administrators.
import { connection } from 'next/server';
import { getUsers } from '../lib/api';
import { requireRole } from '../lib/session';
import { SettingsShell } from './SettingsShell';
import { UsersTable } from './UsersTable';

export async function UsersPage() {
  await connection();
  const me = await requireRole('admin');
  const users = await getUsers();
  return (
    <SettingsShell active="users">
      <UsersTable initial={users} myEmail={me.email} />
    </SettingsShell>
  );
}
