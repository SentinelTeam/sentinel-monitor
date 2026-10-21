import { describe, expect, it } from 'vitest';
import { drizzleCredentials } from './db-url';

describe('drizzleCredentials', () => {
  it('reads a DigitalOcean URL: encrypted, certificate not verified', () => {
    expect(
      drizzleCredentials(
        'postgresql://doadmin:s3cret@db-pgsql-sfo3-1.a.db.ondigitalocean.com:25060/sentinel-monitor?sslmode=require',
      ),
    ).toEqual({
      host: 'db-pgsql-sfo3-1.a.db.ondigitalocean.com',
      port: 25060,
      user: 'doadmin',
      password: 's3cret',
      database: 'sentinel-monitor',
      ssl: { rejectUnauthorized: false },
    });
  });

  it('decodes a password with characters that are written as %xx in a URL', () => {
    expect(drizzleCredentials('postgres://u:p%40ss%2Fword@h:5432/d?sslmode=require').password).toBe('p@ss/word');
  });

  it('does not use SSL for a local database without sslmode, nor when it says disable', () => {
    expect(drizzleCredentials('postgres://postgres:test@127.0.0.1:5433/sentinel_test')).toMatchObject({
      host: '127.0.0.1',
      port: 5433,
      database: 'sentinel_test',
      ssl: false,
    });
    expect(drizzleCredentials('postgres://u:p@h/d?sslmode=disable').ssl).toBe(false);
  });

  it('uses the default port when none is given', () => {
    expect(drizzleCredentials('postgres://u:p@h/d').port).toBe(5432);
  });
});
