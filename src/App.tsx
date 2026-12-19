import React, { useEffect, useMemo, useRef, useState } from 'react';
import { loadTopics } from './data/curriculumLoader';
import { loadSpeakingManifest } from './data/speakingLoader';
import { LearnerProvider, useLearner } from './context/LearnerContext';
import type { TopicMeta } from './types/curriculum';
import type { SpeakingManifest, SpeakingManifestItem } from './types/speaking';
import { Sidebar, type NavTab } from './components/Sidebar';
import { TodayPage } from './pages/TodayPage';
import { TopicsPage } from './pages/TopicsPage';
import { UnitWorkspace } from './pages/UnitWorkspace';
import { WritingInventoryPage } from './pages/WritingInventoryPage';
import { SpeakingBrowsePage } from './pages/SpeakingBrowsePage';
import { SpeakingWorkspace } from './pages/SpeakingWorkspace';
import { EverydaySpokenPage } from './pages/EverydaySpokenPage';
import { SpeakingInventoryPage } from './pages/SpeakingInventoryPage';
import { ReviewPage } from './pages/ReviewPage';
import { CollectionPage } from './pages/CollectionPage';
import { NotebookPage } from './pages/NotebookPage';
import { PortfolioPage } from './pages/PortfolioPage';
import { ErrorLogPage } from './pages/ErrorLogPage';
import { ProgressPage } from './pages/ProgressPage';
import { getDailyReviewSummary } from './data/learnerDb';
import { playPop } from './utils/soundEngine';
import { stopAllDictation } from './components/DictateButton';

function AppInner() {
  const { ready, snapshot, toastMessage } = useLearner();
  const [topics, setTopics] = useState<TopicMeta[]>([]);
  const [speakingManifest, setSpeakingManifest] = useState<SpeakingManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('today');
  const [activeUnitView, setActiveUnitView] = useState<{
    topicId: string;
    unitId?: string;
  } | null>(null);
  const [activeSpeakingView, setActiveSpeakingView] = useState<SpeakingManifestItem | null>(null);
  const mainAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    Promise.all([loadTopics(), loadSpeakingManifest().catch(() => null)])
      .then(([tList, spMan]) => {
        setTopics(tList);
        setSpeakingManifest(spMan);
      })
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

  const reviewDueCount = useMemo(() => getDailyReviewSummary(snapshot).totalDue, [snapshot]);

  const activeTopicMeta = activeUnitView
    ? topics.find((t) => t.topic_id === activeUnitView.topicId) ?? null
    : null;

  const openUnit = (topicId: string, unitId?: string) => {
    stopAllDictation();
    setActiveSpeakingView(null);
    setActiveUnitView({ topicId, unitId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openSpeaking = (item: SpeakingManifestItem) => {
    stopAllDictation();
    setActiveUnitView(null);
    setActiveSpeakingView(item);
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
        <p className="muted">Loading Mandy is learning English...</p>
      </div>
    );
  }

  // Full-frame Writing Unit Workspace
  if (activeTopicMeta && activeUnitView) {
    return (
      <>
        <div className="workspace unit-mode">
          <UnitWorkspace
            topicMeta={activeTopicMeta}
            initialUnitId={activeUnitView.unitId}
            onExit={() => {
              stopAllDictation();
              setActiveUnitView(null);
              setActiveTab('topics');
            }}
          />
        </div>
        {toastMessage && <div className="toast">{toastMessage}</div>}
      </>
    );
  }

  // Full-frame Speaking Topic / Cue Card Workspace
  if (activeSpeakingView && speakingManifest) {
    const siblingList =
      activeSpeakingView.kind === 'sp1' ? speakingManifest.part1 : speakingManifest.part2;
    return (
      <>
        <div className="workspace unit-mode">
          <SpeakingWorkspace
            manifestList={siblingList}
            initialItem={activeSpeakingView}
            onExit={() => {
              stopAllDictation();
              const backTab: NavTab =
                activeSpeakingView.kind === 'sp1' ? 'speaking_p1' : 'speaking_p2';
              setActiveSpeakingView(null);
              setActiveTab(backTab);
            }}
          />
        </div>
        {toastMessage && <div className="toast">{toastMessage}</div>}
      </>
    );
  }

  const allSpeakingItems = speakingManifest
    ? [...speakingManifest.part1, ...speakingManifest.part2]
    : [];

  return (
    <>
      <div className="workspace">
        <Sidebar
          active={activeTab}
          onNavigate={(tab) => {
            stopAllDictation();
            setActiveTab(tab);
            mainAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          reviewDueCount={reviewDueCount}
        />

        <div className="main-area" ref={mainAreaRef}>
          {activeTab === 'today' && (
            <TodayPage
              topics={topics}
              speakingManifest={speakingManifest}
              onNavigate={setActiveTab}
              onOpenUnit={openUnit}
              onOpenSpeaking={openSpeaking}
            />
          )}
          {activeTab === 'progress' && <ProgressPage topics={topics} />}

          {/* SPEAKING */}
          {activeTab === 'speaking_p1' && (
            <SpeakingBrowsePage
              kind="sp1"
              items={speakingManifest?.part1 ?? []}
              onOpenItem={openSpeaking}
            />
          )}
          {activeTab === 'speaking_p2' && (
            <SpeakingBrowsePage
              kind="sp2"
              items={speakingManifest?.part2 ?? []}
              onOpenItem={openSpeaking}
            />
          )}
          {activeTab === 'everyday_spoken' && <EverydaySpokenPage />}
          {activeTab === 'speaking_inventory' && (
            <SpeakingInventoryPage
              manifestItems={allSpeakingItems}
              onOpenSpeaking={openSpeaking}
            />
          )}

          {/* WRITING */}
          {activeTab === 'topics' && (
            <TopicsPage topics={topics} onOpenTopic={(tid) => openUnit(tid)} />
          )}
          {activeTab === 'writing_inventory' && (
            <WritingInventoryPage topics={topics} onOpenUnit={openUnit} />
          )}

          {/* PERSONAL SPACE (SHARED) */}
          {activeTab === 'review' && <ReviewPage topics={topics} />}
          {activeTab === 'collection' && <CollectionPage onOpenUnit={openUnit} />}
          {activeTab === 'notebook' && <NotebookPage />}
          {activeTab === 'portfolio' && <PortfolioPage />}
          {activeTab === 'error_log' && <ErrorLogPage />}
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
