import { redirect } from 'next/navigation';
import ReceptionApp from '@/components/ReceptionApp';
import { getSessionUser, redirectPathForRole } from '@/lib/auth';
import { clinicDateLabel } from '@/lib/clinic';

export const dynamic = 'force-dynamic';

export default async function ReceptionPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  if (user.role !== 'reception') redirect(redirectPathForRole(user.role));
  return <ReceptionApp userName={user.name} clinicDateLabel={clinicDateLabel()} />;
}
