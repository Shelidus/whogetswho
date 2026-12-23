import type { Metadata } from 'next';
import { GroupConsole } from '@/components/console/group-console';
import { requirePageSession } from '@/lib/auth/page-session';

export const metadata: Metadata = {
  title: 'Group console | MerryMeet',
  description: 'Manage participants, exclusions, draws, and invitations for a celebration.',
};

type GroupPageProps = {
  params: Promise<{ id: string }>;
};

export default async function GroupPage({ params }: GroupPageProps) {
  const { id } = await params;
  const session = await requirePageSession(`/groups/${id}`);
  return (
    <GroupConsole
      key={id}
      groupId={id}
      userEmail={session.user.email}
      userDisplayName={session.user.displayName}
    />
  );
}
