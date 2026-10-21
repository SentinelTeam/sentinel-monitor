// Explore: looking things up yourself, as opposed to the reports, which are put together for you.
// Nothing here is built yet; each block says what it will hold.
import type { Metadata } from 'next';
import { reportLinks } from '../../lib/urls';
import { Header } from '../../reader/Header';

export const metadata: Metadata = { title: 'Explore' };

const SECTIONS = [
  {
    name: 'Stories',
    status: 'Not built yet',
    text: 'Every story, not only the top ones of a period: search, filter by tag, source and date, and open any of them.',
  },
  {
    name: 'Entities',
    status: 'Planned',
    text: 'People, places and organizations mentioned across stories. Waits on extraction: the entities table exists but is empty.',
  },
  {
    name: 'Events',
    status: 'Planned',
    text: 'Dated events pulled out of the items, on a timeline. Waits on extraction: the events table exists but is empty.',
  },
];

export default function Explore() {
  return (
    <>
      <Header place={{ section: 'explore' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Explore</h1>
          <span className="period">Look things up yourself, instead of reading a report.</span>
        </div>
      </div>
      <div className="explore">
        {SECTIONS.map((s) => (
          <section key={s.name} className="planned">
            <div className="explore-head">
              <h2 className="label-caps">{s.name}</h2>
              <span className="muted">{s.status}</span>
            </div>
            <p>{s.text}</p>
          </section>
        ))}
      </div>
    </>
  );
}
