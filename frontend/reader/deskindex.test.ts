import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeskIndex, deskId } from './DeskIndex';

describe('deskId', () => {
  it('makes a plain anchor from a desk', () => {
    expect(deskId('iran')).toBe('desk-iran');
    expect(deskId('country:IRN')).toBe('desk-country-irn');
    expect(deskId('Other / misc')).toBe('desk-other-misc');
  });
});

describe('DeskIndex', () => {
  const groups = [
    { title: 'Topics', desks: [{ desk: 'military', label: 'Military', count: 3 }] },
    { title: 'Countries', desks: [{ desk: 'country:IRN', label: 'Iran', count: 1 }] },
    { title: 'Empty', desks: [] },
  ];
  it('links each desk to its section with its count, and skips a group with no desks', () => {
    const html = renderToStaticMarkup(createElement(DeskIndex, { groups, unit: 'point' }));
    expect(html).toContain('href="#desk-military"');
    expect(html).toContain('href="#desk-country-irn"');
    expect(html).toContain('Iran');
    expect(html).toContain('title="1 point"');
    expect(html).not.toContain('Empty');
  });
  it('renders nothing when there are no desks', () => {
    expect(renderToStaticMarkup(createElement(DeskIndex, { groups: [], unit: 'point' }))).toBe('');
  });
});
