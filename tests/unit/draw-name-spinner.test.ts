import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildNameMeterReel,
  DrawNameSpinner,
  NAME_METER_DURATION_MS,
  NAME_METER_ROW_HEIGHT_PX,
} from '@/components/invitations/draw-name-spinner';
import { assignmentRevealResponseSchema } from '@/lib/validation/schemas';

describe('DrawNameSpinner and reveal reel contract', () => {
  it('places the server-assigned recipient at targetIndex with surrounding decoy rows', () => {
    const { items, targetIndex } = buildNameMeterReel('Jordan', ['Alex', 'Maya', 'Jordan']);

    expect(targetIndex).toBeGreaterThan(10);
    expect(items[targetIndex]).toBe('Jordan');
    expect(items.length).toBe(targetIndex + 2);
    expect(items[targetIndex - 1]).not.toBe('Jordan');
    expect(items[targetIndex + 1]).not.toBe('Jordan');
  });

  it('falls back safely when reelNames is omitted or empty without inventing other identities', () => {
    const { items, targetIndex } = buildNameMeterReel('Jordan', []);
    expect(items[targetIndex]).toBe('Jordan');
    expect(new Set(items)).toEqual(new Set(['Jordan']));
  });

  it('renders an accessible status wrapper and hides intermediate decoy track from screen readers', () => {
    const html = renderToStaticMarkup(
      createElement(DrawNameSpinner, {
        recipientName: 'Jordan',
        reelNames: ['Alex', 'Maya', 'Jordan'],
        onComplete: () => {},
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Drawing your Secret Santa match');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('name-meter-item is-target">Jordan</li>');
    expect(html).toContain('transition-duration:0ms');
    expect(NAME_METER_DURATION_MS).toBe(3200);
    expect(NAME_METER_ROW_HEIGHT_PX).toBe(56);
  });

  it('accepts optional reelNames on assignmentRevealResponseSchema without exposing IDs or emails', () => {
    const parsed = assignmentRevealResponseSchema.parse({
      revealedAt: '2026-12-25T12:00:00.000Z',
      recipient: {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Jordan',
        wishlist: {
          participantId: '22222222-2222-4222-8222-222222222222',
          participantName: 'Jordan',
          title: 'My wish list',
          updatedAt: '2026-12-25T12:00:00.000Z',
          items: [],
        },
      },
      reelNames: ['Maya', 'Alex', 'Jordan'],
    });

    expect(parsed.reelNames).toEqual(['Maya', 'Alex', 'Jordan']);
  });
});
