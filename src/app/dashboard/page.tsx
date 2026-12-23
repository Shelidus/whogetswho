import type { Metadata } from 'next';
import { DashboardView } from '@/components/dashboard/dashboard-view';
import { requirePageSession } from '@/lib/auth/page-session';

export const metadata: Metadata = {
  title: 'Dashboard | MerryMeet',
  description: 'Manage your Secret Santa celebrations and invitation links.',
};

export default async function DashboardPage() {
  const session = await requirePageSession('/dashboard');
  return (
    <DashboardView
      userEmail={session.user.email}
      userDisplayName={session.user.displayName}
    />
  );
}
