import type { Metadata } from 'next';
import { AnalysisPage } from '../../../settings/AnalysisPage';

export const metadata: Metadata = { title: 'Analysis settings' };

export default function Analysis() {
  return <AnalysisPage />;
}
