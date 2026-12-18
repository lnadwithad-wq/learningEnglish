import React from 'react';
import { ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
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

  const now = Date.now();
  const masteryList = Object.values(snapshot.mastery);
  const dueVocab = masteryList.filter(
    (m) => m.nextReviewAt <= now || m.wrongCount > m.correctCount
  ).length;
  const duePrecision = Object.values(snapshot.attempts).filter(
    (a) =>
      (a.kind === 'precision' || a.kind === 'rewrite' || a.kind === 'grammar_rewrite') &&
      (!a.correct || a.assisted)
  ).length;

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

      {/* Spaced Repetition right below Continue Learning — zero friction */}
      <SpacedRepetitionPanel showFilters={false} />

      {/* Your Review */}
      <section className="card stack-md">
        <div className="row-between">
          <div className="eyebrow">Your review</div>
          <button type="button" className="ghost" onClick={() => onNavigate('review')}>
            <RotateCcw size={14} />
            Open Review
          </button>
        </div>
        <div className="stack-sm">
          <div
            className="card-flat row-between"
            style={{ cursor: 'pointer' }}
            onClick={() => onNavigate('review')}
          >
            <span>Vocabulary retrieval</span>
            <span className="pill">
              {dueVocab > 0 ? `${dueVocab} due` : `${masteryList.length} tracked`}
            </span>
          </div>
          <div
            className="card-flat row-between"
            style={{ cursor: 'pointer' }}
            onClick={() => onNavigate('grammar')}
          >
            <span>Grammar & precision</span>
            <span className="pill">
              {duePrecision > 0 ? `${duePrecision} to revisit` : 'Ready to practice'}
            </span>
          </div>
        </div>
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
