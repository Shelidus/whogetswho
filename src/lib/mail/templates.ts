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

/** Prevents header injection and keeps subjects on a single line. */
function sanitizeSubject(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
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

export function buildInviteEmail(params: {
  to: string;
  participantName: string;
  groupTitle: string;
  occasion: string;
  eventDate: string | null;
  inviteUrl: string;
}): EmailMessage {
  const safeName = escapeHtml(params.participantName);
  const safeTitle = escapeHtml(params.groupTitle);
  const safeOccasion = escapeHtml(params.occasion);
  const safeDate = params.eventDate ? escapeHtml(params.eventDate) : null;
  const safeUrl = escapeHtml(params.inviteUrl);

  const textLines = [
    `Hi ${params.participantName},`,
    '',
    `You've been invited to join "${params.groupTitle}" for ${params.occasion}${
      params.eventDate ? ` on ${params.eventDate}` : ''
    }.`,
    '',
    'Open your private invitation link:',
    params.inviteUrl,
    '',
    'This link is personal to you. Anyone with the link can open your invitation, so keep it private.',
    'If you were not expecting this invitation, you can ignore this email.',
  ];

  const html = [
    '<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111827">',
    `<p style="margin:0 0 16px;font-size:15px">Hi ${safeName},</p>`,
    `<h2 style="margin:0 0 12px;font-size:20px">You're invited to ${safeTitle}</h2>`,
    `<p style="margin:0 0 16px;font-size:15px">Occasion: ${safeOccasion}${safeDate ? ` &middot; Date: ${safeDate}` : ''}</p>`,
    `<p style="margin:0 0 20px;font-size:15px"><a href="${safeUrl}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#143a2f;color:#ffffff;text-decoration:none;font-weight:600">Open your invitation</a></p>`,
    '<p style="margin:0 0 8px;font-size:13px;color:#4b5563">This link is personal to you. Anyone with the link can open your invitation, so keep it private.</p>',
    '<p style="margin:0;font-size:13px;color:#6b7280">If you were not expecting this invitation, you can ignore this email.</p>',
    '</div>',
  ].join('');

  const safeSubject = sanitizeSubject(
    `You're invited to ${params.groupTitle.replace(/[\u0000-\u001f\u007f]+/g, ' ')}`,
  );

  return {
    to: params.to,
    subject: safeSubject || 'You are invited to a gift exchange',
    text: textLines.join('\n'),
    html,
  };
}
