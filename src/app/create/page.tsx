import { WizardShell } from '@/components/wizard/wizard-shell';
import './wizard.css';

export const metadata = {
  title: 'Create a celebration | MerryMeet',
  description: 'Set up your gift exchange with the Secret Santa Planner.',
};

export default function CreatePage() {
  return <WizardShell />;
}
