/**
 * PinkBattery.tsx
 *
 * Minimal soft sage-green segmented rectangle progress bar (no % text, no nub)
 * for Unit sidebar sections. Fills smoothly in 4 milestone segments matching
 * the soft green accent in the bottom-left background.
 */
import React from 'react';

interface PinkBatteryProps {
  /** Progress ratio between 0 and 1 */
  ratio: number;
  /** Optional tooltip for accessibility */
  title?: string;
}

export function PinkBattery({ ratio, title }: PinkBatteryProps) {
  const clamped = Math.max(0, Math.min(1, ratio));
  // 4 milestone segments: only reaches 4/4 when genuinely 100% complete (>= 0.999)
  const filledSegments =
    clamped >= 0.999
      ? 4
      : clamped >= 0.68
      ? 3
      : clamped >= 0.36
      ? 2
      : clamped > 0
      ? 1
      : 0;

  return (
    <span
      className={`pink-battery ${filledSegments === 4 ? 'full' : ''}`}
      title={title}
      aria-label={title || `Progress ${filledSegments} of 4`}
    >
      <span className="pink-battery-body">
        {[0, 1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={`pink-battery-seg ${idx < filledSegments ? 'filled' : ''}`}
          />
        ))}
      </span>
    </span>
  );
}
