/**
 * ProgressPage.tsx
 *
 * Built specifically around Mandy's Slide 2/7 mockup:
 *  1. Raw learned counts (NOT percentages): words, paragraphs/essays, grammar points,
 *     rewrites, speaking recordings, units completed, plus 5-stage mastery ladder counts.
 *  2. 6-Axis Hexagon Radar Chart (% accuracy across exercise types).
 *  3. Study Streak + Today's Study Track Bar + Weekly Plan vs. Actual Chart (with tick/no).
 *  4. Portable JSON Backup & Restore (keeps learner data safe separately from curriculum).
 */
import React, { useMemo, useRef, useState } from 'react';
import { Check, Download, Flame, Pause, Play, Plus, Upload } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getLocalDateKey, MASTERY_LABELS, type AttemptKind, type MasteryStage } from '../data/learnerDb';
import type { TopicMeta } from '../types/curriculum';
import { formatDuration } from '../components/Sidebar';

function getCurrentWeekDates(): Array<{ dateKey: string; weekday: number; label: string; isToday: boolean }> {
  const today = new Date();
  const todayKey = getLocalDateKey(today);
  // Start week on Monday
  const day = today.getDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMon);

  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return labels.map((label, idx) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + idx);
    const dk = getLocalDateKey(d);
    return {
      dateKey: dk,
      weekday: d.getDay(),
      label,
      isToday: dk === todayKey,
    };
  });
}

function computeStreak(studyLogs: Record<string, { secondsStudied: number }>): number {
  let streak = 0;
  const d = new Date();
  for (let i = 0; i < 365; i++) {
    const key = getLocalDateKey(d);
    const sec = studyLogs[key]?.secondsStudied ?? 0;
    if (sec >= 60) {
      streak++;
    } else if (i > 0) {
      // If today is still 0, don't break yesterday's active streak yet; break on first prior missed day
      break;
    }
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function HexagonRadar({
  axes,
  fillColor = 'rgba(103, 153, 108, 0.30)',
}: {
  axes: Array<{ label: string; pct: number; total: number }>;
  fillColor?: string;
}) {
  const cx = 170;
  const cy = 155;
  const radius = 98;
  const count = axes.length;

  const pointAt = (idx: number, r: number) => {
    const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)] as const;
  };

  const rings = [0.25, 0.5, 0.75, 1];
  const dataPoints = axes
    .map((ax, idx) => {
      const r = Math.max(0.08, ax.pct / 100) * radius;
      const [x, y] = pointAt(idx, r);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 340 315" style={{ width: '100%', maxWidth: 360, height: 'auto', display: 'block', margin: '0 auto' }}>
      {/* Concentric hexagon guide rings */}
      {rings.map((ratio) => {
        const pts = axes
          .map((_, idx) => {
            const [x, y] = pointAt(idx, radius * ratio);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={ratio}
            points={pts}
            fill="none"
            stroke="rgba(62, 39, 35, 0.14)"
            strokeWidth={1}
          />
        );
      })}

      {/* Spoke lines */}
      {axes.map((_, idx) => {
        const [x, y] = pointAt(idx, radius);
        return (
          <line
            key={idx}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(62, 39, 35, 0.12)"
            strokeWidth={1}
          />
        );
      })}

      {/* Filled accuracy polygon */}
      <polygon
        points={dataPoints}
        fill={fillColor}
        stroke="#3E2723"
        strokeWidth={2.2}
      />

      {/* Vertex dots & labels */}
      {axes.map((ax, idx) => {
        const r = Math.max(0.08, ax.pct / 100) * radius;
        const [dx, dy] = pointAt(idx, r);
        const [lx, ly] = pointAt(idx, radius + 30);
        return (
          <g key={ax.label}>
            <circle cx={dx} cy={dy} r={4} fill="#3E2723" />
            <text
              x={lx}
              y={ly - 4}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="700"
              fill="#3E2723"
              fontFamily="Nunito, sans-serif"
            >
              {ax.label}
            </text>
            <text
              x={lx}
              y={ly + 11}
              textAnchor="middle"
              fontSize="11"
              fill="#6E6A63"
              fontFamily="Nunito, sans-serif"
            >
              {ax.total > 0 ? `${ax.pct}%` : '—'}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ProgressPage({ topics }: { topics: TopicMeta[] }) {
  const {
    snapshot,
    timerRunning,
    todayTotalSeconds,
    toggleTimer,
    logManualMinutes,
    updateWeeklyPlan,
    exportBackup,
    importBackup,
    showToast,
  } = useLearner();

  const [editingPlan, setEditingPlan] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  // 1. Raw Learned Counts (not %)
  const masteryList = Object.values(snapshot.mastery);
  const attemptsList = Object.values(snapshot.attempts);

  const stageCounts: Record<MasteryStage, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const m of masteryList) stageCounts[m.stage]++;

  const wordsLearned = masteryList.length;
  const speakingPhrasesMatched = attemptsList.filter((a) => a.kind === 'sp_matching').length;
  const writingDrillsDone = attemptsList.filter(
    (a) =>
      a.kind === 'precision' ||
      a.kind === 'grammar_rewrite' ||
      a.kind === 'personal_precision' ||
      a.kind === 'rewrite' ||
      a.kind === 'source_rewrite' ||
      a.kind === 'transfer'
  ).length;
  const speakingDrillsDone = attemptsList.filter(
    (a) =>
      a.kind === 'sp_gap_fill' ||
      a.kind === 'sp_error_correction' ||
      a.kind === 'sp_reconstruction' ||
      a.kind === 'sp_context_transfer'
  ).length;
  const paragraphsWritten = snapshot.portfolio.filter((p) => p.kind === 'writing').length;
  const totalWordsWritten = snapshot.portfolio
    .filter((p) => p.kind === 'writing')
    .reduce((sum, p) => sum + (p.wordCount || 0), 0);
  const speakingRecordings = snapshot.portfolio.filter((p) => p.kind === 'speaking').length;
  const speakingAiPrompts = attemptsList.filter((a) => a.kind === 'sp_prompt').length;
  const unitsStarted = new Set(
    Object.values(snapshot.unitSteps)
      .filter((s) => s.completed)
      .map((s) => s.unitId)
  ).size;
  const speakingLessonsStarted = new Set(
    attemptsList.filter((a) => a.kind.startsWith('sp_')).map((a) => a.topicId)
  ).size;

  // 2. Hexagon Radar Axes (% correct by skill)
  const calcAccuracy = (kinds: AttemptKind[]) => {
    const items = attemptsList.filter((a) => kinds.includes(a.kind));
    if (items.length === 0) return { pct: 0, total: 0 };
    const right = items.filter((a) => a.correct).length;
    return { pct: Math.round((right / items.length) * 100), total: items.length };
  };

  const radarAxes = useMemo(
    () => [
      { label: 'Matching', ...calcAccuracy(['matching']) },
      { label: 'Recall', ...calcAccuracy(['recall']) },
      { label: 'Precision', ...calcAccuracy(['precision', 'personal_precision']) },
      { label: 'Rewrites', ...calcAccuracy(['rewrite']) },
      { label: 'Transfer', ...calcAccuracy(['transfer']) },
      { label: 'Constructs', ...calcAccuracy(['source_rewrite', 'grammar_rewrite']) },
    ],
    [attemptsList]
  );

  const speakingRadarAxes = useMemo(
    () => [
      { label: 'Matching', ...calcAccuracy(['sp_matching']) },
      { label: 'Gap-Fill', ...calcAccuracy(['sp_gap_fill']) },
      { label: 'Error Fix', ...calcAccuracy(['sp_error_correction']) },
      { label: 'Rebuild', ...calcAccuracy(['sp_reconstruction']) },
      { label: 'Transfer', ...calcAccuracy(['sp_context_transfer']) },
      { label: 'Speaking', ...calcAccuracy(['sp_prompt']) },
    ],
    [attemptsList]
  );

  // 3. Streak + Today Study Bar + Weekly Plan vs Actual
  const streak = computeStreak(snapshot.studyLogs);
  const weekDays = useMemo(() => getCurrentWeekDates(), []);
  const todayWeekday = new Date().getDay();
  const todayKey = getLocalDateKey();
  const todayPlannedMin =
    snapshot.studyLogs[todayKey]?.plannedMinutes ?? snapshot.weeklyPlan[todayWeekday] ?? 60;
  const todayActualMin = Math.round(todayTotalSeconds / 60);
  const todayPct = todayPlannedMin > 0 ? Math.min(100, Math.round((todayActualMin / todayPlannedMin) * 100)) : 100;

  const weekData = weekDays.map((wd) => {
    const log = snapshot.studyLogs[wd.dateKey];
    const actualSec = wd.isToday ? todayTotalSeconds : log?.secondsStudied ?? 0;
    const actualMin = Math.round(actualSec / 60);
    const plannedMin = log?.plannedMinutes ?? snapshot.weeklyPlan[wd.weekday] ?? 60;
    const met = plannedMin > 0 ? actualMin >= plannedMin : actualMin > 0;
    return { ...wd, actualMin, plannedMin, met };
  });

  const maxMinutes = Math.max(
    60,
    ...weekData.flatMap((d) => [d.actualMin, d.plannedMin])
  );

  const handleExport = async () => {
    const json = await exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `advanced-english-backup-${getLocalDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup file downloaded');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    await importBackup(text);
  };

  return (
    <div className="page-content wide stack-lg">
      <div className="row-between">
        <div>
          <h1>My Progress</h1>
        </div>
        <div className="row">
          <div className="pill pill-peach" style={{ padding: '7px 14px', fontSize: 13 }}>
            <Flame size={15} />
            {streak} day streak
          </div>
          <button type="button" onClick={handleExport}>
            <Download size={14} />
            Export backup
          </button>
          <button type="button" onClick={() => fileRef.current?.click()}>
            <Upload size={14} />
            Restore
          </button>
          <input ref={fileRef} type="file" accept=".json" hidden onChange={handleImport} />
        </div>
      </div>

      {/* SECTION 1: EXACT COUNTS (8 UNIFIED WRITING + SPEAKING TILES) */}
      <section className="stat-grid">
          <div className="stat-tile">
            <span className="eyebrow">Words & phrases</span>
            <span className="stat-number">{wordsLearned + speakingPhrasesMatched}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              writing senses & speaking phrases
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Writing drafts</span>
            <span className="stat-number">{paragraphsWritten}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {totalWordsWritten.toLocaleString()} words written
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Writing drills</span>
            <span className="stat-number">{writingDrillsDone}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              precision, rewrites & transfers
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Speaking drills</span>
            <span className="stat-number">{speakingDrillsDone}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              gap-fill, fixes, rebuilds & transfers
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Speaking responses</span>
            <span className="stat-number">{speakingAiPrompts + speakingRecordings}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              graded prompts & recordings
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Lessons started</span>
            <span className="stat-number">{unitsStarted + speakingLessonsStarted}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {unitsStarted} writing, {speakingLessonsStarted} speaking
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Saved bookmarks</span>
            <span className="stat-number">{Object.keys(snapshot.bookmarks).length}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              in Collection
            </span>
          </div>
          <div className="stat-tile">
            <span className="eyebrow">Personal notes</span>
            <span className="stat-number">{snapshot.notes.length}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              in Notebook
            </span>
          </div>
      </section>

      {/* SECTION 2: STUDY TRACKER */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <div className="eyebrow">Study tracker</div>
            <h2 style={{ marginTop: 3 }}>
              Today I studied for {formatDuration(todayTotalSeconds)}{' '}
              <span className="muted" style={{ fontSize: 15, fontWeight: 400 }}>
                / {(todayPlannedMin / 60).toFixed(1)}h planned
              </span>
            </h2>
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="primary" onClick={toggleTimer}>
              {timerRunning ? <Pause size={14} /> : <Play size={14} />}
              {timerRunning ? 'Pause' : 'Start timer'}
            </button>
            <button type="button" onClick={() => logManualMinutes(15)}>
              <Plus size={14} /> 15m
            </button>
            <button type="button" onClick={() => logManualMinutes(30)}>
              <Plus size={14} /> 30m
            </button>
            <button type="button" className="ghost" onClick={() => setEditingPlan((v) => !v)}>
              {editingPlan ? 'Done editing plan' : 'Edit weekly plan'}
            </button>
          </div>
        </div>

        {/* Today progress bar */}
        <div className="progress-track" style={{ height: 11 }}>
          <div className="progress-fill green" style={{ width: `${todayPct}%` }} />
        </div>

        {/* Optional Weekly Plan Editor */}
        {editingPlan && (
          <div className="card-flat stack-sm" style={{ background: 'var(--ivory)' }}>
            <div className="eyebrow">Planned study minutes per day</div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
              {weekData.map((d) => (
                <label key={d.label} style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
                  <strong>{d.label}</strong>
                  <input
                    type="number"
                    min={0}
                    max={480}
                    step={15}
                    value={snapshot.weeklyPlan[d.weekday] ?? 60}
                    onChange={(e) =>
                      updateWeeklyPlan({
                        ...snapshot.weeklyPlan,
                        [d.weekday]: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    style={{ width: 78, padding: '6px 8px' }}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Weekly Comparison Bar Chart: Plan vs Actual + Tick/No */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gap: 10,
            paddingTop: 10,
          }}
        >
          {weekData.map((d) => {
            const planH = Math.round((d.plannedMin / maxMinutes) * 110);
            const actH = Math.round((d.actualMin / maxMinutes) * 110);
            return (
              <div
                key={d.dateKey}
                className="card-flat"
                style={{
                  padding: '12px 8px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 8,
                  borderColor: d.isToday ? 'var(--espresso)' : undefined,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700 }}>{d.label}</div>

                <div
                  style={{
                    height: 116,
                    display: 'flex',
                    alignItems: 'flex-end',
                    gap: 6,
                    justifyContent: 'center',
                  }}
                >
                  <div
                    title={`Actual: ${d.actualMin}m`}
                    style={{
                      width: 16,
                      height: Math.max(4, actH),
                      borderRadius: '6px 6px 2px 2px',
                      background: d.met ? '#4E8B57' : '#543928',
                    }}
                  />
                  <div
                    title={`Planned: ${d.plannedMin}m`}
                    style={{
                      width: 16,
                      height: Math.max(4, planH),
                      borderRadius: '6px 6px 2px 2px',
                      background: 'rgba(62, 39, 35, 0.16)',
                    }}
                  />
                </div>

                <div style={{ fontSize: 11.5 }} className="muted">
                  {(d.actualMin / 60).toFixed(1)}h / {(d.plannedMin / 60).toFixed(1)}h
                </div>

                <span
                  aria-label={d.met ? 'Daily plan met' : 'Not yet met'}
                  title={d.met ? 'Daily plan met' : 'Not yet met'}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    display: 'inline-grid',
                    placeItems: 'center',
                    background: d.met ? '#4E8B57' : 'transparent',
                    color: '#ffffff',
                    border: d.met ? '1.5px solid #4E8B57' : '1.5px solid rgba(62, 39, 35, 0.2)',
                  }}
                >
                  {d.met && <Check size={13} strokeWidth={2.5} />}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 3: DUAL EXERCISE PERFORMANCE HEXAGONS (WRITING & SPEAKING) */}
      <div className="two-col">
        <section className="card surface-writing stack-md">
          <div className="eyebrow">Writing</div>
          <h2>Writing Performance</h2>
          <HexagonRadar axes={radarAxes} fillColor="rgba(103, 153, 108, 0.30)" />
        </section>

        <section className="card surface-speaking stack-md">
          <div className="eyebrow">Speaking</div>
          <h2>Speaking Performance</h2>
          <HexagonRadar axes={speakingRadarAxes} fillColor="rgba(216, 134, 154, 0.30)" />
        </section>
      </div>

      {/* SECTION 4: MASTERY COUNT */}
      <section className="card stack-md">
        <h2>Mastery Count</h2>
        <div className="stack-sm">
          {([1, 2, 3, 4, 5] as MasteryStage[]).map((stage) => {
            const info = MASTERY_LABELS[stage];
            return (
              <div
                key={stage}
                className="card-flat row-between"
                style={{ padding: '11px 14px', flexWrap: 'nowrap' }}
              >
                <div className="row" style={{ gap: 12, minWidth: 0 }}>
                  <span className={`mastery-dot stage-${stage}`}>{info.code}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{info.title}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {info.desc}
                    </div>
                  </div>
                </div>
                <strong style={{ fontSize: 18, fontFamily: 'var(--ui)', flexShrink: 0 }}>
                  {stageCounts[stage]}
                </strong>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 4: PER-TOPIC UNIT COMPLETION COUNTS */}
      <section className="card stack-md">
        <div className="eyebrow">Coverage by topic</div>
        <div className="stack-sm">
          {topics.map((t) => {
            const started = new Set(
              Object.values(snapshot.unitSteps)
                .filter((s) => s.topicId === t.topic_id && s.completed)
                .map((s) => s.unitId)
            ).size;
            const vocabTracked = masteryList.filter((m) => m.topicId === t.topic_id).length;
            return (
              <div key={t.topic_id} className="card-flat row-between" style={{ padding: '11px 15px' }}>
                <div>
                  <strong>
                    {String(t.number).padStart(2, '0')}. {t.title}
                  </strong>
                </div>
                <div className="row" style={{ gap: 12, fontSize: 13 }}>
                  <span className="pill">
                    {started} / {t.counts.units} units started
                  </span>
                  <span className="pill pill-green">
                    {vocabTracked} / {t.counts.vocabulary} words tracked
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
