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
import { Lab2027Page } from './pages/Lab2027Page';
import { SpeakingStudy2027Page } from './pages/SpeakingStudy2027Page';
import { ContentStudio2027Page } from './pages/ContentStudio2027Page';
import { ExaminerLab2027Page } from './pages/ExaminerLab2027Page';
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
  const scrollByTabRef = useRef<Partial<Record<NavTab, number>>>({});
  const restoringScrollRef = useRef(false);
  const returnTabRef = useRef<NavTab | null>(null);

  const saveCurrentTabScroll = (tab: NavTab) => {
    if (restoringScrollRef.current) return;
    const pos = mainAreaRef.current ? mainAreaRef.current.scrollTop : window.scrollY;
    scrollByTabRef.current[tab] = pos;
  };

  // Restore saved scroll position whenever returning from a workspace OR switching tabs
  useEffect(() => {
    if (activeUnitView || activeSpeakingView) return;
    const saved = scrollByTabRef.current[activeTab] ?? 0;
    restoringScrollRef.current = true;
    const applyScroll = () => {
      const el = mainAreaRef.current;
      if (el) {
        const prevBehavior = el.style.scrollBehavior;
        el.style.scrollBehavior = 'auto';
        el.scrollTop = saved;
        el.style.scrollBehavior = prevBehavior;
      }
      if (saved > 0) window.scrollTo({ top: saved, behavior: 'auto' });
    };
    applyScroll();
    const raf1 = window.requestAnimationFrame(applyScroll);
    const tid1 = window.setTimeout(applyScroll, 60);
    const tid2 = window.setTimeout(() => {
      applyScroll();
      restoringScrollRef.current = false;
    }, 140);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(tid1);
      window.clearTimeout(tid2);
      restoringScrollRef.current = false;
    };
  }, [activeTab, activeUnitView, activeSpeakingView]);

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
    saveCurrentTabScroll(activeTab);
    returnTabRef.current = activeTab;
    setActiveSpeakingView(null);
    setActiveUnitView({ topicId, unitId });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const openSpeaking = (item: SpeakingManifestItem) => {
    stopAllDictation();
    saveCurrentTabScroll(activeTab);
    returnTabRef.current = activeTab;
    setActiveUnitView(null);
    setActiveSpeakingView(item);
    window.scrollTo({ top: 0, behavior: 'auto' });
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
              const backTab: NavTab = returnTabRef.current || 'topics';
              setActiveUnitView(null);
              setActiveTab(backTab);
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
              const fallbackTab: NavTab =
                activeSpeakingView.kind === 'sp1' ? 'speaking_p1' : 'speaking_p2';
              const backTab: NavTab = returnTabRef.current || fallbackTab;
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
            saveCurrentTabScroll(activeTab);
            setActiveTab(tab);
          }}
          reviewDueCount={reviewDueCount}
        />

        <div
          className="main-area"
          ref={mainAreaRef}
          onScroll={(e) => {
            if (!restoringScrollRef.current) {
              scrollByTabRef.current[activeTab] = e.currentTarget.scrollTop;
            }
          }}
        >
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

          {/* 2027 LAB (SIDE-BY-SIDE SANDBOX) */}
          {activeTab === 'lab_2027' && <Lab2027Page />}
          {activeTab === 'speaking_study_2027' && <SpeakingStudy2027Page />}
          {activeTab === 'studio_2027' && <ContentStudio2027Page />}
          {activeTab === 'examiner_2027' && <ExaminerLab2027Page />}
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
