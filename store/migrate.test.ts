import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { journal, migrationError, waitingAfter } from './migrate';

describe('migrationError', () => {
  it("puts the database's reason first, then the statement Drizzle was running", () => {
    const e = new Error('Failed query: CREATE TABLE "x" ()', { cause: new Error('relation "x" already exists') });
    expect(migrationError(e)).toBe('relation "x" already exists\n  in: Failed query: CREATE TABLE "x" ()');
  });
  it('says what to do when the role may not create an extension', () => {
    const e = new Error('Failed query: CREATE EXTENSION IF NOT EXISTS vector;', {
      cause: new Error('permission denied to create extension "vector"'),
    });
    expect(migrationError(e)).toMatch(/^permission denied to create extension "vector"/);
    expect(migrationError(e)).toMatch(/Have an administrator of the database run it once/);
  });
  it('cuts a very long statement, and copes with something that is not an Error', () => {
    expect(migrationError(new Error('x'.repeat(1000))).length).toBeLessThan(420);
    expect(migrationError('no connection')).toBe('no connection');
  });
});

describe('waitingAfter', () => {
  const entries = [
    { tag: '0000_init', when: 100 },
    { tag: '0001_more', when: 200 },
    { tag: '0002_last', when: 300 },
  ];
  it('is every migration for a database that has none', () => {
    expect(waitingAfter(entries, null)).toEqual(['0000_init', '0001_more', '0002_last']);
  });
  it('is those generated after the latest one applied', () => {
    expect(waitingAfter(entries, 100)).toEqual(['0001_more', '0002_last']);
    expect(waitingAfter(entries, 300)).toEqual([]);
  });
});

describe('journal', () => {
  it('lists one entry per migration file, in order', () => {
    const tags = journal().map((e) => e.tag);
    const files = readdirSync(new URL('./migrations', import.meta.url))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => f.replace(/\.sql$/, ''))
      .sort();
    expect(tags).toEqual(files);
  });
});
