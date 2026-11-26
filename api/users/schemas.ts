// The shapes of /users, the Users screen.
import { z } from 'zod';
import { ROLES } from '../auth/roles';
import { Time } from '../lib/schemas';

export const ApiUser = z.strictObject({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  banned: z.boolean(),
  banReason: z.string().nullable(),
  createdAt: Time,
});
export const ApiUserList = z.strictObject({ users: z.array(ApiUser) });
export type ApiUser = z.infer<typeof ApiUser>;
