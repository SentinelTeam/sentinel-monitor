import type { Metadata } from 'next';
import { WeeklyDigestPage } from '../../../../reader/WeeklyDigestPage';

export const metadata: Metadata = { title: 'AI weekly digest' };

// The newest weekly digest about AI.
export default function AiWeeklyDigest() {
  return <WeeklyDigestPage topic="ai" />;
}
