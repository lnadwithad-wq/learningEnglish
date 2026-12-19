/**
 * SpacedRepetitionPage.tsx
 *
 * Unified Note Capture & Spaced Repetition Review Schedule (+0, +1, +3, +7, +14, +30).
 *  - On Today: renders the exact clean Notebook "New note" box ("What else I learned today")
 *    so anything you jot down saves straight into Notebook AND enters Daily Review automatically.
 *  - On Review: shows all Notebook notes (plus any legacy spaced items) on the +0/+1/+3/+7/+14/+30 schedule.
 */
import React, { useMemo, useState } from 'react';
import { CalendarArrowUp, Check, Plus, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getLocalDateKey, SR_INTERVALS, type NoteRecord } from '../data/learnerDb';
import { playCorrect } from '../utils/soundEngine';
import { SpeakButton } from '../components/SpeakButton';
import { NoteEditor } from '../components/NoteEditor';

export function daysBetween(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

export function formatDueBadge(
  stageIndex: number,
  nextDueDate: string,
  todayKey: string
): { label: string; cls: string } {
  if (stageIndex >= SR_INTERVALS.length) {
    return { label: 'Completed', cls: 'pill-green' };
  }
  const diff = daysBetween(todayKey, nextDueDate);
  if (diff < 0) return { label: `${Math.abs(diff)}d overdue`, cls: 'pill-rose' };
  if (diff === 0) return { label: 'Due today', cls: 'pill-peach' };
  if (diff === 1) return { label: 'Tomorrow', cls: 'pill-gold' };
  return { label: `In ${diff} days`, cls: '' };
}

export function SpacedReviewCard({
  title,
  body,
  tag,
  variant = 'neutral',
  stageIndex,
  nextDueDate,
  todayKey,
  exiting = false,
  onReview,
  onResetToday,
  onSnooze,
  onDelete,
}: {
  title?: string;
  body: string;
  tag?: string;
  variant?: 'writing' | 'speaking' | 'neutral';
  stageIndex: number;
  nextDueDate: string;
  todayKey: string;
  exiting?: boolean;
  onReview: () => void;
  onResetToday?: () => void;
  onSnooze: () => void;
  onDelete?: () => void;
}) {
  const isDone = stageIndex >= SR_INTERVALS.length;
  const isDue = !isDone && nextDueDate <= todayKey;
  const badge = formatDueBadge(stageIndex, nextDueDate, todayKey);
  const surfaceCls =
    variant === 'speaking'
      ? 'surface-speaking'
      : variant === 'writing'
      ? 'surface-writing'
      : '';

  return (
    <div
      className={`card-flat row-between ${surfaceCls} ${exiting ? 'review-card-exiting' : ''}`}
      style={{
        padding: '14px 16px',
        alignItems: 'flex-start',
      }}
    >
      <div className="stack-xs" style={{ flex: 1, minWidth: 200 }}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 7 }}>
          {tag && <span className="pill">{tag}</span>}
          {title && <strong style={{ fontSize: 14.5 }}>{title}</strong>}
          {!isDue && <span className={`pill ${badge.cls}`}>{badge.label}</span>}
          <SpeakButton text={body} title="Listen" />
        </div>

        <p style={{ fontSize: 14.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{body}</p>
      </div>

      <div className="row" style={{ flexShrink: 0, gap: 6 }}>
        {!isDone && (
          <>
            <button
              type="button"
              className={isDue ? 'primary' : ''}
              style={{ padding: '6px 11px', fontSize: 12.5 }}
              onClick={() => {
                playCorrect();
                onReview();
              }}
            >
              <Check size={14} />
              Reviewed
            </button>
            <button
              type="button"
              style={{ padding: '6px 10px', fontSize: 12.5 }}
              onClick={onSnooze}
              title="Move reminder to tomorrow"
            >
              <CalendarArrowUp size={14} />
              Tomorrow
            </button>
            {onResetToday && stageIndex > 0 && (
              <button
                type="button"
                className="ghost"
                style={{ padding: '6px 9px', fontSize: 12.5 }}
                onClick={onResetToday}
                title="Reset back to today (+0)"
              >
                Reset
              </button>
            )}
          </>
        )}
        {onDelete && (
          <button
            type="button"
            className="ghost"
            style={{ padding: 6 }}
            onClick={onDelete}
            title="Delete item"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Today mode (showFilters = false):
 *   Clean Notebook-style "What else I learned today" card (Title + NoteEditor + "+ Add note")
 *   that saves directly to Notebook and schedules into Daily Review (+0/+1/+3/+7/+14/+30).
 *
 * Review mode (showFilters = true):
 *   Displays all Notebook notes (and any legacy spaced items) across Due today / Upcoming / Completed.
 */
export function SpacedRepetitionPanel({ showFilters = false }: { showFilters?: boolean }) {
  const {
    snapshot,
    upsertNote,
    reviewSpacedItem,
    snoozeSpacedItem,
    removeSpacedItem,
    reviewNote,
    snoozeNote,
    removeNote,
    showToast,
  } = useLearner();

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [filter, setFilter] = useState<'due' | 'upcoming' | 'done'>('due');

  const todayKey = getLocalDateKey();

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !content.trim()) return;
    await upsertNote({
      id: `general:${Date.now()}`,
      scope: 'general',
      title: title.trim() || 'What I learned today',
      content: content.trim() || title.trim(),
    });
    setTitle('');
    setContent('');
    playCorrect();
    showToast('Saved to Notebook & Spaced Repetition');
  };

  // Today page: clean Notebook-style New Note box right below Continue Learning
  if (!showFilters) {
    return (
      <section className="card stack-sm">
        <div className="eyebrow">What else I learned today</div>
        <form className="stack-sm" onSubmit={handleAddNote}>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g., In the same vein, Concession vs. Condition, Speaking phrases)..."
          />
          <NoteEditor
            rows={3}
            value={content}
            onChange={setContent}
            placeholder="Write your explanation, comparison, pronunciation cue, or example sentences..."
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="submit"
              className="primary"
              disabled={!title.trim() && !content.trim()}
            >
              <Plus size={14} />
              Add note
            </button>
          </div>
        </form>
      </section>
    );
  }

  // Review page -> Notes schedule
  const nonLinkedNotes = useMemo(
    () => snapshot.notes.filter((n) => !n.linkedSpacedId && n.content.trim().length > 0),
    [snapshot.notes]
  );

  const matchFilter = (stageIndex: number, dueDate: string) => {
    const isDone = stageIndex >= SR_INTERVALS.length;
    if (filter === 'done') return isDone;
    if (filter === 'due') return !isDone && dueDate <= todayKey;
    return !isDone && dueDate > todayKey;
  };

  const filteredSpaced = snapshot.spacedItems.filter((it) =>
    matchFilter(it.stageIndex, it.nextDueDate)
  );
  const filteredNotes = nonLinkedNotes.filter((n: NoteRecord) =>
    matchFilter(n.reviewStageIndex ?? 0, n.nextReviewDate ?? todayKey)
  );

  return (
    <section className="card stack-md">
      <div className="row-between">
        <div className="eyebrow">Notes spaced repetition</div>
        <div className="segmented">
          <button
            type="button"
            className={filter === 'due' ? 'active' : ''}
            onClick={() => setFilter('due')}
          >
            Due today
          </button>
          <button
            type="button"
            className={filter === 'upcoming' ? 'active' : ''}
            onClick={() => setFilter('upcoming')}
          >
            Upcoming
          </button>
          <button
            type="button"
            className={filter === 'done' ? 'active' : ''}
            onClick={() => setFilter('done')}
          >
            Completed
          </button>
        </div>
      </div>

      {filteredSpaced.length === 0 && filteredNotes.length === 0 ? (
        <p className="muted" style={{ fontSize: 14 }}>
          {filter === 'due'
            ? 'No notes due today.'
            : filter === 'upcoming'
            ? 'Nothing scheduled ahead yet.'
            : 'No notes have completed the full 30-day cycle yet.'}
        </p>
      ) : (
        <div className="stack-sm">
          {filteredNotes.map((note) => (
            <SpacedReviewCard
              key={note.id}
              tag={note.scope}
              variant={
                note.scope === 'speaking'
                  ? 'speaking'
                  : note.scope === 'general' || note.scope === 'learned'
                  ? 'neutral'
                  : 'writing'
              }
              title={note.title}
              body={note.content}
              stageIndex={note.reviewStageIndex ?? 0}
              nextDueDate={note.nextReviewDate ?? todayKey}
              todayKey={todayKey}
              onReview={() => reviewNote(note.id)}
              onSnooze={() => snoozeNote(note.id)}
              onDelete={() => removeNote(note.id)}
            />
          ))}
          {filteredSpaced.map((item) => (
            <SpacedReviewCard
              key={item.id}
              tag="note"
              body={item.text}
              stageIndex={item.stageIndex}
              nextDueDate={item.nextDueDate}
              todayKey={todayKey}
              onReview={() => reviewSpacedItem(item.id)}
              onSnooze={() => snoozeSpacedItem(item.id)}
              onDelete={() => removeSpacedItem(item.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
