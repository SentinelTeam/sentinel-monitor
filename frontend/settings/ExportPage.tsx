// Settings → Export: the format of the copy and the download. For administrators, like the rest of Settings.
import { connection } from 'next/server';
import { requireRole } from '../lib/session';
import { ExportSettings } from './ExportSettings';
import { SettingsShell } from './SettingsShell';

export async function ExportPage() {
  await connection();
  await requireRole('admin');
  return (
    <SettingsShell active="export">
      <ExportSettings />
    </SettingsShell>
  );
}
