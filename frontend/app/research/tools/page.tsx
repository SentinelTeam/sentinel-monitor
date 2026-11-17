import type { Metadata } from 'next';
import { ResearchToolsPage } from '../../../ask/ResearchToolsPage';

export const metadata: Metadata = { title: 'Research tools' };

export default function ResearchTools() {
  return <ResearchToolsPage />;
}
