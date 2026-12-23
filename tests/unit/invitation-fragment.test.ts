import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractInviteTokenFromHash,
  INVITE_TOKEN_MAX_LENGTH,
  INVITE_TOKEN_MIN_LENGTH,
  stripInviteFragmentFromUrl,
} from '@/lib/invitations/fragment';

const VALID_TOKEN = 'A'.repeat(43);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('invitation fragment parsing', () => {
  it('extracts a valid base64url token from #<token> and URL-encoded fragments', () => {
    expect(extractInviteTokenFromHash(`#${VALID_TOKEN}`)).toBe(VALID_TOKEN);
    expect(extractInviteTokenFromHash(`#${encodeURIComponent(VALID_TOKEN)}`)).toBe(VALID_TOKEN);
    expect(extractInviteTokenFromHash(`#${'a_b-C9'.repeat(6)}xy`)).toBe('a_b-C9'.repeat(6) + 'xy');
  });

  it('rejects missing, empty, short, long, invalid-character, and malformed fragments', () => {
    expect(extractInviteTokenFromHash('')).toBeNull();
    expect(extractInviteTokenFromHash('#')).toBeNull();
    expect(extractInviteTokenFromHash(`#${'a'.repeat(INVITE_TOKEN_MIN_LENGTH - 1)}`)).toBeNull();
    expect(extractInviteTokenFromHash(`#${'a'.repeat(INVITE_TOKEN_MAX_LENGTH + 1)}`)).toBeNull();
    expect(extractInviteTokenFromHash(`#${VALID_TOKEN}!`)).toBeNull();
    expect(extractInviteTokenFromHash(`#${VALID_TOKEN}/extra`)).toBeNull();
    expect(extractInviteTokenFromHash('#%E0%A4%A')).toBeNull();
    expect(extractInviteTokenFromHash('A'.repeat(43))).toBeNull();
  });

  it('does not accept legacy path-style invitation identifiers', () => {
    expect(extractInviteTokenFromHash(`/i/${VALID_TOKEN}`)).toBeNull();
    expect(extractInviteTokenFromHash(`?token=${VALID_TOKEN}`)).toBeNull();
  });

  it('strips the fragment with replaceState without adding a history entry', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: { pathname: '/i', search: '?utm=1' },
      history: { replaceState },
    });

    stripInviteFragmentFromUrl();

    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/i?utm=1');
  });

  it('is a no-op when no browser window exists', () => {
    vi.stubGlobal('window', undefined);
    expect(() => stripInviteFragmentFromUrl()).not.toThrow();
  });
});
