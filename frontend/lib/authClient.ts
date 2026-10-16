// The login as the browser uses it: sign in with Google, sign out. Same origin as the pages, so it needs no address.
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient();
