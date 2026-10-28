import type { Metadata } from 'next';
import { AnalysisPage } from '../../../settings/AnalysisPage';
import { tabOf } from '../../../settings/analysisTabs';

export const metadata: Metadata = { title: 'Analysis settings' };

export default async function Analysis({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <AnalysisPage tab={tabOf((await searchParams).tab)} />;
}
