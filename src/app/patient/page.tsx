import { redirect } from 'next/navigation';
import PatientApp from '@/components/PatientApp';
import { getSessionUser, redirectPathForRole } from '@/lib/auth';
import { clinicDateLabel } from '@/lib/clinic';

export const dynamic = 'force-dynamic';

export default async function PatientPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  if (user.role !== 'patient') redirect(redirectPathForRole(user.role));
  return <PatientApp userName={user.name} clinicDateLabel={clinicDateLabel()} />;
}
