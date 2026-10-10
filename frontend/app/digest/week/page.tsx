import type { Metadata } from 'next';
import { WeeklyDigestPage } from '../../../reader/WeeklyDigestPage';

export const metadata: Metadata = { title: 'Weekly digest' };

// The newest weekly digest.
export default function WeeklyDigest() {
  return <WeeklyDigestPage />;
}
