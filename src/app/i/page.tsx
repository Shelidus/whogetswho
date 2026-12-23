import type { Metadata } from 'next';
import { InvitationAcceptance } from '@/components/invitations/invitation-acceptance';

export const metadata: Metadata = {
  title: 'Invitation | MerryMeet',
  description: 'View and accept your MerryMeet invitation.',
};

export default function InvitationPage() {
  return <InvitationAcceptance />;
}
