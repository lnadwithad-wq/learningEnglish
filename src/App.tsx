import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadTopics } from './data/curriculumLoader';
import { LearnerProvider, useLearner } from './context/LearnerContext';
import type { TopicMeta } from './types/curriculum';
import { Sidebar, type NavTab } from './components/Sidebar';
import { TodayPage } from './pages/TodayPage';
import { TopicsPage } from './pages/TopicsPage';
import { UnitWorkspace } from './pages/UnitWorkspace';
import { VocabularyPage } from './pages/VocabularyPage';
import { GrammarPage } from './pages/GrammarPage';
import { ReadingPage } from './pages/ReadingPage';
import { WritingPage } from './pages/WritingPage';
import { SpeakingPage } from './pages/SpeakingPage';
import { ReviewPage } from './pages/ReviewPage';
import { CollectionPage } from './pages/CollectionPage';
import { NotebookPage } from './pages/NotebookPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { ProgressPage } from './pages/ProgressPage';
import { getDailyReviewSummary } from './data/learnerDb';
import { playPop } from './utils/soundEngine';

function AppInner() {
  const { ready, snapshot, toastMessage } = useLearner();
  const [topics, setTopics] = useState<TopicMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('today');
  const [activeUnitView, setActiveUnitView] = useState<{
    topicId: string;
    unitId?: string;
  } | null>(null);
  const mainAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    loadTopics()
      .then(setTopics)
      .catch((err) => setError(String(err)));
  }, []);

  // Gentle tactile "pop" on interactive button clicks (respects global sound toggle)
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const btn = target.closest('button, [role="button"]') as HTMLElement | null;
      if (!btn) return;
      if ((btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') return;
      if (btn.classList.contains('speak-btn') || btn.classList.contains('match-card')) return;
      playPop();
    };
    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, []);

  const reviewDueCount = useMemo(
    () => getDailyReviewSummary(snapshot).totalDue,
    [snapshot]
  );

  const activeTopicMeta = activeUnitView
    ? topics.find((t) => t.topic_id === activeUnitView.topicId) ?? null
    : null;

  const openUnit = (topicId: string, unitId?: string) => {
    setActiveUnitView({ topicId, unitId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (error) {
    return (
      <div className="workspace" style={{ display: 'block', padding: 40 }}>
        <h2>Could not load curriculum data</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          {error}
        </p>
      </div>
    );
  }

  if (!ready || topics.length === 0) {
    return (
      <div className="workspace" style={{ display: 'grid', placeItems: 'center', padding: 40 }}>
        <p className="muted">Loading Mandy's Class — Advanced English...</p>
      </div>
    );
  }

  // Khan-style full-frame Unit Workspace when inside a topic/unit
  if (activeTopicMeta && activeUnitView) {
    return (
      <>
        <div className="workspace unit-mode">
          <UnitWorkspace
            topicMeta={activeTopicMeta}
            initialUnitId={activeUnitView.unitId}
            onExit={() => {
              setActiveUnitView(null);
              setActiveTab('topics');
            }}
          />
        </div>
        {toastMessage && <div className="toast">{toastMessage}</div>}
      </>
    );
  }

  return (
    <>
      <div className="workspace">
        <Sidebar
          active={activeTab}
          onNavigate={(tab) => {
            setActiveTab(tab);
            mainAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          reviewDueCount={reviewDueCount}
        />

        <div className="main-area" ref={mainAreaRef}>
          {activeTab === 'today' && (
            <TodayPage topics={topics} onNavigate={setActiveTab} onOpenUnit={openUnit} />
          )}
          {activeTab === 'progress' && <ProgressPage topics={topics} />}
          {activeTab === 'topics' && (
            <TopicsPage topics={topics} onOpenTopic={(tid) => openUnit(tid)} />
          )}
          {activeTab === 'vocabulary' && (
            <VocabularyPage topics={topics} onOpenUnit={openUnit} />
          )}
          {activeTab === 'grammar' && <GrammarPage topics={topics} />}
          {activeTab === 'reading' && <ReadingPage topics={topics} />}
          {activeTab === 'writing' && <WritingPage topics={topics} />}
          {activeTab === 'speaking' && <SpeakingPage topics={topics} />}
          {activeTab === 'review' && <ReviewPage topics={topics} />}
          {activeTab === 'collection' && <CollectionPage onOpenUnit={openUnit} />}
          {activeTab === 'notebook' && <NotebookPage />}
          {activeTab === 'portfolio' && <PortfolioPage />}
        </div>
      </div>
      {toastMessage && <div className="toast">{toastMessage}</div>}
    </>
  );
}

export default function App() {
  return (
    <LearnerProvider>
      <AppInner />
    </LearnerProvider>
  );
}
