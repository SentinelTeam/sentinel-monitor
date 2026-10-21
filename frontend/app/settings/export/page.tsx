import type { Metadata } from 'next';
import { ExportPage } from '../../../settings/ExportPage';

export const metadata: Metadata = { title: 'Export' };

export default function Export() {
  return <ExportPage />;
}
