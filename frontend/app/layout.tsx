// The root layout of every page: the typefaces, the stylesheet, the footer, and the bar of marked items at the bottom.
import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Source_Serif_4 } from 'next/font/google';
import './globals.css';
import { Footer } from '../reader/Footer';
import { MarkedBar } from '../reader/MarkedBar';

const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-sans' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono' });
const serif = Source_Serif_4({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-serif' });

export const metadata: Metadata = { title: { default: 'Sentinel', template: '%s · Sentinel' } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`}>
      <body>
        {children}
        <Footer />
        <MarkedBar />
      </body>
    </html>
  );
}
