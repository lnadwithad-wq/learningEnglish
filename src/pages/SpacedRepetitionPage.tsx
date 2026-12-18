/**
 * SpacedRepetitionPage.tsx
 *
 * Reusable Spaced Repetition widget (+1d, +3d, +7d, +14d, +30d) embedded directly
 * inside Today (below Continue learning) and Review — zero navigation friction.
 */
import React, { useMemo, useState } from 'react';
import { CalendarArrowUp, Check, Plus, Trash2 } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getLocalDateKey, SR_INTERVALS, type SpacedItem } from '../data/learnerDb';

function daysBetween(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map(Number);
  const [y2, m2, d2] = toKey.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

function formatDueBadge(item: SpacedItem, todayKey: string): { label: string; cls: string } {
  if (item.stageIndex >= SR_INTERVALS.length) {
    return { label: 'Completed', cls: 'pill-green' };
  }
  const diff = daysBetween(todayKey, item.nextDueDate);
  if (diff < 0) return { label: `${Math.abs(diff)}d overdue`, cls: 'pill-rose' };
  if (diff === 0) return { label: 'Due today', cls: 'pill-peach' };
  if (diff === 1) return { label: 'Tomorrow', cls: 'pill-gold' };
  return { label: `In ${diff} days`, cls: '' };
}

export function SpacedItemBar({
  item,
  todayKey,
  onReview,
  onSnooze,
  onDelete,
  compact = false,
}: {
  item: SpacedItem;
  todayKey: string;
  onReview: (id: string) => void;
  onSnooze: (id: string) => void;
  onDelete?: (id: string) => void;
  compact?: boolean;
}) {
  const isDone = item.stageIndex >= SR_INTERVALS.length;
  const isDue = !isDone && item.nextDueDate <= todayKey;
  const badge = formatDueBadge(item, todayKey);

  return (
    <div
      className="card-flat row-between"
      style={{
        padding: compact ? '10px 14px' : '13px 16px',
        background: isDue ? 'rgba(255, 250, 244, 0.96)' : 'rgba(255, 255, 255, 0.82)',
        borderColor: isDue ? 'rgba(154, 102, 102, 0.35)' : undefined,
      }}
    >
      <div className="stack-sm" style={{ gap: 5, flex: 1, minWidth: 200 }}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ fontSize: 14.5 }}>{item.text}</strong>
          <span className={`pill ${badge.cls}`}>{badge.label}</span>
        </div>

        <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
          {SR_INTERVALS.map((days, idx) => {
            const done = idx < item.stageIndex;
            const current = idx === item.stageIndex;
            return (
              <span
                key={days}
                className={`pill ${done ? 'pill-green' : current ? 'pill-peach' : ''}`}
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  opacity: !done && !current ? 0.5 : 1,
                }}
              >
                +{days}d
              </span>
            );
          })}
        </div>
      </div>

      <div className="row" style={{ flexShrink: 0, gap: 6 }}>
        {!isDone && (
          <>
            <button
              type="button"
              className={isDue ? 'primary' : ''}
              style={{ padding: '6px 11px', fontSize: 12.5 }}
              onClick={() => onReview(item.id)}
            >
              <Check size={14} />
              Reviewed
            </button>
            <button
              type="button"
              style={{ padding: '6px 10px', fontSize: 12.5 }}
              onClick={() => onSnooze(item.id)}
              title="Move reminder to tomorrow"
            >
              <CalendarArrowUp size={14} />
              Tomorrow
            </button>
          </>
        )}
        {onDelete && (
          <button
            type="button"
            className="ghost"
            style={{ padding: 6 }}
            onClick={() => onDelete(item.id)}
            title="Delete item"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

export function SpacedRepetitionPanel({
  showFilters = false,
}: {
  showFilters?: boolean;
}) {
  const { snapshot, createSpacedItem, reviewSpacedItem, snoozeSpacedItem, removeSpacedItem } =
    useLearner();
  const [input, setInput] = useState('');
  const [showUpcoming, setShowUpcoming] = useState(showFilters);
  const [filter, setFilter] = useState<'all' | 'due' | 'upcoming' | 'done'>('all');

  const todayKey = getLocalDateKey();

  const dueItems = useMemo(
    () =>
      snapshot.spacedItems.filter(
        (it) => it.stageIndex < SR_INTERVALS.length && it.nextDueDate <= todayKey
      ),
    [snapshot.spacedItems, todayKey]
  );

  const upcomingItems = useMemo(
    () =>
      snapshot.spacedItems.filter(
        (it) => it.stageIndex < SR_INTERVALS.length && it.nextDueDate > todayKey
      ),
    [snapshot.spacedItems, todayKey]
  );

  const doneItems = useMemo(
    () => snapshot.spacedItems.filter((it) => it.stageIndex >= SR_INTERVALS.length),
    [snapshot.spacedItems]
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    await createSpacedItem(input);
    setInput('');
    if (!showFilters) setShowUpcoming(true);
  };

  return (
    <section className="card stack-md">
      <div className="row-between">
        <div className="eyebrow">Spaced repetition</div>
        {showFilters ? (
          <div className="segmented">
            <button type="button" className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
              All
            </button>
            <button type="button" className={filter === 'due' ? 'active' : ''} onClick={() => setFilter('due')}>
              Due today
            </button>
            <button type="button" className={filter === 'upcoming' ? 'active' : ''} onClick={() => setFilter('upcoming')}>
              Upcoming
            </button>
            <button type="button" className={filter === 'done' ? 'active' : ''} onClick={() => setFilter('done')}>
              Completed
            </button>
          </div>
        ) : (
          upcomingItems.length + doneItems.length > 0 && (
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 12.5, padding: '4px 9px' }}
              onClick={() => setShowUpcoming((v) => !v)}
            >
              {showUpcoming ? 'Hide scheduled' : `Scheduled (${upcomingItems.length})`}
            </button>
          )
        )}
      </div>

      {/* Zero-friction quick-add bar */}
      <form className="row" onSubmit={handleAdd} style={{ gap: 8 }}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Log what you learned today (e.g., Writing Topic 1, Speaking 6-10)..."
          style={{ flex: 1 }}
        />
        <button type="submit" className="primary" disabled={!input.trim()}>
          <Plus size={15} />
          Add
        </button>
      </form>

      {/* Due Today */}
      {(!showFilters || filter === 'all' || filter === 'due') && dueItems.length > 0 && (
        <div className="stack-sm">
          {dueItems.map((item) => (
            <SpacedItemBar
              key={item.id}
              item={item}
              todayKey={todayKey}
              onReview={reviewSpacedItem}
              onSnooze={snoozeSpacedItem}
              onDelete={removeSpacedItem}
              compact={!showFilters}
            />
          ))}
        </div>
      )}

      {/* Upcoming */}
      {((showFilters && (filter === 'all' || filter === 'upcoming')) ||
        (!showFilters && showUpcoming)) &&
        upcomingItems.length > 0 && (
          <div className="stack-sm">
            {dueItems.length > 0 && <div className="eyebrow">Upcoming</div>}
            {upcomingItems.map((item) => (
              <SpacedItemBar
                key={item.id}
                item={item}
                todayKey={todayKey}
                onReview={reviewSpacedItem}
                onSnooze={snoozeSpacedItem}
                onDelete={removeSpacedItem}
                compact={!showFilters}
              />
            ))}
          </div>
        )}

      {/* Completed */}
      {showFilters && (filter === 'all' || filter === 'done') && doneItems.length > 0 && (
        <div className="stack-sm">
          <div className="eyebrow">Completed</div>
          {doneItems.map((item) => (
            <SpacedItemBar
              key={item.id}
              item={item}
              todayKey={todayKey}
              onReview={reviewSpacedItem}
              onSnooze={snoozeSpacedItem}
              onDelete={removeSpacedItem}
            />
          ))}
        </div>
      )}
    </section>
  );
}
