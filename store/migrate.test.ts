import { describe, expect, it } from 'vitest';
import { migrationError } from './migrate';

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
