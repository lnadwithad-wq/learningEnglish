import React from 'react';
import {
  AlertCircle,
  BarChart3,
  BookMarked,
  Compass,
  FlaskConical,
  FolderOpen,
  Home,
  Layers,
  MessageCircle,
  Mic,
  NotebookPen,
  RotateCcw,
  ShieldCheck,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import { SidebarFooter, formatDuration } from './SidebarFooter';

export { formatDuration };

export type NavTab =
  | 'today'
  | 'progress'
  | 'speaking_p1'
  | 'speaking_p2'
  | 'everyday_spoken'
  | 'speaking_inventory'
  | 'topics'
  | 'writing_inventory'
  | 'review'
  | 'collection'
  | 'notebook'
  | 'portfolio'
  | 'error_log'
  | 'lab_2027'
  | 'speaking_study_2027'
  | 'studio_2027'
  | 'examiner_2027';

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
        <div className="brand-sub">She is learning English.</div>
      </div>

      <div className="sidebar-scroll">
        <div className="nav-section-label">Start</div>
        {renderBtn('today', 'Today', Home)}
        {renderBtn('progress', 'Progress', BarChart3)}

        <div className="nav-section-label">Speaking</div>
        {renderBtn('speaking_p1', 'Speaking Part 1', Mic)}
        {renderBtn('speaking_p2', 'Speaking Part 2', Mic)}
        {renderBtn('everyday_spoken', 'Everyday Spoken', MessageCircle)}
        {renderBtn('speaking_inventory', 'Inventory', Layers)}

        <div className="nav-section-label">Writing</div>
        {renderBtn('topics', 'Topics', Compass)}
        {renderBtn('writing_inventory', 'Inventory', Layers)}

        <div className="nav-section-label">Personal Space</div>
        {renderBtn('review', 'Review', RotateCcw, reviewDueCount)}
        {renderBtn('collection', 'Collection', BookMarked)}
        {renderBtn('notebook', 'Notebook', NotebookPen)}
        {renderBtn('portfolio', 'Portfolio', FolderOpen)}
        {renderBtn('error_log', 'Error Log', AlertCircle)}

        <div className="nav-section-label">2027 Lab</div>
        {renderBtn('lab_2027', 'Card Studio', FlaskConical)}
        {renderBtn('speaking_study_2027', 'Speaking Study', Mic)}
        {renderBtn('studio_2027', 'Content Studio', Wand2)}
        {renderBtn('examiner_2027', 'Examiner & Azure', ShieldCheck)}
      </div>

      <SidebarFooter />
    </aside>
  );
}
