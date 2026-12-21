import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookA,
  Bookmark,
  BookOpen,
  BookPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Feather,
  FileCheck2,
  Layers,
  Lightbulb,
  Lock,
  NotebookPen,
  PenLine,
  Plus,
  Save,
  Sparkles,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  extractCleanNotes,
  extractExpectedRecallAnswer,
  loadTopicModelsMarkdown,
  loadTopicOverlay,
  loadTopicSectionMarkdown,
  loadTransferPractice,
} from '../data/curriculumLoader';
import { MASTERY_LABELS, type MasteryStage, type UnitStepId } from '../data/learnerDb';
import { useLearner } from '../context/LearnerContext';
import type { NormalizedTopicOverlay, TopicMeta, TransferPracticeItem } from '../types/curriculum';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { MatchingExercise } from '../components/exercises/MatchingExercise';
import { ShortTextExercise } from '../components/exercises/ShortTextExercise';
import { SentenceEditor } from '../components/exercises/SentenceEditor';
import { WritingSentenceBatchSection } from '../components/exercises/WritingSentenceBatchSection';
import { LongTextEditor } from '../components/exercises/LongTextEditor';
import { AudioRecorder } from '../components/exercises/AudioRecorder';
import { ChoiceExercise } from '../components/exercises/ChoiceAndOrdering';
import { SidebarFooter } from '../components/SidebarFooter';
import { TopicReadingHub, type ReadingSubTab } from '../components/TopicReadingHub';
import { PinkBattery } from '../components/PinkBattery';
import { NoteEditor } from '../components/NoteEditor';
import { SpeakButton } from '../components/SpeakButton';
import { parseProseGuide } from '../components/ProseGuideView';
import { TopBarQuickTools } from '../components/TopBarQuickTools';
import { CustomVocabList } from '../components/CustomVocabList';
import { playCorrect } from '../utils/soundEngine';

type WorkspacePanel =
  | UnitStepId
  | 'reading_guide'
  | 'reading_constructs'
  | 'reading_practice'
  | 'unit_notes'
  | 'saved_items'
  | 'new_vocab';
type PracticeSubTab = 'matching' | 'recall' | 'precision' | 'rewrites' | 'transfer' | 'meaning';

interface UnitWorkspaceProps {
  topicMeta: TopicMeta;
  initialUnitId?: string;
  initialPanel?: WorkspacePanel;
  onExit: () => void;
}

const CORE_STEPS: Array<{ id: UnitStepId; label: string; Icon: LucideIcon }> = [
  { id: 'understand', label: 'Understand', Icon: Lightbulb },
  { id: 'language', label: 'Vocabulary', Icon: BookA },
  { id: 'practice', label: 'Practice', Icon: PenLine },
  { id: 'produce', label: 'Produce', Icon: Feather },
  { id: 'summary', label: 'Summary', Icon: FileCheck2 },
];

export function UnitWorkspace({
  topicMeta,
  initialUnitId,
  initialPanel = 'understand',
  onExit,
}: UnitWorkspaceProps) {
  const {
    snapshot,
    completeUnitStep,
    markMastery,
    toggleSaved,
    isSaved,
    upsertNote,
    removeNote,
    updateLastLocation,
    showToast,
  } = useLearner();

  const [overlay, setOverlay] = useState<NormalizedTopicOverlay | null>(null);
  const [transferAll, setTransferAll] = useState<TransferPracticeItem[]>([]);
  const [unitIndex, setUnitIndex] = useState(0);
  const [panel, setPanel] = useState<WorkspacePanel>(initialPanel);
  const [practiceTab, setPracticeTab] = useState<PracticeSubTab>('matching');
  const [sectionAMd, setSectionAMd] = useState('');
  const [sectionBMd, setSectionBMd] = useState('');
  const [sectionFMd, setSectionFMd] = useState('');
  const [modelsMd, setModelsMd] = useState('');
  const [summaryUnlocked, setSummaryUnlocked] = useState(false);
  const [showTopicIntro, setShowTopicIntro] = useState(false);
  const [unitNoteText, setUnitNoteText] = useState('');
  const [activeVocabNoteId, setActiveVocabNoteId] = useState<string | null>(null);
  const [vocabNoteDraft, setVocabNoteDraft] = useState('');
  const [newExtraTitle, setNewExtraTitle] = useState('');
  const [newExtraBody, setNewExtraBody] = useState('');
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const scrollByPanelRef = useRef<Record<string, number>>({});

  const scrollUnitTop = () => {
    scrollAreaRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const switchPanelSticky = (targetPanel: WorkspacePanel) => {
    const curKey = `${unitIndex}:${panel}`;
    scrollByPanelRef.current[curKey] = scrollAreaRef.current
      ? scrollAreaRef.current.scrollTop
      : window.scrollY;
    setPanel(targetPanel);
    const nextKey = `${unitIndex}:${targetPanel}`;
    const saved = scrollByPanelRef.current[nextKey] ?? 0;
    window.requestAnimationFrame(() => {
      if (scrollAreaRef.current) scrollAreaRef.current.scrollTop = saved;
      window.scrollTo({ top: saved, behavior: 'auto' });
    });
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      loadTopicOverlay(topicMeta),
      loadTransferPractice(),
      loadTopicSectionMarkdown(topicMeta, 'A'),
      loadTopicSectionMarkdown(topicMeta, 'B'),
      loadTopicSectionMarkdown(topicMeta, 'F'),
      loadTopicModelsMarkdown(topicMeta),
    ]).then(([ov, tr, mdA, mdB, mdF, mdM]) => {
      if (cancelled) return;
      setOverlay(ov);
      setTransferAll(tr);
      setSectionAMd(mdA);
      setSectionBMd(mdB);
      setSectionFMd(mdF);
      setModelsMd(mdM);
      if (initialUnitId) {
        const idx = ov.units.findIndex((u) => u.id === initialUnitId);
        if (idx >= 0) setUnitIndex(idx);
      } else {
        setUnitIndex(0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [topicMeta, initialUnitId]);

  const unit = overlay?.units[unitIndex] ?? null;

  useEffect(() => {
    if (!unit) return;
    const isReadingPanel =
      panel === 'reading_guide' || panel === 'reading_constructs' || panel === 'reading_practice';
    const stepForLocation: UnitStepId =
      panel === 'unit_notes' || panel === 'saved_items' || panel === 'new_vocab'
        ? 'understand'
        : isReadingPanel
        ? 'readings'
        : panel;
    updateLastLocation({
      topicId: topicMeta.topic_id,
      unitId: unit.id,
      step: stepForLocation,
      unitTitle: `Unit ${unit.number}: ${unit.title}`,
      topicTitle: topicMeta.title,
      updatedAt: Date.now(),
    });
  }, [unit?.id, panel, topicMeta.topic_id, topicMeta.title]);

  useEffect(() => {
    if (!unit) return;
    const existing = snapshot.notes.find((n) => n.id === `unit:${unit.id}`);
    setUnitNoteText(existing?.content ?? '');
    setSummaryUnlocked(false);
  }, [unit?.id]);

  const unitTransfers = useMemo(
    () => (unit ? transferAll.filter((t) => t.unit_id === unit.id) : []),
    [transferAll, unit]
  );

  const unitNichePrompts = useMemo(
    () =>
      overlay && unit
        ? overlay.nicheQuestionAtlas.filter(
            (q) => q.unit_id === unit.id || (q.unit_ids && q.unit_ids.includes(unit.id))
          )
        : [],
    [overlay, unit]
  );

  const unitBridgeTasks = useMemo(
    () =>
      overlay && unit
        ? overlay.bridgeTasks.filter(
            (bt) => bt.unitIds.length === 0 || bt.unitIds.includes(unit.id)
          )
        : [],
    [overlay, unit]
  );

  const unitSavedItems = useMemo(
    () =>
      unit
        ? Object.values(snapshot.bookmarks).filter(
            (b) => b.unitId === unit.id || b.id === unit.id
          )
        : [],
    [snapshot.bookmarks, unit]
  );

  const unitSectionFSlice = useMemo(() => {
    if (!sectionFMd || !unit) return '';
    const num = unit.number;
    const regex = new RegExp(`(###\\s+Unit\\s+${num}\\b[\\s\\S]*?)(?=\\n###\\s+Unit\\s+|\\n##\\s+|$)`, 'i');
    const match = sectionFMd.match(regex);
    return match ? match[1].trim() : '';
  }, [sectionFMd, unit]);

  const hasUnitAttempt = useMemo(() => {
    if (!unit) return false;
    const attempted = Object.values(snapshot.attempts).some((a) => a.unitId === unit.id);
    const produced = snapshot.portfolio.some((p) => p.unitId === unit.id);
    return attempted || produced;
  }, [snapshot.attempts, snapshot.portfolio, unit]);

  const isStepDone = (step: UnitStepId) =>
    unit ? Boolean(snapshot.unitSteps[`${unit.id}:${step}`]?.completed) : false;

  const proseEssays = useMemo(() => parseProseGuide(sectionBMd).essays, [sectionBMd]);

  // Real proportional ratios (0..1) driving each pink segmented battery indicator
  const stepRatios = useMemo(() => {
    if (!overlay || !unit) {
      return {
        understand: 0,
        language: 0,
        practice: 0,
        produce: 0,
        summary: 0,
        prose: 0,
        constructs: 0,
        constructPractice: 0,
      };
    }

    // 1. Understand: complete automatically once a non-empty Understand note is saved
    const understandDone = snapshot.notes.some(
      (n) => n.id === `unit:${unit.id}` && n.content.trim().length > 0
    );

    // 2. Vocabulary: proportion of expressions marked studied (stage >= 1)
    const vocabTotal = unit.language.length;
    const vocabDone = unit.language.filter((l) => (snapshot.mastery[l.id]?.stage ?? 0) >= 1).length;

    // 3. Practice: ALL matching + recall + precision + rated rewrites + rated transfers + meaning checks
    let practiceTotal = 0;
    let practiceDone = 0;
    for (const l of unit.language) {
      practiceTotal += 2; // matching + recall
      if (snapshot.attempts[`${l.id}-MATCH`]?.answer) practiceDone += 1;
      const recallId = l.recall_id || `${l.id}-RECALL`;
      if (snapshot.attempts[recallId]) practiceDone += 1;
    }
    for (const p of unit.precision) {
      practiceTotal += 1;
      if (snapshot.attempts[p.id]) practiceDone += 1;
    }
    for (const rw of unit.rewrites) {
      practiceTotal += 1;
      if (snapshot.attempts[rw.id]?.rating) practiceDone += 1;
    }
    for (const tr of unitTransfers) {
      practiceTotal += 1;
      if (snapshot.attempts[tr.id]?.rating) practiceDone += 1;
    }
    for (const md of overlay.meaningDiscrimination) {
      practiceTotal += 1;
      if (snapshot.attempts[md.id]) practiceDone += 1;
    }

    // 4. Produce: ALL writing + craft + niche prompts + speaking + rated bridge tasks
    const portfolioPromptIds = new Set(snapshot.portfolio.map((p) => p.promptId));
    let produceTotal = 0;
    let produceDone = 0;
    if (unit.craft) {
      produceTotal += 1;
      if (portfolioPromptIds.has(unit.craft.id)) produceDone += 1;
    }
    for (const w of unit.writing) {
      produceTotal += 1;
      if (portfolioPromptIds.has(w.id)) produceDone += 1;
    }
    for (const nq of unitNichePrompts) {
      produceTotal += 1;
      if (portfolioPromptIds.has(nq.id)) produceDone += 1;
    }
    for (const bt of unitBridgeTasks) {
      produceTotal += 1;
      if (snapshot.attempts[bt.id]?.rating) produceDone += 1;
    }
    for (const s of unit.speaking) {
      produceTotal += 1;
      if (portfolioPromptIds.has(s.id)) produceDone += 1;
    }

    // 5. Prose Guide: hits full ONLY when ALL prose essays in the topic have notes
    let proseRatio = 0;
    if (proseEssays.length > 0) {
      const doneEssays = proseEssays.filter((e) =>
        snapshot.notes.some(
          (n) => n.id === `prose:${topicMeta.topic_id}:${e.id}` && n.content.trim().length > 0
        )
      ).length;
      proseRatio = doneEssays / proseEssays.length;
    } else {
      proseRatio = snapshot.notes.some(
        (n) => n.id === `reading:${topicMeta.topic_id}` && n.content.trim().length > 0
      )
        ? 1
        : 0;
    }

    // 6. Constructs: studied or noted
    const constructsTotal = overlay.sourceMining.length;
    const constructsDone = overlay.sourceMining.filter(
      (m) =>
        (snapshot.mastery[m.id]?.stage ?? 0) >= 1 ||
        snapshot.notes.some((n) => n.id === `construct:${m.id}` && n.content.trim().length > 0)
    ).length;

    // 7. Construct Practice: explicitly rated items
    const cpTotal = overlay.sourceRewrites.length;
    const cpDone = overlay.sourceRewrites.filter((rw) => Boolean(snapshot.attempts[rw.id]?.rating)).length;

    return {
      understand: understandDone ? 1 : 0,
      language: vocabTotal > 0 ? vocabDone / vocabTotal : 0,
      practice: practiceTotal > 0 ? practiceDone / practiceTotal : 0,
      produce: produceTotal > 0 ? produceDone / produceTotal : 0,
      summary: isStepDone('summary') ? 1 : 0,
      prose: proseRatio,
      constructs: constructsTotal > 0 ? constructsDone / constructsTotal : 0,
      constructPractice: cpTotal > 0 ? cpDone / cpTotal : 0,
    };
  }, [
    overlay,
    unit,
    snapshot.notes,
    snapshot.mastery,
    snapshot.attempts,
    snapshot.portfolio,
    snapshot.unitSteps,
    unitTransfers,
    unitNichePrompts,
    unitBridgeTasks,
    proseEssays,
    topicMeta.topic_id,
  ]);

  // All notes belonging to this unit OR topic (Understand, Vocabulary, Prose, Constructs, Extra)
  const unitAllNotes = useMemo(() => {
    if (!unit) return [];
    const unitVocabIds = new Set(unit.language.map((l) => `vocab:${l.id}`));
    return snapshot.notes.filter((n) => {
      if (!n.content.trim()) return false;
      if (n.id === `unit:${unit.id}`) return true;
      if (n.unitId === unit.id) return true;
      if (unitVocabIds.has(n.id)) return true;
      if (n.topicId === topicMeta.topic_id && (n.scope === 'reading' || n.scope === 'construct')) {
        return true;
      }
      return false;
    });
  }, [snapshot.notes, unit, topicMeta.topic_id]);

  if (!overlay || !unit) {
    return (
      <div className="unit-shell">
        <div className="unit-topbar">
          <button type="button" onClick={onExit}>
            <ArrowLeft size={15} />
            Topics
          </button>
          <strong>{topicMeta.title}</strong>
          <div />
        </div>
        <div className="unit-main">
          <p className="muted">Loading {topicMeta.title}...</p>
        </div>
      </div>
    );
  }

  const languageById = Object.fromEntries(unit.language.map((l) => [l.id, l]));
  const resolvedRefs =
    unit.referenceIds.length > 0
      ? overlay.factualReferences.filter((r) => r.id && unit.referenceIds.includes(r.id))
      : [];

  const handleUnitChange = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= overlay.units.length) return;
    setUnitIndex(nextIdx);
    setPanel('understand');
    setPracticeTab('matching');
    scrollUnitTop();
  };

  const handleSaveUnitNote = async () => {
    const trimmed = unitNoteText.trim();
    if (!trimmed) return;
    await upsertNote({
      id: `unit:${unit.id}`,
      scope: 'unit',
      refId: unit.id,
      title: `Unit ${unit.number}: ${unit.title}`,
      topicId: topicMeta.topic_id,
      unitId: unit.id,
      content: trimmed,
    });
    await completeUnitStep(unit.id, topicMeta.topic_id, 'understand', true);
    playCorrect();
    showToast('Understand note saved & synced to Notebook');
  };

  const handleAddExtraUnitNote = async () => {
    const body = newExtraBody.trim();
    if (!body) return;
    const title = newExtraTitle.trim() || `Unit ${unit.number} note`;
    await upsertNote({
      id: `unitnote:${unit.id}:${Date.now()}`,
      scope: 'unit',
      refId: unit.id,
      title,
      topicId: topicMeta.topic_id,
      unitId: unit.id,
      content: body,
    });
    setNewExtraTitle('');
    setNewExtraBody('');
    playCorrect();
    showToast('Added to Unit Notes, Notebook & Review');
  };

  const openVocabNote = (langId: string) => {
    if (activeVocabNoteId === langId) {
      setActiveVocabNoteId(null);
      return;
    }
    const existing = snapshot.notes.find((n) => n.id === `vocab:${langId}`);
    setVocabNoteDraft(existing?.content ?? '');
    setActiveVocabNoteId(langId);
  };

  const saveVocabNote = async (langId: string, target: string) => {
    if (!vocabNoteDraft.trim()) return;
    await upsertNote({
      id: `vocab:${langId}`,
      scope: 'vocabulary',
      refId: langId,
      title: target,
      topicId: topicMeta.topic_id,
      unitId: unit.id,
      content: vocabNoteDraft.trim(),
    });
    showToast('Vocabulary note saved');
    setActiveVocabNoteId(null);
  };

  const unitBookmarked = isSaved('unit', unit.id);

  // Ordered available practice tabs for stepping cleanly with "Up next"
  const availablePracticeTabs: Array<{ id: PracticeSubTab; label: string }> = [
    { id: 'matching', label: 'Matching' },
    { id: 'recall', label: 'Recall' },
    ...(unit.precision.length > 0 ? [{ id: 'precision' as const, label: 'Precision' }] : []),
    ...(unit.rewrites.length > 0 ? [{ id: 'rewrites' as const, label: 'Rewrites' }] : []),
    ...(unitTransfers.length > 0 ? [{ id: 'transfer' as const, label: 'Transfer' }] : []),
    ...(overlay.meaningDiscrimination.length > 0
      ? [{ id: 'meaning' as const, label: 'Meaning' }]
      : []),
  ];
  const currentPracticeIdx = availablePracticeTabs.findIndex((t) => t.id === practiceTab);
  const nextPracticeTab =
    currentPracticeIdx >= 0 && currentPracticeIdx < availablePracticeTabs.length - 1
      ? availablePracticeTabs[currentPracticeIdx + 1]
      : null;

  return (
    <div className="unit-shell writing-theme">
      {/* Top Topic Bar (clean — study timer lives in the bottom-left sidebar footer) */}
      <header className="unit-topbar">
        <div className="row">
          <button type="button" onClick={onExit}>
            <ArrowLeft size={15} />
            Topics
          </button>
          <span style={{ opacity: 0.5 }}>/</span>
          <strong style={{ fontSize: 16 }}>
            {String(topicMeta.number).padStart(2, '0')}. {topicMeta.title}
          </strong>
        </div>
        <TopBarQuickTools
          defaultSkill="writing"
          topicId={topicMeta.topic_id}
          unitId={unit.id}
          contextLabel={`${topicMeta.title} — Unit ${unit.number}: ${unit.title}`}
          noteScope="unit"
        />
      </header>

      <div className="unit-grid">
        {/* Sticky Left Unit Sidebar with pinned bottom-left Today's Study + Sound */}
        <aside className="unit-sidebar">
          <div className="unit-sidebar-scroll">
            {/* Unit Number Bar with attached Back & Next arrows */}
            <div className="unit-number-bar">
              <button
                type="button"
                onClick={() => handleUnitChange(unitIndex - 1)}
                disabled={unitIndex === 0}
                aria-label="Previous unit"
                title="Previous unit"
              >
                <ChevronLeft size={16} />
              </button>
              <span>
                Unit {unit.number} / {String(overlay.units.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => handleUnitChange(unitIndex + 1)}
                disabled={unitIndex === overlay.units.length - 1}
                aria-label="Next unit"
                title="Next unit"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {/* Separate clean Unit Name box directly below */}
            <div className="unit-name-box">
              <div className="row-between" style={{ alignItems: 'flex-start', gap: 6 }}>
                <div className="unit-title">{unit.title}</div>
                <button
                  type="button"
                  className="ghost"
                  style={{ padding: 4 }}
                  onClick={() =>
                    toggleSaved({
                      type: 'unit',
                      id: unit.id,
                      title: `Unit ${unit.number}: ${unit.title}`,
                      subtitle: topicMeta.title,
                      topicId: topicMeta.topic_id,
                      unitId: unit.id,
                    })
                  }
                  title="Bookmark this unit"
                >
                  <Bookmark size={15} fill={unitBookmarked ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>

            {/* 5 Core Steps with consistent icons + pink segmented battery */}
            <div className="stack-sm" style={{ gap: 4 }}>
              {CORE_STEPS.map(({ id, label, Icon }) => {
                const ratio =
                  id === 'understand'
                    ? stepRatios.understand
                    : id === 'language'
                    ? stepRatios.language
                    : id === 'practice'
                    ? stepRatios.practice
                    : id === 'produce'
                    ? stepRatios.produce
                    : stepRatios.summary;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`unit-step-btn ${panel === id ? 'active' : ''}`}
                    onClick={() => switchPanelSticky(id)}
                  >
                    <Icon size={15} />
                    <span>{label}</span>
                    <PinkBattery ratio={ratio} title={`${label} progress`} />
                  </button>
                );
              })}
            </div>

            {/* TOPIC READINGS (Consistent icons + pink segmented battery) */}
            <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 4 }}>
              <div className="eyebrow" style={{ padding: '0 10px 6px' }}>
                Topic Readings
              </div>
              <div className="stack-sm" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`unit-step-btn ${panel === 'reading_guide' || panel === 'readings' ? 'active' : ''}`}
                  onClick={() => switchPanelSticky('reading_guide')}
                >
                  <BookOpen size={15} />
                  <span>Prose Guide</span>
                  <PinkBattery ratio={stepRatios.prose} title="Prose Guide progress" />
                </button>
                <button
                  type="button"
                  className={`unit-step-btn ${panel === 'reading_constructs' ? 'active' : ''}`}
                  onClick={() => switchPanelSticky('reading_constructs')}
                >
                  <Layers size={15} />
                  <span>Constructs</span>
                  <PinkBattery ratio={stepRatios.constructs} title="Constructs progress" />
                </button>
                <button
                  type="button"
                  className={`unit-step-btn ${panel === 'reading_practice' ? 'active' : ''}`}
                  onClick={() => switchPanelSticky('reading_practice')}
                >
                  <Sparkles size={15} />
                  <span>Construct Practice</span>
                  <PinkBattery
                    ratio={stepRatios.constructPractice}
                    title="Construct Practice progress"
                  />
                </button>
              </div>
            </div>

            {/* UNIT RESOURCES */}
            <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 10, marginTop: 4 }}>
              <div className="eyebrow" style={{ padding: '0 10px 6px' }}>
                Resources
              </div>
              <div className="stack-sm" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`unit-step-btn ${panel === 'saved_items' ? 'active' : ''}`}
                  onClick={() => {
                    setPanel('saved_items');
                    scrollUnitTop();
                  }}
                >
                  <Bookmark size={15} />
                  <span>Saved items</span>
                </button>
                <button
                  type="button"
                  className={`unit-step-btn ${panel === 'new_vocab' ? 'active' : ''}`}
                  onClick={() => {
                    setPanel('new_vocab');
                    scrollUnitTop();
                  }}
                >
                  <BookPlus size={15} />
                  <span>New vocabulary</span>
                </button>
              </div>
            </div>
          </div>

          <SidebarFooter />
        </aside>

        {/* Scrollable Right Main Content Pane */}
        <div className="unit-scroll-area" ref={scrollAreaRef}>
          <main className="unit-main">
          {/* STEP 1: UNDERSTAND */}
          {panel === 'understand' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Understand</div>
                <h1 style={{ marginTop: 4 }}>{unit.title}</h1>
              </div>

              {sectionAMd && sectionAMd.length < 3000 && (
                <div className="card-flat stack-sm">
                  <div className="row-between">
                    <span className="eyebrow">Topic Opening Essay</span>
                    <div className="row" style={{ gap: 6 }}>
                      <SpeakButton text={sectionAMd} label="Listen" title="Listen to opening essay" />
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setShowTopicIntro((v) => !v)}
                      >
                        {showTopicIntro ? 'Hide essay' : 'Read opening essay'}
                      </button>
                    </div>
                  </div>
                  {showTopicIntro && <MarkdownRenderer content={sectionAMd} />}
                </div>
              )}

              <section className="card stack-md">
                <div className="row-between">
                  <div className="eyebrow">Core concepts & distinctions</div>
                  <SpeakButton text={unit.knowledge} label="Listen" title="Listen to core concepts" />
                </div>
                <p style={{ fontSize: 16.5, lineHeight: 1.78 }}>{unit.knowledge}</p>
              </section>

              {unit.argumentsText && (
                <section className="card stack-md" style={{ background: 'rgba(247, 243, 236, 0.85)' }}>
                  <div className="row-between">
                    <div className="eyebrow">Competing arguments & nuanced positions</div>
                    <SpeakButton
                      text={unit.argumentsText}
                      label="Listen"
                      title="Listen to competing arguments"
                    />
                  </div>
                  <p style={{ fontSize: 15.5, lineHeight: 1.72 }}>{unit.argumentsText}</p>
                </section>
              )}

              {unit.knowledgeRetrieval.length > 0 && (
                <section className="stack-md">
                  <div className="eyebrow">Knowledge check</div>
                  {unit.knowledgeRetrieval.map((kr, idx) => (
                    <SentenceEditor
                      key={kr.id}
                      itemId={kr.id}
                      kind="knowledge_check"
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      originalPrompt={kr.prompt}
                      modelAnswer={kr.answer}
                    />
                  ))}
                </section>
              )}

              {(unit.referencesText || resolvedRefs.length > 0) && (
                <section className="card-flat stack-sm">
                  <div className="row-between">
                    <div className="eyebrow">Reference direction</div>
                    {unit.referencesText && (
                      <SpeakButton
                        text={unit.referencesText}
                        label="Listen"
                        title="Listen to reference direction"
                      />
                    )}
                  </div>
                  {unit.referencesText && (
                    <p className="muted" style={{ fontSize: 13.5 }}>
                      {unit.referencesText}
                    </p>
                  )}
                  {resolvedRefs.length > 0 && (
                    <div className="stack-sm">
                      {resolvedRefs.map((ref, idx) => (
                        <div key={ref.id || idx} style={{ fontSize: 13.5 }}>
                          {ref.url ? (
                            <a href={ref.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                              {ref.title}
                            </a>
                          ) : (
                            <strong>{ref.title}</strong>
                          )}
                          {ref.scope && <span className="muted"> — {ref.scope}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Understand Notes right at the end — saving a note completes Understand automatically */}
              <section className="card stack-sm">
                <div className="row-between">
                  <div className="eyebrow">Understand notes</div>
                  <span className="muted" style={{ fontSize: 12 }}>
                    Take notes to complete the Understand section
                  </span>
                </div>
                <NoteEditor
                  rows={5}
                  value={unitNoteText}
                  onChange={setUnitNoteText}
                  placeholder="Summarize the key ideas, distinctions, or arguments in your own words..."
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="primary"
                    onClick={handleSaveUnitNote}
                    disabled={!unitNoteText.trim()}
                  >
                    <Save size={14} />
                    Save note
                  </button>
                </div>
              </section>

              <div className="row-between">
                <span className="muted" style={{ fontSize: 12.5 }}>
                  {stepRatios.understand >= 1 ? 'Understand notes saved' : 'Save a note above to complete Understand'}
                </span>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setPanel('language');
                    scrollUnitTop();
                  }}
                >
                  Up next: Vocabulary
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: VOCABULARY */}
          {panel === 'language' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Vocabulary</div>
                <h1 style={{ marginTop: 4 }}>Target expressions</h1>
              </div>

              <div className="stack-md">
                {unit.language.map((item, idx) => {
                  const rec = snapshot.mastery[item.id];
                  const stage: MasteryStage | 0 = rec?.stage ?? 0;
                  const saved = isSaved('vocabulary', item.id);
                  const existingNote = snapshot.notes.find((n) => n.id === `vocab:${item.id}`);
                  const noteLines = extractCleanNotes(item.register, item.register_normalized);

                  return (
                    <article key={item.id} className="card stack-sm" style={{ padding: '16px 20px' }}>
                      <div className="row-between">
                        <div className="row" style={{ flexWrap: 'wrap' }}>
                          <span className="muted" style={{ fontSize: 12 }}>
                            {idx + 1}
                          </span>
                          <h3 style={{ fontSize: 17 }}>{item.target}</h3>
                          {item.register_normalized && (
                            <span className="pill">{item.register_normalized}</span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          {stage > 0 ? (
                            <span
                              className={`mastery-dot stage-${stage}`}
                              title={`${MASTERY_LABELS[stage].title}: ${MASTERY_LABELS[stage].desc}`}
                            >
                              0{stage}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="ghost"
                              style={{ fontSize: 12, padding: '4px 9px' }}
                              onClick={() => {
                                markMastery({
                                  contextId: item.id,
                                  topicId: topicMeta.topic_id,
                                  unitId: unit.id,
                                  target: item.target,
                                  meaning: item.meaning,
                                  minStage: 1,
                                });
                                showToast('Added to Spaced Repetition');
                              }}
                            >
                              Mark understood
                            </button>
                          )}
                          <SpeakButton text={item.target} title="Listen to pronunciation" />
                          <button
                            type="button"
                            className="ghost"
                            style={{ padding: 6 }}
                            onClick={() => openVocabNote(item.id)}
                            title="Add personal note"
                          >
                            <NotebookPen size={15} />
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            style={{ padding: 6 }}
                            onClick={() =>
                              toggleSaved({
                                type: 'vocabulary',
                                id: item.id,
                                title: item.target,
                                subtitle: item.meaning,
                                topicId: topicMeta.topic_id,
                                unitId: unit.id,
                              })
                            }
                            title="Save to My Collection"
                          >
                            <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                      </div>

                      <div style={{ fontSize: 14.5 }}>
                        <strong>Meaning:</strong> {item.meaning}
                      </div>

                      <div
                        className="card-flat row-between"
                        style={{ padding: '9px 13px', background: 'var(--ivory)', fontSize: 14.5, gap: 10 }}
                      >
                        <span>{item.example}</span>
                        <SpeakButton text={item.example} title="Listen to example sentence" />
                      </div>

                      {/* Warm pinkish-beige Notes box (without repeating register bubble) */}
                      {noteLines.length > 0 && (
                        <div className="notes-box">
                          <div className="notes-box-title">Notes</div>
                          {noteLines.map((line, i) => (
                            <div key={i} className="notes-box-line">
                              {line}
                            </div>
                          ))}
                        </div>
                      )}

                      {existingNote && activeVocabNoteId !== item.id && (
                        <div className="pill pill-gold" style={{ justifySelf: 'start', fontWeight: 600 }}>
                          My note: {existingNote.content}
                        </div>
                      )}

                      {activeVocabNoteId === item.id && (
                        <div className="stack-xs" style={{ marginTop: 4 }}>
                          <NoteEditor
                            rows={2}
                            value={vocabNoteDraft}
                            onChange={setVocabNoteDraft}
                            placeholder="Write your own example, pronunciation cue, or reminder..."
                          />
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="primary"
                              disabled={!vocabNoteDraft.trim()}
                              onClick={() => saveVocabNote(item.id, item.target)}
                            >
                              Save note
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => {
                    setPanel('understand');
                    scrollUnitTop();
                  }}
                >
                  <ArrowLeft size={15} />
                  Understand
                </button>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={async () => {
                      for (const item of unit.language) {
                        await markMastery({
                          contextId: item.id,
                          topicId: topicMeta.topic_id,
                          unitId: unit.id,
                          target: item.target,
                          meaning: item.meaning,
                          minStage: 1,
                        });
                      }
                      await completeUnitStep(unit.id, topicMeta.topic_id, 'language', true);
                      playCorrect();
                      showToast('Marked Language as understood & added to Review');
                    }}
                  >
                    <CheckCircle2 size={15} />
                    Mark understood
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setPanel('practice');
                      setPracticeTab('matching');
                      scrollUnitTop();
                    }}
                  >
                    Up next: Practice
                    <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PRACTICE */}
          {panel === 'practice' && (
            <div className="stack-lg">
              <div className="row-between">
                <div>
                  <div className="eyebrow">Unit {unit.number}: Practice</div>
                  <h1 style={{ marginTop: 4 }}>Active drills</h1>
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={practiceTab === 'matching' ? 'active' : ''}
                    onClick={() => setPracticeTab('matching')}
                  >
                    Matching
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'recall' ? 'active' : ''}
                    onClick={() => setPracticeTab('recall')}
                  >
                    Recall
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'precision' ? 'active' : ''}
                    onClick={() => setPracticeTab('precision')}
                  >
                    Precision
                  </button>
                  <button
                    type="button"
                    className={practiceTab === 'rewrites' ? 'active' : ''}
                    onClick={() => setPracticeTab('rewrites')}
                  >
                    Rewrites
                  </button>
                  {unitTransfers.length > 0 && (
                    <button
                      type="button"
                      className={practiceTab === 'transfer' ? 'active' : ''}
                      onClick={() => setPracticeTab('transfer')}
                    >
                      Transfer
                    </button>
                  )}
                  {overlay.meaningDiscrimination.length > 0 && (
                    <button
                      type="button"
                      className={practiceTab === 'meaning' ? 'active' : ''}
                      onClick={() => setPracticeTab('meaning')}
                    >
                      Meaning
                    </button>
                  )}
                </div>
              </div>

              {practiceTab === 'matching' && (
                <MatchingExercise
                  key={unit.id}
                  topicId={topicMeta.topic_id}
                  unitId={unit.id}
                  language={unit.language}
                  options={unit.matchingOptions}
                  matchingKey={unit.matchingKey}
                />
              )}

              {practiceTab === 'recall' && (
                <div className="stack-md">
                  {unit.language.map((item, idx) => {
                    const expected = extractExpectedRecallAnswer(
                      item.example,
                      item.recall_prompt,
                      item.surface_answer,
                      item.target
                    );
                    return (
                      <ShortTextExercise
                        key={item.id}
                        itemId={item.recall_id || `${item.id}-RECALL`}
                        kind="recall"
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        contextId={item.id}
                        eyebrow={String(idx + 1)}
                        meaning={item.meaning}
                        contextPrompt={item.recall_prompt}
                        fullExampleSentence={item.example}
                        canonicalAnswer={expected.canonical}
                        acceptedAnswers={expected.accepted}
                        explanation={item.register}
                        bookmarkType="vocabulary"
                        bookmarkTitle={item.target}
                      />
                    );
                  })}
                </div>
              )}

              {practiceTab === 'precision' && (
                <div className="stack-md">
                  {unit.precision.map((p, idx) => (
                    <ShortTextExercise
                      key={p.id}
                      itemId={p.id}
                      kind="precision"
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      contextPrompt={p.prompt}
                      canonicalAnswer={p.answer}
                      acceptedAnswers={p.accepted_answers}
                      explanation={p.note}
                    />
                  ))}
                </div>
              )}

              {practiceTab === 'rewrites' && (
                <WritingSentenceBatchSection
                  key={`rw-${unit.id}`}
                  kind="rewrite"
                  topicId={topicMeta.topic_id}
                  topicTitle={topicMeta.title}
                  unitId={unit.id}
                  items={unit.rewrites.map((rw, idx) => {
                    const linkedLang = rw.language_id ? languageById[rw.language_id] : undefined;
                    const stageStr = rw.practice_stage || rw.practiceStage || '';
                    const stageBadge = stageStr.toLowerCase().includes('new-context')
                      ? 'New context'
                      : undefined;
                    return {
                      itemId: rw.id,
                      eyebrow: String(idx + 1),
                      badgeText: stageBadge,
                      prompt: rw.prompt,
                      cue: rw.cue,
                      modelAnswer: rw.answer,
                      guidance: rw.note,
                      contextId: rw.language_id,
                      targetLabel: linkedLang?.target,
                    };
                  })}
                />
              )}

              {practiceTab === 'transfer' && (
                <WritingSentenceBatchSection
                  key={`tr-${unit.id}`}
                  kind="transfer"
                  topicId={topicMeta.topic_id}
                  topicTitle={topicMeta.title}
                  unitId={unit.id}
                  items={unitTransfers.map((tr, idx) => {
                    const targetItem = languageById[tr.target_context_id];
                    return {
                      itemId: tr.id,
                      eyebrow: String(idx + 1),
                      badgeText: `New context: ${tr.new_context}`,
                      prompt: tr.prompt,
                      cue: tr.optional_cue || targetItem?.target,
                      hideCueByDefault: tr.cue_mode === 'uncued',
                      modelAnswer: tr.example_answer,
                      guidance: tr.assessment_guidance,
                      contextId: tr.target_context_id,
                      targetLabel: targetItem?.target,
                    };
                  })}
                />
              )}

              {practiceTab === 'meaning' && (
                <div className="stack-md">
                  {overlay.meaningDiscrimination.map((md, idx) => (
                    <ChoiceExercise
                      key={md.id}
                      itemId={md.id}
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      prompt={md.prompt}
                      options={md.options.map((opt) => ({ value: opt, label: opt }))}
                      correctValue={md.answer}
                      note={md.note}
                    />
                  ))}
                </div>
              )}

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => {
                    if (currentPracticeIdx > 0) {
                      setPracticeTab(availablePracticeTabs[currentPracticeIdx - 1].id);
                      scrollUnitTop();
                    } else {
                      setPanel('language');
                      scrollUnitTop();
                    }
                  }}
                >
                  <ArrowLeft size={15} />
                  {currentPracticeIdx > 0
                    ? availablePracticeTabs[currentPracticeIdx - 1].label
                    : 'Vocabulary'}
                </button>
                {nextPracticeTab ? (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setPracticeTab(nextPracticeTab.id);
                      scrollUnitTop();
                    }}
                  >
                    Up next: {nextPracticeTab.label}
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setPanel('produce');
                      scrollUnitTop();
                    }}
                  >
                    Up next: Produce
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: PRODUCE */}
          {panel === 'produce' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Produce</div>
                <h1 style={{ marginTop: 4 }}>Independent writing & speaking</h1>
              </div>

              {unit.bridge && (
                <section className="card-flat" style={{ background: 'var(--ivory)' }}>
                  <div className="eyebrow">Bridge sentence</div>
                  <p style={{ marginTop: 6, fontStyle: 'italic', fontSize: 15.5 }}>{unit.bridge}</p>
                </section>
              )}

              {unit.craft && (
                <section className="stack-sm">
                  <LongTextEditor
                    key={unit.craft.id}
                    promptId={unit.craft.id}
                    topicId={topicMeta.topic_id}
                    unitId={unit.id}
                    eyebrow="Craft"
                    operation={unit.craft.operation}
                    prompt={unit.craft.prompt}
                    extraGuidance={unit.craft.guidance}
                    suggestedLanguage={unit.language.slice(0, 6)}
                  />
                </section>
              )}

              <section className="stack-md">
                <h2>Writing</h2>
                {unit.writing.map((w, idx) => {
                  const suggested = (w.optional_language_ids || [])
                    .map((id) => languageById[id])
                    .filter(Boolean);
                  return (
                    <LongTextEditor
                      key={w.id}
                      promptId={w.id}
                      topicId={topicMeta.topic_id}
                      unitId={unit.id}
                      eyebrow={String(idx + 1)}
                      operation={w.operation}
                      prompt={w.prompt}
                      suggestedLanguage={suggested}
                    />
                  );
                })}
              </section>

              {unitNichePrompts.length > 0 && (
                <section className="stack-md">
                  <h2>Extended prompts</h2>
                  {unitNichePrompts.map((nq, idx) => {
                    const suggested = (nq.optional_language_ids || [])
                      .map((id) => languageById[id])
                      .filter(Boolean);
                    return (
                      <LongTextEditor
                        key={nq.id}
                        promptId={nq.id}
                        topicId={topicMeta.topic_id}
                        unitId={unit.id}
                        eyebrow={String(idx + 1)}
                        operation={nq.theme}
                        prompt={nq.prompt}
                        extraGuidance={nq.argument_distinction}
                        suggestedLanguage={suggested}
                      />
                    );
                  })}
                </section>
              )}

              {unitBridgeTasks.length > 0 && (
                <section className="stack-md">
                  <h2>Bridge & synthesis</h2>
                  <WritingSentenceBatchSection
                    key={`bt-${unit.id}`}
                    kind="transfer"
                    topicId={topicMeta.topic_id}
                    topicTitle={topicMeta.title}
                    unitId={unit.id}
                    items={unitBridgeTasks.map((bt, idx) => ({
                      itemId: bt.id,
                      eyebrow: String(idx + 1),
                      badgeText: bt.label,
                      prompt: bt.prompt,
                      modelAnswer: bt.answer,
                    }))}
                  />
                </section>
              )}

              <section className="stack-md">
                <h2>Speaking</h2>
                {unit.speaking.map((s, idx) => (
                  <AudioRecorder
                    key={s.id}
                    promptId={s.id}
                    topicId={topicMeta.topic_id}
                    topicTitle={topicMeta.title}
                    unitId={unit.id}
                    eyebrow={String(idx + 1)}
                    prompt={s.prompt}
                    targetPhrases={unit.language.slice(0, 8).map((l) => l.target)}
                  />
                ))}
              </section>

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => {
                    setPanel('practice');
                    scrollUnitTop();
                  }}
                >
                  <ArrowLeft size={15} />
                  Practice
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setPanel('summary');
                    scrollUnitTop();
                  }}
                >
                  Up next: Summary
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: SUMMARY */}
          {panel === 'summary' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Summary</div>
                <h1 style={{ marginTop: 4 }}>Answers & model writing</h1>
              </div>

              {!summaryUnlocked && !hasUnitAttempt ? (
                <div className="card stack-md" style={{ background: 'rgba(255, 245, 194, 0.45)' }}>
                  <div className="row">
                    <Lock size={18} />
                    <h3>Try practicing or writing first</h3>
                  </div>
                  <p className="muted" style={{ fontSize: 14.5 }}>
                    Attempt at least one exercise or writing task before checking Section F models.
                  </p>
                  <div className="row">
                    <button type="button" className="primary" onClick={() => setPanel('practice')}>
                      Go to Practice
                    </button>
                    <button type="button" onClick={() => setSummaryUnlocked(true)}>
                      <Eye size={14} />
                      Reveal answers anyway
                    </button>
                  </div>
                </div>
              ) : (
                <div className="stack-lg">
                  {unitSectionFSlice ? (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Unit {unit.number} Answer Key
                      </div>
                      <MarkdownRenderer content={unitSectionFSlice} />
                    </section>
                  ) : (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Section F Answer Key
                      </div>
                      <MarkdownRenderer content={sectionFMd} />
                    </section>
                  )}

                  {modelsMd && (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Topic Anchor Models
                      </div>
                      <MarkdownRenderer content={modelsMd} />
                    </section>
                  )}

                  {overlay.spokenModelsMarkdown && (
                    <section className="card">
                      <div className="eyebrow" style={{ marginBottom: 10 }}>
                        Spoken Models
                      </div>
                      <MarkdownRenderer content={overlay.spokenModelsMarkdown} />
                    </section>
                  )}
                </div>
              )}

              <div className="row-between">
                <button
                  type="button"
                  onClick={() => completeUnitStep(unit.id, topicMeta.topic_id, 'summary', !isStepDone('summary'))}
                >
                  <CheckCircle2 size={15} />
                  {isStepDone('summary') ? 'Unit completed' : 'Mark Unit Summary complete'}
                </button>
                {unitIndex < overlay.units.length - 1 && (
                  <button
                    type="button"
                    className="primary"
                    onClick={async () => {
                      await completeUnitStep(unit.id, topicMeta.topic_id, 'summary', true);
                      handleUnitChange(unitIndex + 1);
                    }}
                  >
                    Next unit: Unit {overlay.units[unitIndex + 1].number}
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TOPIC READINGS AREA (Shows only the chosen tab; sidebar handles switching) */}
          {(panel === 'readings' ||
            panel === 'reading_guide' ||
            panel === 'reading_constructs' ||
            panel === 'reading_practice') && (
            <TopicReadingHub
              overlay={overlay}
              sectionBMd={sectionBMd}
              showTabSwitcher={false}
              initialSubTab={
                panel === 'reading_constructs'
                  ? 'constructs'
                  : panel === 'reading_practice'
                  ? 'practice'
                  : 'guide'
              }
              onSubTabChange={(next: ReadingSubTab) => {
                setPanel(
                  next === 'constructs'
                    ? 'reading_constructs'
                    : next === 'practice'
                    ? 'reading_practice'
                    : 'reading_guide'
                );
              }}
            />
          )}

          {/* RESOURCE: UNIT NOTES (All notes across Understand, Vocabulary, Reading, Constructs + Add note) */}
          {panel === 'unit_notes' && (
            <div className="stack-lg">
              <div>
                <div className="eyebrow">Unit {unit.number}: Notes</div>
                <h1 style={{ marginTop: 4 }}>Unit notes</h1>
              </div>

              {/* Add any custom note right inside the unit */}
              <div className="card stack-sm">
                <div className="eyebrow">Add note</div>
                <input
                  type="text"
                  value={newExtraTitle}
                  onChange={(e) => setNewExtraTitle(e.target.value)}
                  placeholder="Optional title (e.g., Pronunciation tip, grammar cue)..."
                />
                <NoteEditor
                  rows={3}
                  value={newExtraBody}
                  onChange={setNewExtraBody}
                  placeholder="Jot down anything for this unit — pronunciation notes, silly reminders, personal examples..."
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="primary"
                    disabled={!newExtraBody.trim()}
                    onClick={handleAddExtraUnitNote}
                  >
                    <Plus size={14} />
                    Add note
                  </button>
                </div>
              </div>

              {/* All synced notes from Understand, Vocabulary, Prose Guide, Constructs & Custom */}
              <div className="stack-sm">
                <div className="eyebrow">All notes in this unit & topic</div>
                {unitAllNotes.length === 0 ? (
                  <div className="card">
                    <p className="muted">
                      No notes saved here yet. Add one above, or write notes in Understand, Vocabulary, Prose Guide, or Constructs; they all appear here automatically.
                    </p>
                  </div>
                ) : (
                  unitAllNotes.map((n) => (
                    <article key={n.id} className="card stack-sm" style={{ padding: '14px 18px' }}>
                      <div className="row-between">
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <span className="pill">{n.scope}</span>
                          <strong>{n.title}</strong>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            {new Date(n.updatedAt).toLocaleDateString()}
                          </span>
                          <button
                            type="button"
                            className="ghost"
                            style={{ padding: 5 }}
                            onClick={() => removeNote(n.id)}
                            title="Delete note"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      <p style={{ whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.65 }}>
                        {n.content}
                      </p>
                    </article>
                  ))
                )}
              </div>
            </div>
          )}

          {/* RESOURCE: SAVED ITEMS */}
          {panel === 'saved_items' && (
            <div className="stack-md">
              <div>
                <div className="eyebrow">Unit {unit.number}: Saved</div>
                <h1 style={{ marginTop: 4 }}>Saved items</h1>
              </div>
              {unitSavedItems.length === 0 ? (
                <div className="card">
                  <p className="muted">
                    Bookmark expressions, rewrites, or the unit itself to keep quick references here.
                  </p>
                </div>
              ) : (
                <div className="stack-sm">
                  {unitSavedItems.map((b) => (
                    <div key={b.key} className="card-flat row-between">
                      <div>
                        <span className="eyebrow">{b.type}</span>
                        <div style={{ fontWeight: 700 }}>{b.title}</div>
                        {b.subtitle && (
                          <div className="muted" style={{ fontSize: 13.5 }}>
                            {b.subtitle}
                          </div>
                        )}
                      </div>
                      <button type="button" className="ghost" onClick={() => toggleSaved(b)}>
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* RESOURCE: NEW VOCABULARY */}
          {panel === 'new_vocab' && (
            <CustomVocabList
              surface="writing"
              topicId={topicMeta.topic_id}
              unitId={unit.id}
              contextLabel={`${topicMeta.title} — Unit ${unit.number}`}
              embedded
            />
          )}
          </main>
        </div>
      </div>
    </div>
  );
}
