import React, { useMemo } from 'react';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getDailyReviewSummary } from '../data/learnerDb';
import { computeSpeakingProgress, stripParentheticalSubject } from '../data/speakingLoader';
import type { TopicMeta } from '../types/curriculum';
import type { SpeakingManifest, SpeakingManifestItem } from '../types/speaking';
import type { NavTab } from '../components/Sidebar';
import { formatDuration } from '../components/Sidebar';
import { SpacedRepetitionPanel } from './SpacedRepetitionPage';

interface TodayPageProps {
  topics: TopicMeta[];
  speakingManifest: SpeakingManifest | null;
  onNavigate: (tab: NavTab) => void;
  onOpenUnit: (topicId: string, unitId?: string) => void;
  onOpenSpeaking: (item: SpeakingManifestItem) => void;
}

export function TodayPage({
  topics,
  speakingManifest,
  onNavigate,
  onOpenUnit,
  onOpenSpeaking,
}: TodayPageProps) {
  const { snapshot, timerRunning, todayTotalSeconds, toggleTimer } = useLearner();

  // Latest Writing location
  const lastWriting = snapshot.lastLocation;
  const fallbackTopic = topics[0];
  const continueTopic =
    (lastWriting && topics.find((t) => t.topic_id === lastWriting.topicId)) || fallbackTopic;

  const completedInTopic = continueTopic
    ? Object.values(snapshot.unitSteps).filter(
        (s) => s.topicId === continueTopic.topic_id && s.completed
      ).length
    : 0;
  const totalStepsInTopic = continueTopic ? continueTopic.counts.units * 4 : 1;
  const topicPct = Math.min(100, Math.round((completedInTopic / totalStepsInTopic) * 100));

  // Latest Speaking location + sequential display number + progress %
  const speakingEntry = useMemo(() => {
    if (!speakingManifest) return null;
    const lastSpeaking = snapshot.lastSpeakingLocation;
    if (lastSpeaking) {
      const p1Idx = speakingManifest.part1.findIndex((s) => s.id === lastSpeaking.id);
      if (p1Idx >= 0) {
        return { item: speakingManifest.part1[p1Idx], displayNum: p1Idx + 1 };
      }
      const p2Idx = speakingManifest.part2.findIndex((s) => s.id === lastSpeaking.id);
      if (p2Idx >= 0) {
        return { item: speakingManifest.part2[p2Idx], displayNum: p2Idx + 1 };
      }
    }
    const first = speakingManifest.part1[0];
    return first ? { item: first, displayNum: 1 } : null;
  }, [speakingManifest, snapshot.lastSpeakingLocation]);

  const speakingPct = speakingEntry
    ? computeSpeakingProgress(speakingEntry.item, snapshot).pct
    : 0;

  const reviewSummary = useMemo(() => getDailyReviewSummary(snapshot), [snapshot]);

  const masteryList = Object.values(snapshot.mastery);
  const recentMastery = [...masteryList]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 6);

  return (
    <div className="page-content stack-lg">
      <div className="row-between">
        <div>
          <h1>Welcome back, Mandy.</h1>
        </div>
        <div className="row">
          <div className="pill" style={{ padding: '7px 14px', fontSize: 13 }}>
            Today: {formatDuration(todayTotalSeconds)}
          </div>
          <button type="button" className={timerRunning ? '' : 'primary'} onClick={toggleTimer}>
            {timerRunning ? <Pause size={15} /> : <Play size={15} />}
            {timerRunning ? 'Pause timer' : 'Start study timer'}
          </button>
        </div>
      </div>

      {/* Continue Learning — BOTH Speaking & Writing side-by-side with matching progress bars & equal height */}
      <div className="two-col" style={{ alignItems: 'stretch' }}>
        {speakingEntry && (
          <section
            className="card surface-speaking"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}
          >
            <div className="stack-xs">
              <div className="eyebrow">Continue speaking</div>
              <h2 style={{ fontSize: 18.5 }}>
                {stripParentheticalSubject(speakingEntry.item.title)}
              </h2>
              <p className="muted" style={{ fontSize: 14 }}>
                {speakingEntry.item.kind === 'sp1'
                  ? `Speaking Part 1 — Topic ${String(speakingEntry.displayNum).padStart(2, '0')}`
                  : `Speaking Part 2 — Prompt ${String(speakingEntry.displayNum).padStart(2, '0')}`}
              </p>
              <div style={{ marginTop: 6 }}>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${speakingPct}%` }} />
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="primary"
                onClick={() => onOpenSpeaking(speakingEntry.item)}
              >
                Continue speaking
                <ArrowRight size={15} />
              </button>
            </div>
          </section>
        )}

        {continueTopic && (
          <section
            className="card surface-writing"
            style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}
          >
            <div className="stack-xs">
              <div className="eyebrow">Continue writing</div>
              <h2 style={{ fontSize: 18.5 }}>{continueTopic.title}</h2>
              <p className="muted" style={{ fontSize: 14 }}>
                {lastWriting?.unitTitle
                  ? lastWriting.unitTitle
                  : `Unit 01 (${continueTopic.counts.units} units)`}
              </p>
              <div style={{ marginTop: 6 }}>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${topicPct}%` }} />
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="primary"
                onClick={() => onOpenUnit(continueTopic.topic_id, lastWriting?.unitId)}
              >
                Continue writing
                <ArrowRight size={15} />
              </button>
            </div>
          </section>
        )}
      </div>

      {/* Clean "What else I learned today" note card */}
      <SpacedRepetitionPanel showFilters={false} />

      {/* Unified Your Review card pooling Writing + Speaking + Notes */}
      <section className="card stack-sm">
        <div className="eyebrow">Your review</div>
        {reviewSummary.totalDue === 0 ? (
          <p style={{ fontSize: 15.5, fontWeight: 600 }}>You have nothing to review today.</p>
        ) : (
          <div className="row-between" style={{ alignItems: 'center', gap: 14 }}>
            <div className="stack-xs">
              <p style={{ fontSize: 16, fontWeight: 700 }}>
                You have {reviewSummary.totalDue}{' '}
                {reviewSummary.totalDue === 1 ? 'item' : 'items'} to review today.
              </p>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {reviewSummary.dueSpeakingReview.length > 0 && (
                  <span className="pill pill-rose">
                    {reviewSummary.dueSpeakingReview.length} speaking
                  </span>
                )}
                {reviewSummary.dueWritingReview.length > 0 && (
                  <span className="pill pill-green">
                    {reviewSummary.dueWritingReview.length} writing
                  </span>
                )}
                {reviewSummary.dueExercises.length > 0 && (
                  <span className="pill pill-peach">
                    {reviewSummary.dueExercises.length} exercises
                  </span>
                )}
                {reviewSummary.dueVocab.length + reviewSummary.dueSpeakingVocab.length > 0 && (
                  <span className="pill pill-blue">
                    {reviewSummary.dueVocab.length + reviewSummary.dueSpeakingVocab.length} vocabulary
                  </span>
                )}
                {reviewSummary.dueNotes.length + reviewSummary.dueSpaced.length > 0 && (
                  <span className="pill pill-gold">
                    {reviewSummary.dueNotes.length + reviewSummary.dueSpaced.length} notes
                  </span>
                )}
                {reviewSummary.dueErrorLogs.length > 0 && (
                  <span className="pill pill-rose">
                    {reviewSummary.dueErrorLogs.length}{' '}
                    {reviewSummary.dueErrorLogs.length === 1 ? 'error' : 'errors'}
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="primary" onClick={() => onNavigate('review')}>
              Let's review
              <ArrowRight size={15} />
            </button>
          </div>
        )}
      </section>

      {/* Recent Learning */}
      <section className="card stack-md">
        <div className="row-between">
          <div className="eyebrow">Recent learning</div>
          <button type="button" className="ghost" onClick={() => onNavigate('writing_inventory')}>
            Browse repertoire
          </button>
        </div>
        {recentMastery.length === 0 ? (
          <p className="muted" style={{ fontSize: 14.5 }}>
            Items you study, match, recall, or save will appear here automatically.
          </p>
        ) : (
          <div className="stack-sm">
            {recentMastery.map((item) => (
              <div
                key={item.contextId}
                className="card-flat row-between"
                style={{ cursor: 'pointer' }}
                onClick={() => onOpenUnit(item.topicId, item.unitId)}
              >
                <div>
                  <strong>{item.target}</strong>
                  {item.meaning && (
                    <div className="muted" style={{ fontSize: 13 }}>
                      {item.meaning}
                    </div>
                  )}
                </div>
                <span className={`mastery-dot stage-${item.stage}`}>0{item.stage}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
