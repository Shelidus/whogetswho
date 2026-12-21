import type { ReactNode } from 'react';

export function StepHeading({
  children,
  intro,
  id = 'wizard-step-heading',
}: {
  children: ReactNode;
  intro?: ReactNode;
  id?: string;
}) {
  return (
    <>
      <h2 id={id} tabIndex={-1}>
        {children}
      </h2>
      {intro ? <p className="step-intro">{intro}</p> : null}
    </>
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error" role="alert" tabIndex={-1} data-error-focus="true">
      {message}
    </p>
  );
}
