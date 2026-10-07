// Google Alerts: one RSS feed per keyword, all under one Google account.
// A separate file because the list is generated from keywords, and because these feeds are read
// differently from normal ones (identity: 'google-alerts', see transform.ts).
import type { Feed } from './feed';

const GALERTS_BASE = 'https://www.google.com/alerts/feeds/12823167512648692611/';

// [keyword, the alert's id in its feed URL]
const GALERTS: [keyword: string, id: string][] = [
  ['War', '14775069330880237129'],
  ['Emergency', '10752650238419774131'],
  ['disaster', '1731039193900529474'],
  ['alert', '1731039193900529512'],
  ['nuclear', '16302398974188618783'],
  ['human-to-human', '16363046595406729950'],
  ['pandemic', '1689941676777225519'],
  ['blockade', '8592384102868889996'],
  ['invasion', '14400132195257773260'],
  ['undersea cables', '16660286502183277886'],
  ['Carrington event', '17032681478781817561'],
  ['mystery pneumonia', '17032681478781820157'],
  ['China Taiwan', '3055804732710246461'],
  ['Russia Ukraine', '16094280695893389744'],
  ['OpenAI announces AGI', '500375972710348852'],
  ['military exercise', '267614087142809738'],
  ['Kessler syndrome', '14873084661553437561'],
  ['Cyberattack', '4267352864131660551'],
];

export const GOOGLE_ALERTS: Feed[] = GALERTS.map(([keyword, id]) => ({
  name: `Google Alerts: ${keyword}`,
  url: GALERTS_BASE + id,
  origin: 'galerts',
  tags: ['galerts', keyword.toLowerCase()],
  identity: 'google-alerts',
}));
