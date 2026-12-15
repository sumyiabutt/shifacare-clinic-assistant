import { redirect } from 'next/navigation';
import { getSessionUser, redirectPathForRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await getSessionUser();
  if (user) redirect(redirectPathForRole(user.role));
  redirect('/login');
}
