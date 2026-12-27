// Shows its children only to a person who is signed in: the controls that mark, copy and download a point, which are recorded with
// the person's name (POST /reader-actions). Anyone else gets `otherwise` in their place. The API refuses them anyway.
import { currentUser } from '../lib/session';

export async function SignedIn({ children, otherwise }: { children: React.ReactNode; otherwise?: React.ReactNode }) {
  return <>{(await currentUser()) ? children : otherwise}</>;
}
