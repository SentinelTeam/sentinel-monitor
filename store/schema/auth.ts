import { boolean, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// ── login: the tables of Better Auth (frontend/lib/auth.ts) ─────────────────────────────────────────
// Better Auth reads and writes these itself, with its own column names (camelCase, quoted); this file only tells drizzle-kit that they
// exist, so that it does not try to drop them. The shape is what `npx auth@latest generate` produced for Better Auth 1.7 with the table names
// prefixed auth_ (the columns after updatedAt of auth_user are ours): when Better Auth is upgraded, generate again and change this file, with a
// migration, if it differs.

export const authUser = pgTable('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull(),
  image: text('image'),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  // Ours, declared to Better Auth as custom fields (api/auth/auth.ts): the role (api/auth/roles.ts: reader, analyst or admin), and whether
  // an admin has banned the person, and why. A new person is a reader.
  role: text('role').notNull().default('reader'),
  banned: boolean('banned').notNull().default(false),
  banReason: text('banReason'),
});

export const authSession = pgTable(
  'auth_session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull(),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    userId: text('userId')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
  },
  (t) => [index('auth_session_userId_idx').on(t.userId)],
);

// One row per way of signing in (here only Google). The tokens Google hands over are set to be kept encrypted (account.encryptOAuthTokens in
// frontend/lib/auth.ts); that has not been checked with a real sign-in.
export const authAccount = pgTable(
  'auth_account',
  {
    id: text('id').primaryKey(),
    accountId: text('accountId').notNull(),
    providerId: text('providerId').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => authUser.id, { onDelete: 'cascade' }),
    accessToken: text('accessToken'),
    refreshToken: text('refreshToken'),
    idToken: text('idToken'),
    accessTokenExpiresAt: timestamp('accessTokenExpiresAt', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull(),
  },
  (t) => [index('auth_account_userId_idx').on(t.userId)],
);

export const authVerification = pgTable(
  'auth_verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_verification_identifier_idx').on(t.identifier)],
);
