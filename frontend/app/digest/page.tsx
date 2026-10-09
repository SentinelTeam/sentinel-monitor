import type { Metadata } from 'next';
import { DigestPage } from '../../reader/DigestPage';

export const metadata: Metadata = { title: 'Digest' };

// The newest digest.
export default function Digest() {
  return <DigestPage />;
}
