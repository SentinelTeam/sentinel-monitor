import type { Metadata } from 'next';
import { readReportState } from '../../lib/urls';
import { ReportPage } from '../../reader/ReportPage';

export const metadata: Metadata = { title: 'Weekly' };

export default async function Weekly({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ReportPage period="weekly" state={readReportState(await searchParams)} />;
}
