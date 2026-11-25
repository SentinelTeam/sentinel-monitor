// The login as the browser uses it: sign in with Google, sign out, and approving the code of a terminal (the /device page). Same origin as
// the pages, so it needs no address.
import { deviceAuthorizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ plugins: [deviceAuthorizationClient()] });
