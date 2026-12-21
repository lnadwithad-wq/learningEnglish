/**
 * LearnerContext.tsx
 *
 * Why React Context here?
 * Almost every screen needs to read or update the same learner data (bookmarks,
 * mastery stage, completed unit steps, study timer). Putting it in one Context
 * means when you bookmark a phrase inside a Unit, "My Collection" and "Today"
 * update immediately without refreshing the page.
 */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  addSpacedItem,
  addStudySeconds,
  computeNextReviewTransition,
  DEFAULT_WEEKLY_PLAN,
  deleteAttempts,
  deleteErrorLog,
  deleteNote,
  deletePortfolioEntry,
  deleteSpacedItem,
  exportLearnerBackup,
  getLocalDateKey,
  importLearnerBackup,
  loadLearnerSnapshot,
  markErrorLogReviewed,
  markNoteReviewed,
  markSpacedItemReviewed,
  recordAttempt,
  resetErrorLogToToday,
  resetNoteToToday,
  resetSpacedItemToToday,
  saveErrorLog,
  saveNote,
  savePortfolioEntry,
  setDayPlannedMinutes,
  setSetting,
  setUnitStepCompleted,
  snoozeErrorLogToTomorrow,
  snoozeNoteToTomorrow,
  snoozeSpacedItemToTomorrow,
  SR_GRADUATED_STAGE,
  SR_INTERVALS,
  toggleBookmark,
  upsertMastery,
  type AttemptRecord,
  type BookmarkRecord,
  type CustomVocabEntry,
  type ErrorLogEntry,
  type LastLocation,
  type LastSpeakingLocation,
  type LearnerSnapshot,
  type MasteryStage,
  type NoteRecord,
  type PortfolioEntry,
  type UnitStepId,
  type WeeklyPlan,
} from '../data/learnerDb';
import type { SpeakingAiFeedback, SpeakingReviewQueueItem } from '../types/speaking';
import type {
  WritingParagraphFeedback,
  WritingReviewQueueItem,
  WritingSentenceFeedback,
} from '../types/writingAi';
import { setGlobalSoundEnabled } from '../utils/soundEngine';

export interface ActiveGradingJob {
  id: string;
  kind: 'writing' | 'speaking';
  label: string;
  progress: number;
  done: boolean;
  error?: string;
}

interface LearnerContextValue {
  ready: boolean;
  snapshot: LearnerSnapshot;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  activeGradingJobs: ActiveGradingJob[];
  runGradingJob: <T>(
    jobId: string,
    kind: 'writing' | 'speaking',
    label: string,
    task: () => Promise<T>
  ) => Promise<T>;
  timerRunning: boolean;
  sessionSeconds: number;
  todayTotalSeconds: number;
  toggleTimer: () => void;
  logManualMinutes: (minutes: number, dateKey?: string) => Promise<void>;
  updateWeeklyPlan: (plan: WeeklyPlan) => Promise<void>;
  updateDayPlan: (dateKey: string, minutes: number) => Promise<void>;
  markMastery: (params: {
    contextId: string;
    topicId: string;
    unitId: string;
    target: string;
    meaning?: string;
    minStage?: MasteryStage;
    exactStage?: MasteryStage;
    outcome?: 'correct' | 'assisted' | 'wrong';
  }) => Promise<void>;
  logAttempt: (attempt: Omit<AttemptRecord, 'updatedAt'>) => Promise<void>;
  clearAttempts: (itemIds: string[]) => Promise<void>;
  completeUnitStep: (
    unitId: string,
    topicId: string,
    step: UnitStepId,
    completed?: boolean
  ) => Promise<void>;
  toggleSaved: (item: Omit<BookmarkRecord, 'key' | 'createdAt'>) => Promise<boolean>;
  isSaved: (type: BookmarkRecord['type'], id: string) => boolean;
  upsertNote: (note: Omit<NoteRecord, 'updatedAt'>) => Promise<void>;
  reviewNote: (id: string) => Promise<void>;
  resetNote: (id: string) => Promise<void>;
  snoozeNote: (id: string) => Promise<void>;
  removeNote: (id: string) => Promise<void>;
  upsertErrorLog: (
    entry: Omit<
      ErrorLogEntry,
      'createdAt' | 'updatedAt' | 'reviewStageIndex' | 'nextReviewDate' | 'lastReviewedDate'
    > & {
      createdAt?: number;
      reviewStageIndex?: number;
      nextReviewDate?: string;
      lastReviewedDate?: string;
    }
  ) => Promise<void>;
  reviewErrorLog: (id: string) => Promise<void>;
  resetErrorLog: (id: string) => Promise<void>;
  snoozeErrorLog: (id: string) => Promise<void>;
  removeErrorLog: (id: string) => Promise<void>;
  upsertPortfolio: (
    entry: Omit<PortfolioEntry, 'createdAt' | 'updatedAt'> & { createdAt?: number }
  ) => Promise<void>;
  removePortfolio: (id: string) => Promise<void>;
  updateLastLocation: (loc: LastLocation) => Promise<void>;
  updateLastSpeakingLocation: (loc: LastSpeakingLocation) => Promise<void>;
  saveSpeakingFeedbackBatch: (entries: Record<string, SpeakingAiFeedback>) => Promise<void>;
  clearSpeakingFeedbackKeys: (keys: string[]) => Promise<void>;
  pushSpeakingReview: (
    item: SpeakingReviewQueueItem,
    options?: { advanceToNextSrDay?: boolean }
  ) => Promise<void>;
  advanceSpeakingReview: (
    queueId: string,
    updatedFeedback?: SpeakingAiFeedback
  ) => Promise<void>;
  resetSpeakingReviewToToday: (queueId: string) => Promise<void>;
  removeSpeakingReview: (queueId: string) => Promise<void>;
  saveWritingSentenceFeedbackBatch: (
    entries: Record<string, WritingSentenceFeedback>
  ) => Promise<void>;
  clearWritingSentenceFeedbackKeys: (keys: string[]) => Promise<void>;
  saveWritingParagraphFeedback: (
    promptId: string,
    feedback: WritingParagraphFeedback
  ) => Promise<void>;
  saveWritingGradingNote: (promptId: string, note: string) => Promise<void>;
  saveWritingDraft: (draftKey: string, text: string) => Promise<void>;
  upsertCustomVocab: (
    entry: Omit<
      CustomVocabEntry,
      'createdAt' | 'updatedAt' | 'reviewStageIndex' | 'nextReviewDate' | 'lastReviewedDate'
    > & {
      createdAt?: number;
      reviewStageIndex?: number;
      nextReviewDate?: string;
      lastReviewedDate?: string;
    }
  ) => Promise<CustomVocabEntry>;
  updateCustomVocabNote: (id: string, personalNote: string) => Promise<void>;
  reviewCustomVocab: (id: string) => Promise<void>;
  resetCustomVocab: (id: string) => Promise<void>;
  snoozeCustomVocab: (id: string) => Promise<void>;
  removeCustomVocab: (id: string) => Promise<void>;
  pushWritingReview: (
    item: WritingReviewQueueItem,
    options?: { advanceToNextSrDay?: boolean }
  ) => Promise<void>;
  advanceWritingReview: (
    queueId: string,
    updatedFeedback?: WritingSentenceFeedback
  ) => Promise<void>;
  resetWritingReviewToToday: (queueId: string) => Promise<void>;
  removeWritingReview: (queueId: string) => Promise<void>;
  setTopicCover: (topicId: string, dataUrl: string | null) => Promise<void>;
  createSpacedItem: (text: string) => Promise<void>;
  reviewSpacedItem: (id: string) => Promise<void>;
  resetSpacedItem: (id: string) => Promise<void>;
  snoozeSpacedItem: (id: string) => Promise<void>;
  removeSpacedItem: (id: string) => Promise<void>;
  soundEnabled: boolean;
  toggleSound: () => Promise<void>;
  exportBackup: () => Promise<string>;
  importBackup: (json: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const EMPTY_SNAPSHOT: LearnerSnapshot = {
  mastery: {},
  unitSteps: {},
  attempts: {},
  bookmarks: {},
  notes: [],
  portfolio: [],
  errorLogs: [],
  studyLogs: {},
  weeklyPlan: DEFAULT_WEEKLY_PLAN,
  lastLocation: null,
  topicCovers: {},
  spacedItems: [],
  soundEnabled: true,
  lastSpeakingLocation: null,
  speakingReviewQueue: [],
  speakingFeedback: {},
  writingReviewQueue: [],
  writingSentenceFeedback: {},
  writingParagraphFeedback: {},
  writingGradingNotes: {},
  writingDrafts: {},
  customVocab: [],
};

const LearnerContext = createContext<LearnerContextValue | null>(null);
const SYNC_CHANNEL_NAME = 'advanced-english-v4-sync';

export function LearnerProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<LearnerSnapshot>(EMPTY_SNAPSHOT);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [tabActive, setTabActive] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const timerRunning = tabActive && !manuallyPaused;
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [activeGradingJobs, setActiveGradingJobs] = useState<ActiveGradingJob[]>([]);
  const pendingFlushRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    const snap = await loadLearnerSnapshot();
    setGlobalSoundEnabled(snap.soundEnabled);
    setSnapshot(snap);
    setReady(true);
  }, []);

  const notifyOtherTabs = useCallback(() => {
    try {
      channelRef.current?.postMessage({ type: 'sync', at: Date.now() });
    } catch {
      // BroadcastChannel unsupported or closed
    }
  }, []);

  useEffect(() => {
    refresh();
    // Ask Chrome to treat this study DB as persistent storage so it isn't auto-evicted
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }

    // Real-time sync across all open Chrome tabs on the same site (no account needed)
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channelRef.current = channel;
      channel.onmessage = () => {
        refresh();
      };
    }

    // Auto-track active tab presence: pause automatically when switching tabs/apps, resume when returning
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible';
      setTabActive(visible);
      if (visible) {
        refresh();
      }
    };
    const handleWindowFocus = () => {
      if (document.visibilityState === 'visible') {
        setTabActive(true);
      }
    };
    const handleWindowBlur = () => {
      setTabActive(false);
    };
    const handlePageHide = () => {
      setTabActive(false);
      if (pendingFlushRef.current > 0) {
        const delta = pendingFlushRef.current;
        pendingFlushRef.current = 0;
        addStudySeconds(delta).catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
      channel?.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [refresh]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2600);
  }, []);

  // Background AI grading runner: survives tab switches and drives the cute running bear bars!
  const runGradingJob = useCallback<LearnerContextValue['runGradingJob']>(
    async (jobId, kind, label, task) => {
      setActiveGradingJobs((prev) => [
        ...prev.filter((j) => j.id !== jobId),
        { id: jobId, kind, label, progress: 12, done: false },
      ]);

      const tickId = window.setInterval(() => {
        setActiveGradingJobs((prev) =>
          prev.map((j) => {
            if (j.id !== jobId || j.done) return j;
            // Smoothly ease toward 92% while waiting on Gemini
            const step = j.progress < 45 ? 7 : j.progress < 75 ? 4 : 1.5;
            return { ...j, progress: Math.min(92, j.progress + step) };
          })
        );
      }, 420);

      try {
        const result = await task();
        window.clearInterval(tickId);
        setActiveGradingJobs((prev) =>
          prev.map((j) =>
            j.id === jobId ? { ...j, progress: 100, done: true, label: 'Feedback ready' } : j
          )
        );
        window.setTimeout(() => {
          setActiveGradingJobs((prev) => prev.filter((j) => j.id !== jobId));
        }, 1600);
        return result;
      } catch (err) {
        window.clearInterval(tickId);
        setActiveGradingJobs((prev) => prev.filter((j) => j.id !== jobId));
        showToast('Grading timed out or failed — please try again');
        throw err;
      }
    },
    [showToast]
  );

  // Flush study timer every 15 seconds while running so time is never lost
  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(async () => {
      setSessionSeconds((s) => s + 1);
      pendingFlushRef.current += 1;
      if (pendingFlushRef.current >= 15) {
        const delta = pendingFlushRef.current;
        pendingFlushRef.current = 0;
        const updated = await addStudySeconds(delta);
        setSnapshot((prev) => ({
          ...prev,
          studyLogs: { ...prev.studyLogs, [updated.date]: updated },
        }));
        notifyOtherTabs();
      }
    }, 1000);
    return () => {
      window.clearInterval(id);
      if (pendingFlushRef.current > 0) {
        const delta = pendingFlushRef.current;
        pendingFlushRef.current = 0;
        addStudySeconds(delta).then((updated) => {
          setSnapshot((prev) => ({
            ...prev,
            studyLogs: { ...prev.studyLogs, [updated.date]: updated },
          }));
          notifyOtherTabs();
        });
      }
    };
  }, [timerRunning, notifyOtherTabs]);

  const toggleTimer = useCallback(() => {
    setManuallyPaused((p) => {
      const nextPaused = !p;
      if (!nextPaused) setTabActive(true);
      return nextPaused;
    });
  }, []);

  const todayKey = getLocalDateKey();
  const todayLogged = snapshot.studyLogs[todayKey]?.secondsStudied ?? 0;
  const todayTotalSeconds = todayLogged + pendingFlushRef.current;

  const logManualMinutes = useCallback(
    async (minutes: number, dateKey?: string) => {
      const updated = await addStudySeconds(minutes * 60, dateKey ?? getLocalDateKey());
      setSnapshot((prev) => ({
        ...prev,
        studyLogs: { ...prev.studyLogs, [updated.date]: updated },
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const updateWeeklyPlan = useCallback(
    async (plan: WeeklyPlan) => {
      await setSetting('weeklyPlan', plan);
      setSnapshot((prev) => ({ ...prev, weeklyPlan: plan }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const updateDayPlan = useCallback(
    async (dateKey: string, minutes: number) => {
      await setDayPlannedMinutes(dateKey, minutes);
      setSnapshot((prev) => {
        const existing = prev.studyLogs[dateKey] ?? { date: dateKey, secondsStudied: 0 };
        return {
          ...prev,
          studyLogs: {
            ...prev.studyLogs,
            [dateKey]: { ...existing, plannedMinutes: minutes },
          },
        };
      });
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const markMastery = useCallback<LearnerContextValue['markMastery']>(
    async (params) => {
      const rec = await upsertMastery(params);
      setSnapshot((prev) => ({
        ...prev,
        mastery: { ...prev.mastery, [rec.contextId]: rec },
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const logAttempt = useCallback<LearnerContextValue['logAttempt']>(
    async (attempt) => {
      const full = await recordAttempt(attempt);
      setSnapshot((prev) => ({
        ...prev,
        attempts: { ...prev.attempts, [full.itemId]: full },
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const clearAttempts = useCallback(
    async (itemIds: string[]) => {
      if (itemIds.length === 0) return;
      await deleteAttempts(itemIds);
      const toRemove = new Set(itemIds);
      setSnapshot((prev) => {
        const next = { ...prev.attempts };
        for (const id of toRemove) delete next[id];
        return { ...prev, attempts: next };
      });
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const completeUnitStep = useCallback<LearnerContextValue['completeUnitStep']>(
    async (unitId, topicId, step, completed = true) => {
      await setUnitStepCompleted(unitId, topicId, step, completed);
      const key = `${unitId}:${step}`;
      setSnapshot((prev) => ({
        ...prev,
        unitSteps: {
          ...prev.unitSteps,
          [key]: { key, unitId, topicId, step, completed, updatedAt: Date.now() },
        },
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const toggleSaved = useCallback<LearnerContextValue['toggleSaved']>(
    async (item) => {
      const saved = await toggleBookmark(item);
      const key = `${item.type}:${item.id}`;
      setSnapshot((prev) => {
        const next = { ...prev.bookmarks };
        if (saved) {
          next[key] = { ...item, key, createdAt: Date.now() };
        } else {
          delete next[key];
        }
        return { ...prev, bookmarks: next };
      });
      notifyOtherTabs();
      showToast(saved ? 'Saved to My Collection' : 'Removed from My Collection');
      return saved;
    },
    [showToast, notifyOtherTabs]
  );

  const isSaved = useCallback(
    (type: BookmarkRecord['type'], id: string) => Boolean(snapshot.bookmarks[`${type}:${id}`]),
    [snapshot.bookmarks]
  );

  const upsertNote = useCallback<LearnerContextValue['upsertNote']>(
    async (note) => {
      const saved = await saveNote(note);
      setSnapshot((prev) => ({
        ...prev,
        notes: [saved, ...prev.notes.filter((n) => n.id !== saved.id)],
        spacedItems: saved.linkedSpacedId
          ? prev.spacedItems.map((it) =>
              it.id === saved.linkedSpacedId ? { ...it, text: saved.content.trim() } : it
            )
          : prev.spacedItems,
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const reviewNote = useCallback(
    async (id: string) => {
      const updated = await markNoteReviewed(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? updated : n)),
      }));
      notifyOtherTabs();
      showToast(
        (updated.reviewStageIndex ?? 0) >= SR_INTERVALS.length
          ? 'Completed 30-day cycle'
          : 'Note reviewed'
      );
    },
    [notifyOtherTabs, showToast]
  );

  const resetNote = useCallback(
    async (id: string) => {
      const updated = await resetNoteToToday(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? updated : n)),
      }));
      notifyOtherTabs();
      showToast('Reset to review again today');
    },
    [notifyOtherTabs, showToast]
  );

  const snoozeNote = useCallback(
    async (id: string) => {
      const updated = await snoozeNoteToTomorrow(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? updated : n)),
      }));
      notifyOtherTabs();
      showToast('Moved to tomorrow');
    },
    [notifyOtherTabs, showToast]
  );

  const removeNote = useCallback(
    async (id: string) => {
      const target = snapshot.notes.find((n) => n.id === id);
      await deleteNote(id);
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.filter((n) => n.id !== id),
        spacedItems: target?.linkedSpacedId
          ? prev.spacedItems.filter((it) => it.id !== target.linkedSpacedId)
          : prev.spacedItems,
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs, snapshot.notes]
  );

  const upsertErrorLog = useCallback<LearnerContextValue['upsertErrorLog']>(
    async (entry) => {
      const saved = await saveErrorLog(entry);
      setSnapshot((prev) => ({
        ...prev,
        errorLogs: [saved, ...prev.errorLogs.filter((e) => e.id !== saved.id)].sort(
          (a, b) => b.createdAt - a.createdAt
        ),
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const reviewErrorLog = useCallback(
    async (id: string) => {
      const updated = await markErrorLogReviewed(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        errorLogs: prev.errorLogs.map((e) => (e.id === id ? updated : e)),
      }));
      notifyOtherTabs();
      showToast(
        updated.reviewStageIndex >= SR_GRADUATED_STAGE
          ? 'Completed 30-day cycle'
          : 'Scheduled for next review'
      );
    },
    [notifyOtherTabs, showToast]
  );

  const resetErrorLog = useCallback(
    async (id: string) => {
      const updated = await resetErrorLogToToday(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        errorLogs: prev.errorLogs.map((e) => (e.id === id ? updated : e)),
      }));
      notifyOtherTabs();
      showToast('Reset to review again today');
    },
    [notifyOtherTabs, showToast]
  );

  const snoozeErrorLog = useCallback(
    async (id: string) => {
      const updated = await snoozeErrorLogToTomorrow(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        errorLogs: prev.errorLogs.map((e) => (e.id === id ? updated : e)),
      }));
      notifyOtherTabs();
      showToast('Moved to tomorrow');
    },
    [notifyOtherTabs, showToast]
  );

  const removeErrorLog = useCallback(
    async (id: string) => {
      await deleteErrorLog(id);
      setSnapshot((prev) => ({
        ...prev,
        errorLogs: prev.errorLogs.filter((e) => e.id !== id),
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const upsertPortfolio = useCallback<LearnerContextValue['upsertPortfolio']>(
    async (entry) => {
      const saved = await savePortfolioEntry(entry);
      setSnapshot((prev) => ({
        ...prev,
        portfolio: [saved, ...prev.portfolio.filter((p) => p.id !== saved.id)],
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const removePortfolio = useCallback(
    async (id: string) => {
      await deletePortfolioEntry(id);
      setSnapshot((prev) => ({
        ...prev,
        portfolio: prev.portfolio.filter((p) => p.id !== id),
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const updateLastLocation = useCallback(
    async (loc: LastLocation) => {
      await setSetting('lastLocation', loc);
      setSnapshot((prev) => ({ ...prev, lastLocation: loc }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const updateLastSpeakingLocation = useCallback(
    async (loc: LastSpeakingLocation) => {
      await setSetting('lastSpeakingLocation', loc);
      setSnapshot((prev) => ({ ...prev, lastSpeakingLocation: loc }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const saveSpeakingFeedbackBatch = useCallback(
    async (entries: Record<string, SpeakingAiFeedback>) => {
      setSnapshot((prev) => {
        const next = { ...prev.speakingFeedback, ...entries };
        setSetting('speakingFeedback', next).then(notifyOtherTabs);
        return { ...prev, speakingFeedback: next };
      });
    },
    [notifyOtherTabs]
  );

  const clearSpeakingFeedbackKeys = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) return;
      setSnapshot((prev) => {
        const next = { ...prev.speakingFeedback };
        for (const k of keys) delete next[k];
        setSetting('speakingFeedback', next).then(notifyOtherTabs);
        return { ...prev, speakingFeedback: next };
      });
    },
    [notifyOtherTabs]
  );

  const pushSpeakingReview = useCallback(
    async (item: SpeakingReviewQueueItem, options?: { advanceToNextSrDay?: boolean }) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const existing = prev.speakingReviewQueue.find((q) => q.queue_id === item.queue_id);
        let reviewStageIndex = item.reviewStageIndex ?? existing?.reviewStageIndex ?? 0;
        let nextReviewDate: string | undefined =
          item.nextReviewDate ?? existing?.nextReviewDate ?? today;
        let lastReviewedDate = item.lastReviewedDate ?? existing?.lastReviewedDate;

        if (options?.advanceToNextSrDay) {
          const tr = computeNextReviewTransition({
            currentStage: existing?.reviewStageIndex ?? 0,
            currentNextReviewDate: existing?.nextReviewDate,
            lastReviewedDate: existing?.lastReviewedDate,
            outcome: 'pass',
            todayKey: today,
            allowSameDayAdvance: true,
          });
          reviewStageIndex = tr.stageIndex;
          nextReviewDate = tr.nextReviewDate;
          lastReviewedDate = tr.lastReviewedDate;
        } else {
          // Explicit push to review (e.g., "Send to Review" on context transfer) -> due today (+0d)
          reviewStageIndex = 0;
          nextReviewDate = today;
          lastReviewedDate = undefined;
        }

        const merged: SpeakingReviewQueueItem = {
          ...item,
          reviewStageIndex,
          nextReviewDate,
          lastReviewedDate,
        };
        const next = [merged, ...prev.speakingReviewQueue.filter((q) => q.queue_id !== item.queue_id)];
        try {
          localStorage.setItem('speaking_review_queue', JSON.stringify(next));
        } catch {
          // ignore
        }
        setSetting('speakingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, speakingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const advanceSpeakingReview = useCallback(
    async (queueId: string, updatedFeedback?: SpeakingAiFeedback) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = prev.speakingReviewQueue.map((q) => {
          if (q.queue_id !== queueId) return q;
          const tr = computeNextReviewTransition({
            currentStage: q.reviewStageIndex ?? 0,
            currentNextReviewDate: q.nextReviewDate,
            lastReviewedDate: q.lastReviewedDate,
            outcome: 'pass',
            todayKey: today,
            allowSameDayAdvance: Boolean(updatedFeedback),
          });
          return {
            ...q,
            last_status: updatedFeedback ? updatedFeedback.status : q.last_status,
            saved_feedback: updatedFeedback ?? q.saved_feedback,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
          };
        });
        try {
          localStorage.setItem('speaking_review_queue', JSON.stringify(next));
        } catch {
          // ignore
        }
        setSetting('speakingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, speakingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const resetSpeakingReviewToToday = useCallback(
    async (queueId: string) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = prev.speakingReviewQueue.map((q) => {
          if (q.queue_id !== queueId) return q;
          const tr = computeNextReviewTransition({
            currentStage: q.reviewStageIndex ?? 0,
            outcome: 'wrong',
            todayKey: today,
          });
          return {
            ...q,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
          };
        });
        try {
          localStorage.setItem('speaking_review_queue', JSON.stringify(next));
        } catch {
          // ignore
        }
        setSetting('speakingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, speakingReviewQueue: next };
      });
      showToast('Reset to review again today');
    },
    [notifyOtherTabs, showToast]
  );

  const removeSpeakingReview = useCallback(
    async (queueId: string) => {
      setSnapshot((prev) => {
        const next = prev.speakingReviewQueue.filter((q) => q.queue_id !== queueId);
        try {
          localStorage.setItem('speaking_review_queue', JSON.stringify(next));
        } catch {
          // ignore
        }
        setSetting('speakingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, speakingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const saveWritingSentenceFeedbackBatch = useCallback(
    async (entries: Record<string, WritingSentenceFeedback>) => {
      setSnapshot((prev) => {
        const next = { ...prev.writingSentenceFeedback, ...entries };
        setSetting('writingSentenceFeedback', next).then(notifyOtherTabs);
        return { ...prev, writingSentenceFeedback: next };
      });
    },
    [notifyOtherTabs]
  );

  const clearWritingSentenceFeedbackKeys = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) return;
      setSnapshot((prev) => {
        const next = { ...prev.writingSentenceFeedback };
        for (const k of keys) delete next[k];
        setSetting('writingSentenceFeedback', next).then(notifyOtherTabs);
        return { ...prev, writingSentenceFeedback: next };
      });
    },
    [notifyOtherTabs]
  );

  const saveWritingParagraphFeedback = useCallback(
    async (promptId: string, feedback: WritingParagraphFeedback) => {
      setSnapshot((prev) => {
        const next = { ...prev.writingParagraphFeedback, [promptId]: feedback };
        setSetting('writingParagraphFeedback', next).then(notifyOtherTabs);
        return { ...prev, writingParagraphFeedback: next };
      });
    },
    [notifyOtherTabs]
  );

  const saveWritingGradingNote = useCallback(
    async (promptId: string, note: string) => {
      setSnapshot((prev) => {
        const next = { ...prev.writingGradingNotes };
        if (note.trim()) next[promptId] = note;
        else delete next[promptId];
        setSetting('writingGradingNotes', next).then(notifyOtherTabs);
        return { ...prev, writingGradingNotes: next };
      });
    },
    [notifyOtherTabs]
  );

  const saveWritingDraft = useCallback(
    async (draftKey: string, text: string) => {
      setSnapshot((prev) => {
        if ((prev.writingDrafts?.[draftKey] ?? '') === text) return prev;
        const next = { ...(prev.writingDrafts || {}) };
        if (text.length > 0) next[draftKey] = text;
        else delete next[draftKey];
        setSetting('writingDrafts', next).then(notifyOtherTabs);
        return { ...prev, writingDrafts: next };
      });
    },
    [notifyOtherTabs]
  );

  const upsertCustomVocab = useCallback(
    async (
      entry: Omit<
        CustomVocabEntry,
        'createdAt' | 'updatedAt' | 'reviewStageIndex' | 'nextReviewDate' | 'lastReviewedDate'
      > & {
        createdAt?: number;
        reviewStageIndex?: number;
        nextReviewDate?: string;
        lastReviewedDate?: string;
      }
    ): Promise<CustomVocabEntry> => {
      const now = Date.now();
      const today = getLocalDateKey();
      let savedRecord: CustomVocabEntry = {
        ...entry,
        createdAt: entry.createdAt ?? now,
        updatedAt: now,
        reviewStageIndex: entry.reviewStageIndex ?? 0,
        nextReviewDate: entry.nextReviewDate ?? today,
        lastReviewedDate: entry.lastReviewedDate,
      };
      setSnapshot((prev) => {
        const existing = (prev.customVocab || []).find((c) => c.id === entry.id);
        savedRecord = {
          ...entry,
          createdAt: existing?.createdAt ?? entry.createdAt ?? now,
          updatedAt: now,
          reviewStageIndex: existing?.reviewStageIndex ?? entry.reviewStageIndex ?? 0,
          nextReviewDate: existing?.nextReviewDate ?? entry.nextReviewDate ?? today,
          lastReviewedDate: existing?.lastReviewedDate ?? entry.lastReviewedDate,
        };
        const next = [savedRecord, ...(prev.customVocab || []).filter((c) => c.id !== entry.id)];
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
      return savedRecord;
    },
    [notifyOtherTabs]
  );

  const updateCustomVocabNote = useCallback(
    async (id: string, personalNote: string) => {
      const now = Date.now();
      setSnapshot((prev) => {
        const next = (prev.customVocab || []).map((c) =>
          c.id === id ? { ...c, personalNote, updatedAt: now } : c
        );
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
    },
    [notifyOtherTabs]
  );

  const reviewCustomVocab = useCallback(
    async (id: string) => {
      const today = getLocalDateKey();
      let graduated = false;
      setSnapshot((prev) => {
        const next = (prev.customVocab || []).map((c) => {
          if (c.id !== id) return c;
          const tr = computeNextReviewTransition({
            currentStage: c.reviewStageIndex ?? 0,
            currentNextReviewDate: c.nextReviewDate,
            lastReviewedDate: c.lastReviewedDate,
            outcome: 'pass',
            todayKey: today,
          });
          if (tr.stageIndex >= SR_GRADUATED_STAGE) graduated = true;
          return {
            ...c,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
            updatedAt: Date.now(),
          };
        });
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
      showToast(graduated ? 'Completed 30-day cycle' : 'Scheduled for next review');
    },
    [notifyOtherTabs, showToast]
  );

  const resetCustomVocab = useCallback(
    async (id: string) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = (prev.customVocab || []).map((c) => {
          if (c.id !== id) return c;
          const tr = computeNextReviewTransition({
            currentStage: c.reviewStageIndex ?? 0,
            currentNextReviewDate: c.nextReviewDate,
            lastReviewedDate: c.lastReviewedDate,
            outcome: 'wrong',
            todayKey: today,
          });
          return {
            ...c,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
            updatedAt: Date.now(),
          };
        });
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
      showToast('Reset to review again today');
    },
    [notifyOtherTabs, showToast]
  );

  const snoozeCustomVocab = useCallback(
    async (id: string) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = (prev.customVocab || []).map((c) => {
          if (c.id !== id) return c;
          const tr = computeNextReviewTransition({
            currentStage: c.reviewStageIndex ?? 0,
            currentNextReviewDate: c.nextReviewDate,
            lastReviewedDate: c.lastReviewedDate,
            outcome: 'snooze',
            todayKey: today,
          });
          return {
            ...c,
            nextReviewDate: tr.nextReviewDate,
            updatedAt: Date.now(),
          };
        });
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
      showToast('Moved to tomorrow');
    },
    [notifyOtherTabs, showToast]
  );

  const removeCustomVocab = useCallback(
    async (id: string) => {
      setSnapshot((prev) => {
        const next = (prev.customVocab || []).filter((c) => c.id !== id);
        setSetting('customVocab', next).then(notifyOtherTabs);
        return { ...prev, customVocab: next };
      });
      showToast('Removed from New vocabulary');
    },
    [notifyOtherTabs, showToast]
  );

  const pushWritingReview = useCallback(
    async (item: WritingReviewQueueItem, options?: { advanceToNextSrDay?: boolean }) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const existing = prev.writingReviewQueue.find((q) => q.queue_id === item.queue_id);
        let reviewStageIndex = item.reviewStageIndex ?? existing?.reviewStageIndex ?? 0;
        let nextReviewDate: string | undefined =
          item.nextReviewDate ?? existing?.nextReviewDate ?? today;
        let lastReviewedDate = item.lastReviewedDate ?? existing?.lastReviewedDate;

        if (options?.advanceToNextSrDay) {
          const tr = computeNextReviewTransition({
            currentStage: existing?.reviewStageIndex ?? 0,
            currentNextReviewDate: existing?.nextReviewDate,
            lastReviewedDate: existing?.lastReviewedDate,
            outcome: 'pass',
            todayKey: today,
            allowSameDayAdvance: true,
          });
          reviewStageIndex = tr.stageIndex;
          nextReviewDate = tr.nextReviewDate;
          lastReviewedDate = tr.lastReviewedDate;
        } else {
          reviewStageIndex = 0;
          nextReviewDate = today;
          lastReviewedDate = undefined;
        }

        const merged: WritingReviewQueueItem = {
          ...item,
          reviewStageIndex,
          nextReviewDate,
          lastReviewedDate,
        };
        const next = [merged, ...prev.writingReviewQueue.filter((q) => q.queue_id !== item.queue_id)];
        setSetting('writingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, writingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const advanceWritingReview = useCallback(
    async (queueId: string, updatedFeedback?: WritingSentenceFeedback) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = prev.writingReviewQueue.map((q) => {
          if (q.queue_id !== queueId) return q;
          const tr = computeNextReviewTransition({
            currentStage: q.reviewStageIndex ?? 0,
            currentNextReviewDate: q.nextReviewDate,
            lastReviewedDate: q.lastReviewedDate,
            outcome: 'pass',
            todayKey: today,
            allowSameDayAdvance: Boolean(updatedFeedback),
          });
          return {
            ...q,
            last_status: updatedFeedback ? updatedFeedback.status : q.last_status,
            saved_feedback: updatedFeedback ?? q.saved_feedback,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
          };
        });
        setSetting('writingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, writingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const resetWritingReviewToToday = useCallback(
    async (queueId: string) => {
      const today = getLocalDateKey();
      setSnapshot((prev) => {
        const next = prev.writingReviewQueue.map((q) => {
          if (q.queue_id !== queueId) return q;
          const tr = computeNextReviewTransition({
            currentStage: q.reviewStageIndex ?? 0,
            outcome: 'wrong',
            todayKey: today,
          });
          return {
            ...q,
            reviewStageIndex: tr.stageIndex,
            nextReviewDate: tr.nextReviewDate,
            lastReviewedDate: tr.lastReviewedDate,
          };
        });
        setSetting('writingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, writingReviewQueue: next };
      });
      showToast('Reset to review again today');
    },
    [notifyOtherTabs, showToast]
  );

  const removeWritingReview = useCallback(
    async (queueId: string) => {
      setSnapshot((prev) => {
        const next = prev.writingReviewQueue.filter((q) => q.queue_id !== queueId);
        setSetting('writingReviewQueue', next).then(notifyOtherTabs);
        return { ...prev, writingReviewQueue: next };
      });
    },
    [notifyOtherTabs]
  );

  const setTopicCover = useCallback(
    async (topicId: string, dataUrl: string | null) => {
      setSnapshot((prev) => {
        const nextCovers = { ...prev.topicCovers };
        if (dataUrl) nextCovers[topicId] = dataUrl;
        else delete nextCovers[topicId];
        setSetting('topicCovers', nextCovers).then(notifyOtherTabs);
        return { ...prev, topicCovers: nextCovers };
      });
    },
    [notifyOtherTabs]
  );

  const createSpacedItem = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      const { item, note } = await addSpacedItem(text);
      setSnapshot((prev) => ({
        ...prev,
        spacedItems: [item, ...prev.spacedItems].sort((a, b) =>
          a.nextDueDate.localeCompare(b.nextDueDate)
        ),
        notes: [note, ...prev.notes.filter((n) => n.id !== note.id)],
      }));
      notifyOtherTabs();
      showToast('Added to Today & Notebook');
    },
    [showToast, notifyOtherTabs]
  );

  const reviewSpacedItem = useCallback(
    async (id: string) => {
      const updated = await markSpacedItemReviewed(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        spacedItems: prev.spacedItems
          .map((it) => (it.id === id ? updated : it))
          .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
        notes: prev.notes.map((n) =>
          n.linkedSpacedId === id
            ? { ...n, reviewStageIndex: updated.stageIndex, nextReviewDate: updated.nextDueDate }
            : n
        ),
      }));
      notifyOtherTabs();
      showToast(
        updated.stageIndex >= SR_INTERVALS.length ? 'Completed 30-day cycle' : 'Marked reviewed'
      );
    },
    [showToast, notifyOtherTabs]
  );

  const resetSpacedItem = useCallback(
    async (id: string) => {
      const updated = await resetSpacedItemToToday(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        spacedItems: prev.spacedItems
          .map((it) => (it.id === id ? updated : it))
          .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
        notes: prev.notes.map((n) =>
          n.linkedSpacedId === id
            ? { ...n, reviewStageIndex: updated.stageIndex, nextReviewDate: updated.nextDueDate }
            : n
        ),
      }));
      notifyOtherTabs();
      showToast('Reset to review again today');
    },
    [showToast, notifyOtherTabs]
  );

  const snoozeSpacedItem = useCallback(
    async (id: string) => {
      const updated = await snoozeSpacedItemToTomorrow(id);
      if (!updated) return;
      setSnapshot((prev) => ({
        ...prev,
        spacedItems: prev.spacedItems
          .map((it) => (it.id === id ? updated : it))
          .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
        notes: prev.notes.map((n) =>
          n.linkedSpacedId === id ? { ...n, nextReviewDate: updated.nextDueDate } : n
        ),
      }));
      notifyOtherTabs();
      showToast('Moved to tomorrow');
    },
    [showToast, notifyOtherTabs]
  );

  const removeSpacedItem = useCallback(
    async (id: string) => {
      await deleteSpacedItem(id);
      setSnapshot((prev) => ({
        ...prev,
        spacedItems: prev.spacedItems.filter((it) => it.id !== id),
        notes: prev.notes.filter((n) => n.linkedSpacedId !== id),
      }));
      notifyOtherTabs();
    },
    [notifyOtherTabs]
  );

  const toggleSound = useCallback(async () => {
    const next = !snapshot.soundEnabled;
    setGlobalSoundEnabled(next);
    await setSetting('soundEnabled', next);
    setSnapshot((prev) => ({ ...prev, soundEnabled: next }));
    notifyOtherTabs();
  }, [snapshot.soundEnabled, notifyOtherTabs]);

  const exportBackup = useCallback(async () => exportLearnerBackup(), []);

  const importBackup = useCallback(
    async (json: string) => {
      await importLearnerBackup(json);
      await refresh();
      notifyOtherTabs();
      showToast('Backup restored');
    },
    [refresh, notifyOtherTabs, showToast]
  );

  return (
    <LearnerContext.Provider
      value={{
        ready,
        snapshot,
        toastMessage,
        showToast,
        activeGradingJobs,
        runGradingJob,
        timerRunning,
        sessionSeconds,
        todayTotalSeconds,
        toggleTimer,
        logManualMinutes,
        updateWeeklyPlan,
        updateDayPlan,
        markMastery,
        logAttempt,
        clearAttempts,
        completeUnitStep,
        toggleSaved,
        isSaved,
        upsertNote,
        reviewNote,
        resetNote,
        snoozeNote,
        removeNote,
        upsertErrorLog,
        reviewErrorLog,
        resetErrorLog,
        snoozeErrorLog,
        removeErrorLog,
        upsertPortfolio,
        removePortfolio,
        updateLastLocation,
        updateLastSpeakingLocation,
        saveSpeakingFeedbackBatch,
        clearSpeakingFeedbackKeys,
        pushSpeakingReview,
        advanceSpeakingReview,
        resetSpeakingReviewToToday,
        removeSpeakingReview,
        saveWritingSentenceFeedbackBatch,
        clearWritingSentenceFeedbackKeys,
        saveWritingParagraphFeedback,
        saveWritingGradingNote,
        saveWritingDraft,
        upsertCustomVocab,
        updateCustomVocabNote,
        reviewCustomVocab,
        resetCustomVocab,
        snoozeCustomVocab,
        removeCustomVocab,
        pushWritingReview,
        advanceWritingReview,
        resetWritingReviewToToday,
        removeWritingReview,
        setTopicCover,
        createSpacedItem,
        reviewSpacedItem,
        resetSpacedItem,
        snoozeSpacedItem,
        removeSpacedItem,
        soundEnabled: snapshot.soundEnabled,
        toggleSound,
        exportBackup,
        importBackup,
        refresh,
      }}
    >
      {children}
    </LearnerContext.Provider>
  );
}

export function useLearner() {
  const ctx = useContext(LearnerContext);
  if (!ctx) throw new Error('useLearner must be used within LearnerProvider');
  return ctx;
}
