// What a mark in an answer says when it is hovered: where the source is from and what it says, and that a post is what a person wrote.
import { describe, expect, it } from 'vitest';
import type { Research } from '../../api/contract';
import { sourceTip } from './AnswerText';

const item = { key: 'n1', source: 'Reuters', title: 'Binance loses money', summary: 'S' };
const web = { key: 'w1', title: 'Statement', url: 'https://justice.gov/1', description: 'D' };
const talk = { key: 'd1', source: 'r/crypto', text: 'it was an inside job', title: null };

describe('sourceTip', () => {
  it('describes an item, a page and a post from a finished run’s report', () => {
    const run = { report: { items: [item], web: [web], talk: [talk] }, session: null } as unknown as Research;
    expect(sourceTip(run, 'n1')).toBe('Reuters: Binance loses money');
    expect(sourceTip(run, 'w1')).toBe('Statement (https://justice.gov/1)');
    expect(sourceTip(run, 'd1')).toBe('What a person wrote, not a fact. r/crypto: it was an inside job');
    expect(sourceTip(run, 'n99')).toBeUndefined();
  });

  it('reads the session’s evidence while the run has no report yet', () => {
    const run = { report: null, session: { evidence: { items: [item], web: [], talk: [] } } } as unknown as Research;
    expect(sourceTip(run, 'n1')).toBe('Reuters: Binance loses money');
    expect(sourceTip(run, 'd1')).toBeUndefined();
  });

  it('also knows the sources a check found that are not in the run yet', () => {
    const run = { report: null, session: { evidence: { items: [], web: [], talk: [] } } } as unknown as Research;
    const extra = { items: [item], web: [web], talk: [talk] };
    expect(sourceTip(run, 'n1')).toBeUndefined();
    expect(sourceTip(run, 'n1', extra)).toBe('Reuters: Binance loses money');
    expect(sourceTip(run, 'w1', extra)).toBe('Statement (https://justice.gov/1)');
    expect(sourceTip(run, 'd1', extra)).toContain('What a person wrote, not a fact');
  });

  it('has nothing to say when the run has neither', () => {
    expect(sourceTip({ report: null, session: null } as unknown as Research, 'n1')).toBeUndefined();
  });
});
