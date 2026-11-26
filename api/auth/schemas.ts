// The shape of GET /me: who the cookie of the request belongs to.
import { z } from 'zod';
import { ROLES } from './roles';

// `admin` is role === 'admin', for the pages' convenience.
export const MeResponse = z.strictObject({
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  admin: z.boolean(),
});
export type MeResponse = z.infer<typeof MeResponse>;
