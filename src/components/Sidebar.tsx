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
  PenLine,
  RotateCcw,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { SidebarFooter, formatDuration } from './SidebarFooter';

export { formatDuration };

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

export function Sidebar({ active, onNavigate, reviewDueCount }: SidebarProps) {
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

      <div className="sidebar-scroll">
        <div className="nav-section-label">Start</div>
        {renderBtn('today', 'Today', Home)}
        {renderBtn('progress', 'Progress', BarChart3)}

        <div className="nav-section-label">Study</div>
        {renderBtn('topics', 'Topics', Compass)}
        {renderBtn('vocabulary', 'Vocabulary', Layers)}
        {renderBtn('grammar', 'Grammar & Craft', Sparkles)}
        {renderBtn('reading', 'Reading', BookOpen)}
        {renderBtn('writing', 'Writing', PenLine)}
        {renderBtn('speaking', 'Speaking', Mic)}

        <div className="nav-section-label">Personal Space</div>
        {renderBtn('review', 'Review', RotateCcw, reviewDueCount)}
        {renderBtn('collection', 'Collection', BookMarked)}
        {renderBtn('notebook', 'Notebook', NotebookPen)}
        {renderBtn('portfolio', 'Portfolio', FolderOpen)}
      </div>

      <SidebarFooter />
    </aside>
  );
}
