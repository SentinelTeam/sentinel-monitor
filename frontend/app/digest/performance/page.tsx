import type { Metadata } from 'next';
import { ForecastPerformancePage } from '../../../reader/ForecastPerformancePage';

export const metadata: Metadata = {
  title: 'Forecast performance',
};

// Forecast performance with the filters selected by the user.
export default async function Performance({
  searchParams,
}: {
  searchParams: Promise<{
    model?: string;
    startDate?: string;
    endDate?: string;
  }>;
}) {
  return <ForecastPerformancePage filters={await searchParams} />;
}
