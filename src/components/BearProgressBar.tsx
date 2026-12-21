/**
 * BearProgressBar.tsx
 *
 * Cute, box-free running-bear progress bar for non-blocking Gemini AI grading:
 *  - Writing grader: soft sage-green fill trailing behind the running 🐻
 *  - Speaking grader: soft blush-pink fill trailing behind the running 🐻
 *  - Placed both at the bottom of active Check All sections AND floating cleanly
 *    above Today's Study in every sidebar (Main, Writing Unit, Speaking).
 */
import React from 'react';

export interface BearProgressBarProps {
  kind: 'writing' | 'speaking';
  progress: number; // 0..100
  label?: string;
  done?: boolean;
  compact?: boolean;
}

export function BearProgressBar({
  kind,
  progress,
  label,
  done = false,
  compact = false,
}: BearProgressBarProps) {
  const pct = Math.max(8, Math.min(100, Math.round(progress)));

  return (
    <div
      className={`bear-progress-wrap ${compact ? 'compact' : ''}`}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label || (kind === 'writing' ? 'Grading writing' : 'Grading speaking')}
    >
      <div className="bear-track-stage">
        <div className={`bear-track ${kind}`}>
          <div
            className={`bear-fill ${kind}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span
          className={`bear-runner ${done ? 'done' : ''}`}
          style={{ left: `${pct}%` }}
          aria-hidden="true"
        >
          🐻
        </span>
      </div>
      {label && (
        <div className="bear-caption">
          <span>{done ? `${label} ✨` : label}</span>
        </div>
      )}
    </div>
  );
}
