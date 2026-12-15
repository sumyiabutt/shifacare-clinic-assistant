import { redirect } from 'next/navigation';
import LoginForm from '@/components/LoginForm';
import { getSessionUser, redirectPathForRole } from '@/lib/auth';
import { clinicDateLabel } from '@/lib/clinic';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const user = await getSessionUser();
  if (user) redirect(redirectPathForRole(user.role));
  return <LoginForm clinicDateLabel={clinicDateLabel()} />;
}
