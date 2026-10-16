import type { Metadata } from 'next';
import { UsersPage } from '../../../settings/UsersPage';

export const metadata: Metadata = { title: 'Users' };

export default function Users() {
  return <UsersPage />;
}
