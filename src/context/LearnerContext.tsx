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
  DEFAULT_WEEKLY_PLAN,
  deleteAttempts,
  deleteNote,
  deletePortfolioEntry,
  deleteSpacedItem,
  exportLearnerBackup,
  getLocalDateKey,
  importLearnerBackup,
  loadLearnerSnapshot,
  markNoteReviewed,
  markSpacedItemReviewed,
  recordAttempt,
  saveNote,
  savePortfolioEntry,
  setDayPlannedMinutes,
  setSetting,
  setUnitStepCompleted,
  snoozeNoteToTomorrow,
  snoozeSpacedItemToTomorrow,
  SR_INTERVALS,
  toggleBookmark,
  upsertMastery,
  type AttemptRecord,
  type BookmarkRecord,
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
import { setGlobalSoundEnabled } from '../utils/soundEngine';

interface LearnerContextValue {
  ready: boolean;
  snapshot: LearnerSnapshot;
  toastMessage: string | null;
  showToast: (msg: string) => void;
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
  snoozeNote: (id: string) => Promise<void>;
  removeNote: (id: string) => Promise<void>;
  upsertPortfolio: (
    entry: Omit<PortfolioEntry, 'createdAt' | 'updatedAt'> & { createdAt?: number }
  ) => Promise<void>;
  removePortfolio: (id: string) => Promise<void>;
  updateLastLocation: (loc: LastLocation) => Promise<void>;
  updateLastSpeakingLocation: (loc: LastSpeakingLocation) => Promise<void>;
  saveSpeakingFeedbackBatch: (entries: Record<string, SpeakingAiFeedback>) => Promise<void>;
  clearSpeakingFeedbackKeys: (keys: string[]) => Promise<void>;
  pushSpeakingReview: (item: SpeakingReviewQueueItem) => Promise<void>;
  removeSpeakingReview: (queueId: string) => Promise<void>;
  setTopicCover: (topicId: string, dataUrl: string | null) => Promise<void>;
  createSpacedItem: (text: string) => Promise<void>;
  reviewSpacedItem: (id: string) => Promise<void>;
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
  studyLogs: {},
  weeklyPlan: DEFAULT_WEEKLY_PLAN,
  lastLocation: null,
  topicCovers: {},
  spacedItems: [],
  soundEnabled: true,
  lastSpeakingLocation: null,
  speakingReviewQueue: [],
  speakingFeedback: {},
};

const LearnerContext = createContext<LearnerContextValue | null>(null);
const SYNC_CHANNEL_NAME = 'advanced-english-v4-sync';

export function LearnerProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [snapshot, setSnapshot] = useState<LearnerSnapshot>(EMPTY_SNAPSHOT);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [timerRunning, setTimerRunning] = useState(false);
  const [sessionSeconds, setSessionSeconds] = useState(0);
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

    // Also refresh whenever a background tab becomes visible again
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      channel?.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [refresh]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2600);
  }, []);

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
    setTimerRunning((r) => !r);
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
    async (item: SpeakingReviewQueueItem) => {
      setSnapshot((prev) => {
        const next = [item, ...prev.speakingReviewQueue.filter((q) => q.queue_id !== item.queue_id)];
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
        snoozeNote,
        removeNote,
        upsertPortfolio,
        removePortfolio,
        updateLastLocation,
        updateLastSpeakingLocation,
        saveSpeakingFeedbackBatch,
        clearSpeakingFeedbackKeys,
        pushSpeakingReview,
        removeSpeakingReview,
        setTopicCover,
        createSpacedItem,
        reviewSpacedItem,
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
