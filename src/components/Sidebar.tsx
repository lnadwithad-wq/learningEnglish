import React from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpen,
  Compass,
  FolderOpen,
  Home,
  Layers,
  Mic,
  NotebookPen,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useLearner } from '../context/LearnerContext';

export type NavTab =
  | 'today'
  | 'progress'
  | 'topics'
  | 'vocabulary'
  | 'grammar'
  | 'reading'
  | 'writing'
  | 'speaking'
  | 'review'
  | 'collection'
  | 'notebook'
  | 'portfolio';

interface SidebarProps {
  active: NavTab;
  onNavigate: (tab: NavTab) => void;
  reviewDueCount: number;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export function Sidebar({ active, onNavigate, reviewDueCount }: SidebarProps) {
  const { timerRunning, todayTotalSeconds, toggleTimer } = useLearner();

  const renderBtn = (tab: NavTab, label: string, Icon: LucideIcon, badge?: number) => (
    <button
      type="button"
      className={`nav-item ${active === tab ? 'active' : ''}`}
      onClick={() => onNavigate(tab)}
    >
      <Icon size={16} />
      <span>{label}</span>
      {badge !== undefined && badge > 0 && <span className="nav-count">{badge}</span>}
    </button>
  );

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="brand-header">
        <div className="brand-title">Mandy's Class</div>
        <div className="brand-sub">She is learning how to write.</div>
      </div>

      <div className="nav-section-label">Start</div>
      {renderBtn('today', 'Today', Home)}
      {renderBtn('progress', 'My Progress', BarChart3)}

      <div className="nav-section-label">Study</div>
      {renderBtn('topics', 'Topics', Compass)}
      {renderBtn('vocabulary', 'Vocabulary', Layers)}
      {renderBtn('grammar', 'Grammar & Craft', Sparkles)}
      {renderBtn('reading', 'Reading', BookOpen)}
      {renderBtn('writing', 'Writing', PenLine)}
      {renderBtn('speaking', 'Speaking', Mic)}

      <div className="nav-section-label">Personal Space</div>
      {renderBtn('review', 'Review', RotateCcw, reviewDueCount)}
      {renderBtn('collection', 'My Collection', BookMarked)}
      {renderBtn('notebook', 'Notebook', NotebookPen)}
      {renderBtn('portfolio', 'Portfolio', FolderOpen)}

      <div className="sidebar-footer">
        <div className={`timer-pill ${timerRunning ? 'running' : ''}`}>
          <div>
            <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.75 }}>
              Today's study
            </div>
            <strong>{formatDuration(todayTotalSeconds)}</strong>
          </div>
          <button
            type="button"
            onClick={toggleTimer}
            style={{ padding: '6px 9px', borderRadius: 9 }}
            title={timerRunning ? 'Pause study timer' : 'Start study timer'}
          >
            {timerRunning ? <Pause size={14} /> : <Play size={14} />}
          </button>
        </div>
      </div>
    </aside>
  );
}
