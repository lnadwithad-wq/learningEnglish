/**
 * SidebarFooter.tsx
 *
 * Shared bottom-left footer pinned in BOTH the main Sidebar and UnitWorkspace sidebar:
 *  - Today's study live timer (Play / Pause)
 *  - Global UI & celebration sound toggle (Sound on / Muted)
 */
import React from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { BearProgressBar } from './BearProgressBar';

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export function SidebarFooter() {
  const {
    timerRunning,
    todayTotalSeconds,
    toggleTimer,
    soundEnabled,
    toggleSound,
    activeGradingJobs,
  } = useLearner();

  return (
    <div className="sidebar-footer">
      {activeGradingJobs.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          {activeGradingJobs.map((job) => (
            <BearProgressBar
              key={job.id}
              kind={job.kind}
              progress={job.progress}
              label={job.label}
              done={job.done}
              compact
            />
          ))}
        </div>
      )}
      <div className={`timer-pill ${timerRunning ? 'running' : ''}`}>
        <div>
          <div
            style={{
              fontSize: 10.5,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              opacity: 0.75,
            }}
          >
            Today's study
          </div>
          <strong>{formatDuration(todayTotalSeconds)}</strong>
        </div>
        <div className="row" style={{ gap: 5 }}>
          <button
            type="button"
            className="ghost"
            onClick={toggleSound}
            style={{
              padding: '6px 7px',
              borderRadius: 9,
              color: soundEnabled ? 'var(--espresso)' : 'var(--muted)',
              background: soundEnabled ? 'rgba(62, 39, 35, 0.05)' : 'transparent',
            }}
            title={soundEnabled ? 'Mute sound effects' : 'Turn sound effects on'}
            aria-label={soundEnabled ? 'Mute sound effects' : 'Turn sound effects on'}
          >
            {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
          <button
            type="button"
            onClick={toggleTimer}
            style={{ padding: '6px 9px', borderRadius: 9 }}
            title={timerRunning ? 'Pause study timer' : 'Start study timer'}
            aria-label={timerRunning ? 'Pause study timer' : 'Start study timer'}
          >
            {timerRunning ? <Pause size={14} /> : <Play size={14} />}
          </button>
        </div>
      </div>
    </div>
  );
}
