'use client';

import { Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export const NAME_METER_ROW_HEIGHT_PX = 56;
export const NAME_METER_DURATION_MS = 3200;
const REEL_LEAD_ITEMS = 22;

export function buildNameMeterReel(
  recipientName: string,
  reelNames?: readonly string[],
): { items: string[]; targetIndex: number } {
  const sanitizedPool = (reelNames ?? [])
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const pool = sanitizedPool.length > 0 ? sanitizedPool : [recipientName];
  const items: string[] = [];

  for (let i = 0; i < REEL_LEAD_ITEMS; i += 1) {
    let candidate = pool[i % pool.length]!;
    if (i === REEL_LEAD_ITEMS - 1 && pool.length > 1 && candidate === recipientName) {
      candidate = pool[(i + 1) % pool.length]!;
    }
    items.push(candidate);
  }

  const targetIndex = items.length;
  items.push(recipientName);

  const trailing = pool.find((name) => name !== recipientName) ?? pool[0]!;
  items.push(trailing);

  return { items, targetIndex };
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function DrawNameSpinner({
  recipientName,
  reelNames,
  onComplete,
}: {
  recipientName: string;
  reelNames?: readonly string[];
  onComplete: () => void;
}) {
  const [spinning, setSpinning] = useState(false);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const { items, targetIndex } = useMemo(
    () => buildNameMeterReel(recipientName, reelNames),
    [recipientName, reelNames],
  );

  // Center row is row index 1 in the 3-row viewport.
  const finalOffsetPx = (targetIndex - 1) * NAME_METER_ROW_HEIGHT_PX;

  useEffect(() => {
    completedRef.current = false;

    const finishOnce = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      onCompleteRef.current();
    };

    if (prefersReducedMotion()) {
      const immediateTimer = window.setTimeout(finishOnce, 0);
      return () => window.clearTimeout(immediateTimer);
    }

    const frameId = window.requestAnimationFrame(() => {
      setSpinning(true);
    });
    const fallbackTimer = window.setTimeout(finishOnce, NAME_METER_DURATION_MS + 250);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(fallbackTimer);
    };
  }, [recipientName, finalOffsetPx]);

  return (
    <div
      className="invite-reveal-box name-meter-card"
      role="status"
      aria-live="polite"
      data-testid="draw-name-spinner"
    >
      <div className="name-meter-header">
        <Sparkles size={16} aria-hidden="true" />
        <span>Drawing your Secret Santa match…</span>
      </div>

      <div className="name-meter-viewport" aria-hidden="true">
        <div className="name-meter-highlight" />
        <ul
          className="name-meter-track"
          style={{
            transform: `translate3d(0, -${spinning ? finalOffsetPx : 0}px, 0)`,
            transitionDuration: spinning ? `${NAME_METER_DURATION_MS}ms` : '0ms',
          }}
          onTransitionEnd={(event) => {
            if (event.target !== event.currentTarget) return;
            if (!completedRef.current) {
              completedRef.current = true;
              onCompleteRef.current();
            }
          }}
        >
          {items.map((name, index) => (
            <li
              key={`${index}-${name}`}
              className={`name-meter-item${index === targetIndex ? ' is-target' : ''}`}
            >
              {name}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
