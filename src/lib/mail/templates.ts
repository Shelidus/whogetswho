import type { OtpPurpose } from '@/lib/auth/crypto';
import type { EmailMessage } from './provider';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildOtpEmail(params: {
  to: string;
  code: string;
  purpose: OtpPurpose;
  expiresInMinutes: number;
}): EmailMessage {
  const action =
    params.purpose === 'create_group'
      ? 'confirm your Secret Santa celebration'
      : 'sign in to Secret Santa Planner';

  const safeCode = escapeHtml(params.code);
  const safeAction = escapeHtml(action);

  const text = [
    `Your verification code to ${action} is: ${params.code}`,
    '',
    `This code expires in ${params.expiresInMinutes} minutes and can only be used once.`,
    'If you did not request this email, you can safely ignore it.',
  ].join('\n');

  const html = [
    '<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#111827">',
    '<h2 style="margin:0 0 12px;font-size:20px">Your verification code</h2>',
    `<p style="margin:0 0 16px;font-size:15px">Use the 6-digit code below to ${safeAction}:</p>`,
    `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:0 0 16px">${safeCode}</p>`,
    `<p style="margin:0 0 8px;font-size:13px;color:#4b5563">Expires in ${params.expiresInMinutes} minutes. Single-use only.</p>`,
    '<p style="margin:0;font-size:13px;color:#6b7280">If you did not request this code, you can ignore this email.</p>',
    '</div>',
  ].join('');

  return {
    to: params.to,
    subject: 'Your Secret Santa Planner verification code',
    text,
    html,
  };
}
