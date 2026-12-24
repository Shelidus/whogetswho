'use client';

import { Gift } from 'lucide-react';
import Link from 'next/link';

export function WizardBrand({ locked }: { locked: boolean }) {
  const content = (
    <>
      <span className="brand-mark" aria-hidden="true">
        <Gift size={20} strokeWidth={2.2} />
      </span>
      <span className="brand-name">
        Merry<span>Meet</span>
      </span>
    </>
  );

  if (locked) {
    return (
      <span
        className="brand-lockup brand-lockup-locked"
        aria-label="MerryMeet home unavailable while completing or showing one-time invitation links"
        aria-disabled="true"
        title="Keep this screen open to copy the one-time invitation links"
      >
        {content}
      </span>
    );
  }

  return (
    <Link className="brand-lockup" href="/" aria-label="MerryMeet — Secret Santa Planner home">
      {content}
    </Link>
  );
}
