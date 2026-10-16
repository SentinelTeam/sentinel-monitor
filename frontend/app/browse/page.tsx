import type { Metadata } from 'next';
import { BrowsePage } from '../../browse/BrowsePage';

export const metadata: Metadata = { title: 'Browse' };

export default function Browse() {
  return <BrowsePage />;
}
