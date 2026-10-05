import type { Metadata } from 'next';
import { readReportState } from '../../../lib/urls';
import { ReportPage } from '../../../reader/ReportPage';

export const metadata: Metadata = { title: 'Daily' };

export default async function Daily({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ReportPage period="daily" state={readReportState(await searchParams)} />;
}
