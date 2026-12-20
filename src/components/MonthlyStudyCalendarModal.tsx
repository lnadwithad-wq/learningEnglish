/**
 * MonthlyStudyCalendarModal.tsx
 *
 * Cute, cozy monthly study calendar pop-up for Mandy's Study Tracker:
 *  - Soft blush-cream glass modal with month navigation (< Month Year >)
 *  - Monthly summary strip (Total studied, Active days, Daily goals met)
 *  - 7-column Mon–Sun calendar where studied days glow blush-peach and goal-met
 *    days bloom soft sage-green with a tiny checkmark
 *  - Click any day to inspect exact study time & optionally log offline +15m/+30m
 */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getLocalDateKey } from '../data/learnerDb';
import { formatDuration } from './Sidebar';

interface MonthlyStudyCalendarModalProps {
  open: boolean;
  onClose: () => void;
}

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatShortTime(minutes: number): string {
  if (minutes <= 0) return '';
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}

export function MonthlyStudyCalendarModal({ open, onClose }: MonthlyStudyCalendarModalProps) {
  const { snapshot, todayTotalSeconds, logManualMinutes } = useLearner();

  const now = new Date();
  const todayKey = getLocalDateKey(now);

  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth()); // 0..11
  const [selectedKey, setSelectedKey] = useState<string>(todayKey);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const monthLabel = useMemo(() => {
    return new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  }, [viewYear, viewMonth]);

  const calendarData = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: Array<
      | { empty: true; key: string }
      | {
          empty: false;
          key: string;
          dayNum: number;
          weekday: number;
          actualSec: number;
          actualMin: number;
          plannedMin: number;
          met: boolean;
          isToday: boolean;
          isFuture: boolean;
        }
    > = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push({ empty: true, key: `pad-${i}` });
    }

    let totalSeconds = 0;
    let activeDays = 0;
    let goalsMet = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(viewYear, viewMonth, d);
      const dk = getLocalDateKey(dt);
      const weekday = dt.getDay();
      const log = snapshot.studyLogs[dk];
      const isToday = dk === todayKey;
      const isFuture = dk > todayKey;
      const actualSec = isToday ? todayTotalSeconds : log?.secondsStudied ?? 0;
      const actualMin = Math.round(actualSec / 60);
      const plannedMin = log?.plannedMinutes ?? snapshot.weeklyPlan[weekday] ?? 60;
      const met = !isFuture && (plannedMin > 0 ? actualMin >= plannedMin : actualMin > 0);

      if (actualSec > 0) {
        totalSeconds += actualSec;
        if (actualMin >= 1) activeDays += 1;
      }
      if (met) goalsMet += 1;

      cells.push({
        empty: false,
        key: dk,
        dayNum: d,
        weekday,
        actualSec,
        actualMin,
        plannedMin,
        met,
        isToday,
        isFuture,
      });
    }

    return { cells, totalSeconds, activeDays, goalsMet };
  }, [viewYear, viewMonth, snapshot.studyLogs, snapshot.weeklyPlan, todayKey, todayTotalSeconds]);

  const selectedCell = useMemo(() => {
    for (const c of calendarData.cells) {
      if (!c.empty && c.key === selectedKey) return c;
    }
    // Fallback to today if in view, otherwise first day of viewed month
    const todayInView = calendarData.cells.find((c) => !c.empty && c.isToday);
    if (todayInView && !todayInView.empty) return todayInView;
    const first = calendarData.cells.find((c) => !c.empty);
    return first && !first.empty ? first : null;
  }, [calendarData.cells, selectedKey]);

  if (!open) return null;

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedKey(todayKey);
  };

  return createPortal(
    <div
      className="calendar-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Monthly study calendar"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="calendar-modal">
        {/* Header */}
        <div className="row-between" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 9 }}>
            <span className="cal-header-badge" aria-hidden="true">
              <CalendarDays size={16} />
            </span>
            <div>
              <div className="eyebrow" style={{ fontSize: 10 }}>
                Study Calendar
              </div>
              <h2 style={{ fontSize: 19, marginTop: 1 }}>{monthLabel}</h2>
            </div>
          </div>

          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="ghost"
              style={{ padding: '5px 8px' }}
              onClick={goPrevMonth}
              aria-label="Previous month"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="ghost"
              style={{ padding: '5px 10px', fontSize: 12.5 }}
              onClick={goToday}
            >
              Today
            </button>
            <button
              type="button"
              className="ghost"
              style={{ padding: '5px 8px' }}
              onClick={goNextMonth}
              aria-label="Next month"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              className="ghost"
              style={{ padding: '5px 7px', marginLeft: 4 }}
              onClick={onClose}
              aria-label="Close calendar"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Cute 3-pill monthly summary strip */}
        <div className="cal-summary-strip">
          <div className="cal-stat-pill">
            <span className="eyebrow" style={{ fontSize: 9.5 }}>
              Total studied
            </span>
            <strong>{formatDuration(calendarData.totalSeconds)}</strong>
          </div>
          <div className="cal-stat-pill">
            <span className="eyebrow" style={{ fontSize: 9.5 }}>
              Days studied
            </span>
            <strong>
              {calendarData.activeDays} {calendarData.activeDays === 1 ? 'day' : 'days'}
            </strong>
          </div>
          <div className="cal-stat-pill met">
            <span className="eyebrow" style={{ fontSize: 9.5 }}>
              Goals reached
            </span>
            <strong>{calendarData.goalsMet} ✓</strong>
          </div>
        </div>

        {/* Weekday labels */}
        <div className="cal-grid">
          {WEEKDAY_HEADERS.map((wd) => (
            <div key={wd} className="cal-weekday">
              {wd}
            </div>
          ))}

          {calendarData.cells.map((cell) => {
            if (cell.empty) {
              return <div key={cell.key} className="cal-day empty" aria-hidden="true" />;
            }

            const isSelected = selectedCell?.key === cell.key;
            const stateCls = cell.met
              ? 'met'
              : cell.actualMin >= 1
              ? 'partial'
              : cell.isFuture
              ? 'future'
              : '';

            return (
              <button
                key={cell.key}
                type="button"
                className={`cal-day ${stateCls} ${cell.isToday ? 'today' : ''} ${
                  isSelected ? 'selected' : ''
                }`}
                onClick={() => setSelectedKey(cell.key)}
                title={`${cell.key}: ${cell.actualMin}m / ${cell.plannedMin}m planned`}
              >
                <span className="cal-day-num">{cell.dayNum}</span>
                {cell.met && (
                  <span className="cal-day-check" aria-hidden="true">
                    <Check size={9} strokeWidth={3} />
                  </span>
                )}
                <span className="cal-day-time">
                  {cell.actualMin > 0 ? formatShortTime(cell.actualMin) : cell.isToday ? '0m' : ''}
                </span>
              </button>
            );
          })}
        </div>

        {/* Cozy selected-day detail footer */}
        {selectedCell && (
          <div className="cal-day-detail">
            <div>
              <strong style={{ fontSize: 14 }}>
                {new Date(
                  Number(selectedCell.key.slice(0, 4)),
                  Number(selectedCell.key.slice(5, 7)) - 1,
                  Number(selectedCell.key.slice(8, 10))
                ).toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })}
              </strong>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                Studied <strong>{formatDuration(selectedCell.actualSec)}</strong> /{' '}
                {(selectedCell.plannedMin / 60).toFixed(1)}h planned
                {selectedCell.met ? ' — Goal reached!' : ''}
              </div>
            </div>

            {!selectedCell.isFuture && (
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => logManualMinutes(15, selectedCell.key)}
                >
                  <Plus size={12} /> 15m
                </button>
                <button
                  type="button"
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => logManualMinutes(30, selectedCell.key)}
                >
                  <Plus size={12} /> 30m
                </button>
              </div>
            )}
          </div>
        )}

        {/* Mini color legend */}
        <div className="cal-legend">
          <span>
            <i className="cal-dot met" /> Goal met
          </span>
          <span>
            <i className="cal-dot partial" /> Studied
          </span>
          <span>
            <i className="cal-dot today" /> Today
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
