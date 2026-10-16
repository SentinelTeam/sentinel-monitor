// Settings → Twitter: the accounts we follow and the lists they are in. For administrators.
import { connection } from 'next/server';
import { getTwitterAccounts, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { SettingsShell } from './SettingsShell';
import { TwitterSettings } from './TwitterSettings';

export async function SettingsPage() {
  // Render per request: the accounts come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('admin');
  const [accounts, lists] = await Promise.all([getTwitterAccounts(), getTwitterLists()]);
  return (
    <SettingsShell active="twitter">
      <TwitterSettings initialAccounts={accounts} initialLists={lists} />
    </SettingsShell>
  );
}
