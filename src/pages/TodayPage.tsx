import React, { useMemo } from 'react';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { getDailyReviewSummary } from '../data/learnerDb';
import type { TopicMeta } from '../types/curriculum';
import type { NavTab } from '../components/Sidebar';
import { formatDuration } from '../components/Sidebar';
import { SpacedRepetitionPanel } from './SpacedRepetitionPage';

interface TodayPageProps {
  topics: TopicMeta[];
  onNavigate: (tab: NavTab) => void;
  onOpenUnit: (topicId: string, unitId?: string) => void;
}

export function TodayPage({ topics, onNavigate, onOpenUnit }: TodayPageProps) {
  const { snapshot, timerRunning, todayTotalSeconds, toggleTimer } = useLearner();

  const last = snapshot.lastLocation;
  const fallbackTopic = topics[0];
  const continueTopic =
    (last && topics.find((t) => t.topic_id === last.topicId)) || fallbackTopic;

  const completedInTopic = continueTopic
    ? Object.values(snapshot.unitSteps).filter(
        (s) => s.topicId === continueTopic.topic_id && s.completed
      ).length
    : 0;
  const totalStepsInTopic = continueTopic ? continueTopic.counts.units * 4 : 1;
  const topicPct = Math.min(100, Math.round((completedInTopic / totalStepsInTopic) * 100));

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

      {/* Continue Learning */}
      {continueTopic && (
        <section className="card stack-md">
          <div className="eyebrow">Continue learning</div>
          <div className="row-between" style={{ alignItems: 'flex-end' }}>
            <div className="stack-sm" style={{ flex: 1, minWidth: 240 }}>
              <h2>{continueTopic.title}</h2>
              <p className="muted" style={{ fontSize: 14.5 }}>
                {last?.unitTitle
                  ? last.unitTitle
                  : `Unit 01 (${continueTopic.counts.units} units)`}
              </p>
              <div style={{ maxWidth: 460, marginTop: 4 }}>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${topicPct}%` }} />
                </div>
              </div>
            </div>
            <button
              type="button"
              className="primary"
              onClick={() => onOpenUnit(continueTopic.topic_id, last?.unitId)}
            >
              Continue studying
              <ArrowRight size={15} />
            </button>
          </div>
        </section>
      )}

      {/* Clean "What else I learned today" capture bar */}
      <SpacedRepetitionPanel showFilters={false} />

      {/* Unified Your Review card pooling everything due today */}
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
                {reviewSummary.dueExercises.length > 0 && (
                  <span className="pill pill-peach">
                    {reviewSummary.dueExercises.length} exercises
                  </span>
                )}
                {reviewSummary.dueVocab.length > 0 && (
                  <span className="pill pill-blue">
                    {reviewSummary.dueVocab.length} vocabulary
                  </span>
                )}
                {(reviewSummary.dueNotes.length + reviewSummary.dueSpaced.length) > 0 && (
                  <span className="pill pill-gold">
                    {reviewSummary.dueNotes.length + reviewSummary.dueSpaced.length} notes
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
          <button type="button" className="ghost" onClick={() => onNavigate('vocabulary')}>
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
