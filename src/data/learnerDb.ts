/**
 * learnerDb.ts
 *
 * Local-first IndexedDB persistence for Mandy's study progress.
 *
 * Why IndexedDB instead of only localStorage?
 * 1. localStorage is capped at ~5 MB and only stores strings — speaking audio
 *    recordings would fill it up immediately.
 * 2. IndexedDB lives right inside your browser (no login, no server), handles
 *    hundreds of MB, and stores real audio Blobs alongside structured JSON records.
 * 3. Learner records stay 100% separate from curriculum JSON and are keyed by
 *    canonical IDs (like `SE-V4-U01-L06`) so future topics never break your history.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { SpeakingAiFeedback, SpeakingReviewQueueItem } from '../types/speaking';

export type MasteryStage = 1 | 2 | 3 | 4 | 5;

export const MASTERY_LABELS: Record<MasteryStage, { code: string; title: string; desc: string }> = {
  1: { code: '01', title: 'Encountered', desc: 'You have studied the expression.' },
  2: { code: '02', title: 'Recognized', desc: 'You can identify its meaning.' },
  3: {
    code: '03',
    title: 'Recalled with assistance',
    desc: 'You can retrieve it using contextual or partial cues.',
  },
  4: {
    code: '04',
    title: 'Independent transfer',
    desc: 'You can use it correctly in an unfamiliar context.',
  },
  5: {
    code: '05',
    title: 'Observed in production',
    desc: 'You spontaneously use it accurately in your own speaking or writing.',
  },
};

export interface MasteryRecord {
  contextId: string; // canonical e.g. SE-V4-U01-L06 (never collapsed across senses)
  topicId: string;
  unitId: string;
  target: string;
  meaning?: string;
  stage: MasteryStage;
  correctCount: number;
  assistedCount: number;
  wrongCount: number;
  updatedAt: number;
  nextReviewAt: number;
  /** Local calendar YYYY-MM-DD due date aligned with +0/+1/+3/+7/+14/+30 */
  nextReviewDate?: string;
}

export type UnitStepId = 'understand' | 'language' | 'practice' | 'produce' | 'summary' | 'readings';

export interface UnitStepRecord {
  key: string; // `${unitId}:${step}`
  unitId: string;
  topicId: string;
  step: UnitStepId;
  completed: boolean;
  updatedAt: number;
}

export type AttemptKind =
  | 'matching'
  | 'recall'
  | 'precision'
  | 'rewrite'
  | 'source_rewrite'
  | 'grammar_rewrite'
  | 'transfer'
  | 'personal_precision'
  | 'sp_matching'
  | 'sp_gap_fill'
  | 'sp_error_correction'
  | 'sp_reconstruction'
  | 'sp_context_transfer'
  | 'sp_prompt';

export interface AttemptRecord {
  itemId: string;
  kind: AttemptKind;
  topicId: string;
  unitId?: string;
  correct: boolean;
  assisted: boolean;
  answer: string;
  /** Explicit self-rating for open-ended cards: 'correct' | 'close' | 'revisit' */
  rating?: 'correct' | 'close' | 'revisit';
  /** Spaced review stage index (0..5 => +0,+1,+3,+7,+14,+30; 6 => graduated) */
  reviewStageIndex?: number;
  /** Next due review date (YYYY-MM-DD) for Daily Review exercises */
  nextReviewDate?: string;
  /** Whether this exercise is actively tracked in spaced repetition review */
  inReview?: boolean;
  /** Local YYYY-MM-DD of the most recent review step (prevents same-day double-advance) */
  lastReviewedDate?: string;
  updatedAt: number;
}

export type BookmarkType = 'vocabulary' | 'grammar' | 'craft' | 'reading' | 'unit';

export interface BookmarkRecord {
  key: string; // `${type}:${id}`
  type: BookmarkType;
  id: string;
  title: string;
  subtitle: string;
  topicId?: string;
  unitId?: string;
  createdAt: number;
}

export type NoteScope =
  | 'general'
  | 'unit'
  | 'vocabulary'
  | 'reading'
  | 'construct'
  | 'learned'
  | 'speaking';

export interface NoteRecord {
  id: string;
  scope: NoteScope;
  refId?: string;
  title: string;
  topicId?: string;
  unitId?: string;
  content: string;
  /** Spaced review scheduling (+0, +1, +3, +7, +14, +30) */
  reviewStageIndex?: number;
  nextReviewDate?: string;
  lastReviewedDate?: string;
  /** Links a Notebook entry to a "What else I learned today" item so they stay synced */
  linkedSpacedId?: string;
  updatedAt: number;
}

export interface PortfolioEntry {
  id: string;
  kind: 'writing' | 'speaking' | 'rewrite';
  promptId: string;
  promptText: string;
  topicId?: string;
  unitId?: string;
  text: string;
  wordCount: number;
  usedLanguageIds?: string[];
  audioBlob?: Blob;
  audioMime?: string;
  durationSec?: number;
  selfNotes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StudyDayLog {
  date: string; // YYYY-MM-DD (local time)
  secondsStudied: number;
  plannedMinutes?: number;
}

export interface WeeklyPlan {
  // 0 = Sun, 1 = Mon, ... 6 = Sat (minutes planned)
  [weekday: number]: number;
}

export interface LastLocation {
  topicId: string;
  unitId: string;
  step: UnitStepId;
  unitTitle?: string;
  topicTitle?: string;
  updatedAt: number;
}

export interface LastSpeakingLocation {
  kind: 'sp1' | 'sp2';
  id: string;
  file: string;
  number: number;
  title: string;
  subject?: string;
  updatedAt: number;
}

export const SR_INTERVALS = [0, 1, 3, 7, 14, 30] as const;

export interface SpacedItem {
  id: string;
  text: string;
  createdDate: string; // YYYY-MM-DD
  stageIndex: number;  // 0..5 => +0,+1,+3,+7,+14,+30; 6 => completed
  nextDueDate: string; // YYYY-MM-DD
  completedDates: string[];
  createdAt: number;
  updatedAt: number;
}

interface LearnerDBSchema extends DBSchema {
  mastery: { key: string; value: MasteryRecord };
  unitSteps: { key: string; value: UnitStepRecord };
  attempts: { key: string; value: AttemptRecord };
  bookmarks: { key: string; value: BookmarkRecord };
  notes: { key: string; value: NoteRecord };
  portfolio: { key: string; value: PortfolioEntry };
  studyLogs: { key: string; value: StudyDayLog };
  settings: { key: string; value: { key: string; value: unknown } };
  spacedItems: { key: string; value: SpacedItem };
}

let dbPromise: Promise<IDBPDatabase<LearnerDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<LearnerDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<LearnerDBSchema>('advanced-english-v4-learner', 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('mastery')) db.createObjectStore('mastery', { keyPath: 'contextId' });
        if (!db.objectStoreNames.contains('unitSteps')) db.createObjectStore('unitSteps', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('attempts')) db.createObjectStore('attempts', { keyPath: 'itemId' });
        if (!db.objectStoreNames.contains('bookmarks')) db.createObjectStore('bookmarks', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('portfolio')) db.createObjectStore('portfolio', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('studyLogs')) db.createObjectStore('studyLogs', { keyPath: 'date' });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('spacedItems')) db.createObjectStore('spacedItems', { keyPath: 'id' });
      },
    });
  }
  return dbPromise;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return getLocalDateKey(dt);
}

export function getLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const DEFAULT_WEEKLY_PLAN: WeeklyPlan = {
  1: 60, // Mon
  2: 60, // Tue
  3: 60, // Wed
  4: 60, // Thu
  5: 60, // Fri
  6: 90, // Sat
  0: 60, // Sun
};

const REVIEW_INTERVAL_DAYS: Record<MasteryStage, number> = {
  1: 1,  // +1d
  2: 3,  // +3d
  3: 7,  // +7d
  4: 14, // +14d
  5: 30, // +30d
};

function dateKeyToLocalMidnightMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

export async function upsertMastery(params: {
  contextId: string;
  topicId: string;
  unitId: string;
  target: string;
  meaning?: string;
  minStage?: MasteryStage;
  exactStage?: MasteryStage;
  outcome?: 'correct' | 'assisted' | 'wrong';
}): Promise<MasteryRecord> {
  const db = await getDb();
  const existing = await db.get('mastery', params.contextId);
  const now = Date.now();
  const today = getLocalDateKey();

  let stage: MasteryStage = existing?.stage ?? 1;
  if (params.exactStage) {
    stage = params.exactStage;
  } else if (params.minStage && params.minStage > stage) {
    stage = params.minStage;
  }

  let correctCount = existing?.correctCount ?? 0;
  let assistedCount = existing?.assistedCount ?? 0;
  let wrongCount = existing?.wrongCount ?? 0;

  if (params.outcome === 'correct') correctCount += 1;
  if (params.outcome === 'assisted') assistedCount += 1;
  if (params.outcome === 'wrong') wrongCount += 1;

  // Calendar-day +0 / +1 / +3 / +7 / +14 / +30 scheduling (no 24h clock-hour drift)
  const days =
    params.outcome === 'wrong'
      ? 0
      : params.outcome === 'assisted'
      ? 1
      : REVIEW_INTERVAL_DAYS[stage];
  const nextReviewDate = addDaysToDateKey(today, days);
  const nextReviewAt = dateKeyToLocalMidnightMs(nextReviewDate);

  const next: MasteryRecord = {
    contextId: params.contextId,
    topicId: params.topicId,
    unitId: params.unitId,
    target: params.target,
    meaning: params.meaning ?? existing?.meaning,
    stage,
    correctCount,
    assistedCount,
    wrongCount,
    updatedAt: now,
    nextReviewAt,
    nextReviewDate,
  };

  await db.put('mastery', next);
  return next;
}

export async function recordAttempt(attempt: Omit<AttemptRecord, 'updatedAt'>): Promise<AttemptRecord> {
  const db = await getDb();
  const existing = await db.get('attempts', attempt.itemId);
  const today = getLocalDateKey();

  const wasInReview = Boolean(
    existing &&
      (existing.inReview ||
        existing.rating === 'revisit' ||
        existing.rating === 'close' ||
        !existing.correct)
  );

  let reviewStageIndex = attempt.reviewStageIndex ?? existing?.reviewStageIndex ?? 0;
  let nextReviewDate = attempt.nextReviewDate;
  let inReview = existing?.inReview ?? false;
  let lastReviewedDate = existing?.lastReviewedDate;

  if (!nextReviewDate) {
    if (attempt.rating === 'revisit' || !attempt.correct) {
      // Missed or marked "Revisit in Review" -> reset to +0d (due today)
      inReview = true;
      reviewStageIndex = 0;
      nextReviewDate = today;
      lastReviewedDate = today;
    } else if (attempt.rating === 'close' || attempt.assisted) {
      // Marked "Close" or assisted -> schedule +1d (tomorrow)
      inReview = true;
      reviewStageIndex = 1;
      nextReviewDate = addDaysToDateKey(today, SR_INTERVALS[1]);
      lastReviewedDate = today;
    } else if (wasInReview) {
      // Answered correctly while in the review loop -> advance one step (+1 -> +3 -> +7 -> +14 -> +30 -> done)
      const alreadyAdvancedToday =
        existing?.lastReviewedDate === today &&
        Boolean(existing?.correct) &&
        Boolean(existing?.nextReviewDate && existing.nextReviewDate > today);

      if (alreadyAdvancedToday) {
        inReview = Boolean(existing?.inReview);
        reviewStageIndex = existing?.reviewStageIndex ?? 1;
        nextReviewDate = existing?.nextReviewDate;
      } else {
        const nextStage = Math.min(SR_INTERVALS.length, (existing?.reviewStageIndex ?? 0) + 1);
        reviewStageIndex = nextStage;
        lastReviewedDate = today;
        if (nextStage < SR_INTERVALS.length) {
          inReview = true;
          nextReviewDate = addDaysToDateKey(today, SR_INTERVALS[nextStage]);
        } else {
          // Completed full +0/+1/+3/+7/+14/+30 cycle -> graduated!
          inReview = false;
          nextReviewDate = undefined;
        }
      }
    } else {
      // Clean first-try correct answer in unit practice -> no need to flood tomorrow's review queue
      inReview = false;
      reviewStageIndex = SR_INTERVALS.length;
      nextReviewDate = undefined;
    }
  }

  const full: AttemptRecord = {
    ...attempt,
    reviewStageIndex,
    nextReviewDate,
    inReview,
    lastReviewedDate,
    updatedAt: Date.now(),
  };
  await db.put('attempts', full);
  return full;
}

export async function deleteAttempts(itemIds: string[]): Promise<void> {
  if (itemIds.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('attempts', 'readwrite');
  for (const id of itemIds) {
    await tx.store.delete(id);
  }
  await tx.done;
}

export async function setUnitStepCompleted(
  unitId: string,
  topicId: string,
  step: UnitStepId,
  completed = true
): Promise<void> {
  const db = await getDb();
  await db.put('unitSteps', {
    key: `${unitId}:${step}`,
    unitId,
    topicId,
    step,
    completed,
    updatedAt: Date.now(),
  });
}

export async function toggleBookmark(item: Omit<BookmarkRecord, 'key' | 'createdAt'>): Promise<boolean> {
  const db = await getDb();
  const key = `${item.type}:${item.id}`;
  const existing = await db.get('bookmarks', key);
  if (existing) {
    await db.delete('bookmarks', key);
    return false;
  }
  await db.put('bookmarks', { ...item, key, createdAt: Date.now() });
  return true;
}

export async function saveNote(note: Omit<NoteRecord, 'updatedAt'>): Promise<NoteRecord> {
  const db = await getDb();
  const existing = await db.get('notes', note.id);
  const today = getLocalDateKey();
  const full: NoteRecord = {
    ...note,
    reviewStageIndex: note.reviewStageIndex ?? existing?.reviewStageIndex ?? 0,
    nextReviewDate: note.nextReviewDate ?? existing?.nextReviewDate ?? today,
    linkedSpacedId: note.linkedSpacedId ?? existing?.linkedSpacedId,
    updatedAt: Date.now(),
  };
  await db.put('notes', full);
  // Keep linked "What else I learned today" text synced if edited in Notebook
  if (full.linkedSpacedId) {
    const linked = await db.get('spacedItems', full.linkedSpacedId);
    if (linked && linked.text !== full.content.trim()) {
      await db.put('spacedItems', {
        ...linked,
        text: full.content.trim(),
        updatedAt: Date.now(),
      });
    }
  }
  return full;
}

export async function markNoteReviewed(id: string): Promise<NoteRecord | null> {
  const db = await getDb();
  const existing = await db.get('notes', id);
  if (!existing) return null;
  const today = getLocalDateKey();
  // Prevent accidental double-click advancing two stages on the exact same day
  if (
    existing.lastReviewedDate === today &&
    existing.nextReviewDate &&
    existing.nextReviewDate > today
  ) {
    return existing;
  }
  const currStage = existing.reviewStageIndex ?? 0;
  const nextStage = Math.min(SR_INTERVALS.length, currStage + 1);
  const nextDue =
    nextStage < SR_INTERVALS.length
      ? addDaysToDateKey(today, SR_INTERVALS[nextStage])
      : today;
  const updated: NoteRecord = {
    ...existing,
    reviewStageIndex: nextStage,
    nextReviewDate: nextDue,
    lastReviewedDate: today,
    updatedAt: Date.now(),
  };
  await db.put('notes', updated);
  return updated;
}

export async function snoozeNoteToTomorrow(id: string): Promise<NoteRecord | null> {
  const db = await getDb();
  const existing = await db.get('notes', id);
  if (!existing) return null;
  const today = getLocalDateKey();
  const currDue = existing.nextReviewDate ?? today;
  const base = currDue > today ? currDue : today;
  const updated: NoteRecord = {
    ...existing,
    nextReviewDate: addDaysToDateKey(base, 1),
    updatedAt: Date.now(),
  };
  await db.put('notes', updated);
  return updated;
}

export async function deleteNote(id: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get('notes', id);
  await db.delete('notes', id);
  if (existing?.linkedSpacedId) {
    await db.delete('spacedItems', existing.linkedSpacedId);
  }
}

export async function savePortfolioEntry(
  entry: Omit<PortfolioEntry, 'createdAt' | 'updatedAt'> & { createdAt?: number }
): Promise<PortfolioEntry> {
  const db = await getDb();
  const existing = await db.get('portfolio', entry.id);
  const now = Date.now();
  const full: PortfolioEntry = {
    ...entry,
    createdAt: existing?.createdAt ?? entry.createdAt ?? now,
    updatedAt: now,
  };
  await db.put('portfolio', full);
  return full;
}

export async function deletePortfolioEntry(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('portfolio', id);
}

export async function addStudySeconds(deltaSec: number, dateKey = getLocalDateKey()): Promise<StudyDayLog> {
  const db = await getDb();
  const existing = await db.get('studyLogs', dateKey);
  const next: StudyDayLog = {
    date: dateKey,
    secondsStudied: Math.max(0, (existing?.secondsStudied ?? 0) + deltaSec),
    plannedMinutes: existing?.plannedMinutes,
  };
  await db.put('studyLogs', next);
  return next;
}

export async function setDayPlannedMinutes(dateKey: string, plannedMinutes: number): Promise<void> {
  const db = await getDb();
  const existing = await db.get('studyLogs', dateKey);
  await db.put('studyLogs', {
    date: dateKey,
    secondsStudied: existing?.secondsStudied ?? 0,
    plannedMinutes: Math.max(0, plannedMinutes),
  });
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const db = await getDb();
  const row = await db.get('settings', key);
  return row ? (row.value as T) : fallback;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  const db = await getDb();
  await db.put('settings', { key, value });
}

export async function addSpacedItem(text: string): Promise<{ item: SpacedItem; note: NoteRecord }> {
  const db = await getDb();
  const today = getLocalDateKey();
  const now = Date.now();
  const cleanText = text.trim();
  const item: SpacedItem = {
    id: `sr:${now}:${Math.random().toString(36).slice(2, 6)}`,
    text: cleanText,
    createdDate: today,
    stageIndex: 0, // starts at +0 (due today!)
    nextDueDate: addDaysToDateKey(today, SR_INTERVALS[0]),
    completedDates: [],
    createdAt: now,
    updatedAt: now,
  };
  await db.put('spacedItems', item);

  // Sync automatically to Notebook so "What else I learned today" lives there too
  const note: NoteRecord = {
    id: `learned:${item.id}`,
    scope: 'learned',
    title: 'What else I learned today',
    content: cleanText,
    reviewStageIndex: 0,
    nextReviewDate: item.nextDueDate,
    linkedSpacedId: item.id,
    updatedAt: now,
  };
  await db.put('notes', note);

  return { item, note };
}

export async function markSpacedItemReviewed(id: string): Promise<SpacedItem | null> {
  const db = await getDb();
  const existing = await db.get('spacedItems', id);
  if (!existing) return null;
  const today = getLocalDateKey();
  const nextStage = Math.min(SR_INTERVALS.length, existing.stageIndex + 1);
  const nextDue =
    nextStage < SR_INTERVALS.length
      ? addDaysToDateKey(today, SR_INTERVALS[nextStage])
      : today;
  const updated: SpacedItem = {
    ...existing,
    stageIndex: nextStage,
    nextDueDate: nextDue,
    completedDates: [...existing.completedDates, today],
    updatedAt: Date.now(),
  };
  await db.put('spacedItems', updated);

  // Keep synced Notebook entry updated
  const linkedNote = await db.get('notes', `learned:${id}`);
  if (linkedNote) {
    await db.put('notes', {
      ...linkedNote,
      reviewStageIndex: nextStage,
      nextReviewDate: nextDue,
      updatedAt: Date.now(),
    });
  }
  return updated;
}

export async function snoozeSpacedItemToTomorrow(id: string): Promise<SpacedItem | null> {
  const db = await getDb();
  const existing = await db.get('spacedItems', id);
  if (!existing) return null;
  const today = getLocalDateKey();
  const base = existing.nextDueDate > today ? existing.nextDueDate : today;
  const nextDue = addDaysToDateKey(base, 1);
  const updated: SpacedItem = {
    ...existing,
    nextDueDate: nextDue,
    updatedAt: Date.now(),
  };
  await db.put('spacedItems', updated);

  const linkedNote = await db.get('notes', `learned:${id}`);
  if (linkedNote) {
    await db.put('notes', {
      ...linkedNote,
      nextReviewDate: nextDue,
      updatedAt: Date.now(),
    });
  }
  return updated;
}

export async function deleteSpacedItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('spacedItems', id);
  await db.delete('notes', `learned:${id}`);
}

export interface LearnerSnapshot {
  mastery: Record<string, MasteryRecord>;
  unitSteps: Record<string, UnitStepRecord>;
  attempts: Record<string, AttemptRecord>;
  bookmarks: Record<string, BookmarkRecord>;
  notes: NoteRecord[];
  portfolio: PortfolioEntry[];
  studyLogs: Record<string, StudyDayLog>;
  weeklyPlan: WeeklyPlan;
  lastLocation: LastLocation | null;
  topicCovers: Record<string, string>;
  spacedItems: SpacedItem[];
  soundEnabled: boolean;
  lastSpeakingLocation: LastSpeakingLocation | null;
  speakingReviewQueue: SpeakingReviewQueueItem[];
  speakingFeedback: Record<string, SpeakingAiFeedback>;
}

/**
 * Single source of truth for Daily Review due items across Sidebar, Today, and Review.
 */
export function getDailyReviewSummary(snapshot: LearnerSnapshot) {
  const todayKey = getLocalDateKey();
  const now = Date.now();

  const dueExercises = Object.values(snapshot.attempts).filter((a) => {
    if (
      a.kind === 'matching' ||
      a.kind === 'sp_matching' ||
      a.kind === 'sp_context_transfer' ||
      a.kind === 'sp_prompt'
    ) {
      return false;
    }
    if (a.rating === 'revisit') return true;
    if (!a.correct) return true;
    if (
      a.inReview !== false &&
      a.nextReviewDate &&
      a.nextReviewDate <= todayKey &&
      (a.reviewStageIndex ?? 0) < SR_INTERVALS.length
    ) {
      return true;
    }
    return false;
  });

  const dueVocab = Object.values(snapshot.mastery).filter((m) => {
    if (m.nextReviewDate) return m.nextReviewDate <= todayKey || m.wrongCount > m.correctCount;
    return m.nextReviewAt <= now || m.wrongCount > m.correctCount;
  });

  const dueSpaced = snapshot.spacedItems.filter(
    (it) => it.stageIndex < SR_INTERVALS.length && it.nextDueDate <= todayKey
  );

  const dueNotes = snapshot.notes.filter((n) => {
    if (n.linkedSpacedId) return false;
    if (!n.content.trim()) return false;
    const stage = n.reviewStageIndex ?? 0;
    if (stage >= SR_INTERVALS.length) return false;
    const dueDate = n.nextReviewDate ?? todayKey;
    return dueDate <= todayKey;
  });

  const dueSpeakingReview = snapshot.speakingReviewQueue;

  return {
    dueExercises,
    dueVocab,
    dueSpaced,
    dueNotes,
    dueSpeakingReview,
    totalDue:
      dueExercises.length +
      dueVocab.length +
      dueSpaced.length +
      dueNotes.length +
      dueSpeakingReview.length,
  };
}

export async function loadLearnerSnapshot(): Promise<LearnerSnapshot> {
  const db = await getDb();
  const [
    masteryList,
    unitStepsList,
    attemptsList,
    bookmarksList,
    notes,
    portfolio,
    studyLogsList,
    spacedItems,
  ] = await Promise.all([
    db.getAll('mastery'),
    db.getAll('unitSteps'),
    db.getAll('attempts'),
    db.getAll('bookmarks'),
    db.getAll('notes'),
    db.getAll('portfolio'),
    db.getAll('studyLogs'),
    db.getAll('spacedItems'),
  ]);

  const [
    weeklyPlan,
    lastLocation,
    topicCovers,
    soundEnabled,
    lastSpeakingLocation,
    speakingReviewQueue,
    speakingFeedback,
  ] = await Promise.all([
    getSetting<WeeklyPlan>('weeklyPlan', DEFAULT_WEEKLY_PLAN),
    getSetting<LastLocation | null>('lastLocation', null),
    getSetting<Record<string, string>>('topicCovers', {}),
    getSetting<boolean>('soundEnabled', true),
    getSetting<LastSpeakingLocation | null>('lastSpeakingLocation', null),
    getSetting<SpeakingReviewQueueItem[]>('speakingReviewQueue', []),
    getSetting<Record<string, SpeakingAiFeedback>>('speakingFeedback', {}),
  ]);

  return {
    mastery: Object.fromEntries(masteryList.map((m) => [m.contextId, m])),
    unitSteps: Object.fromEntries(unitStepsList.map((u) => [u.key, u])),
    attempts: Object.fromEntries(attemptsList.map((a) => [a.itemId, a])),
    bookmarks: Object.fromEntries(bookmarksList.map((b) => [b.key, b])),
    notes: notes.sort((a, b) => b.updatedAt - a.updatedAt),
    portfolio: portfolio.sort((a, b) => b.updatedAt - a.updatedAt),
    studyLogs: Object.fromEntries(studyLogsList.map((l) => [l.date, l])),
    weeklyPlan,
    lastLocation,
    topicCovers,
    spacedItems: spacedItems.sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
    soundEnabled,
    lastSpeakingLocation,
    speakingReviewQueue,
    speakingFeedback,
  };
}

export async function exportLearnerBackup(): Promise<string> {
  const snap = await loadLearnerSnapshot();
  // Exclude raw audio blobs from plain JSON backup (keep metadata + text)
  const serializable = {
    version: 1,
    exportedAt: new Date().toISOString(),
    ...snap,
    portfolio: snap.portfolio.map(({ audioBlob, ...rest }) => rest),
  };
  return JSON.stringify(serializable, null, 2);
}

export async function importLearnerBackup(rawJson: string): Promise<void> {
  const parsed = JSON.parse(rawJson);
  const db = await getDb();

  const putAll = async <K extends keyof LearnerDBSchema>(
    store: K,
    items: Array<LearnerDBSchema[K]['value']>
  ) => {
    const tx = db.transaction(store as never, 'readwrite');
    for (const item of items) {
      await tx.store.put(item as never);
    }
    await tx.done;
  };

  if (parsed.mastery) await putAll('mastery', Object.values(parsed.mastery));
  if (parsed.unitSteps) await putAll('unitSteps', Object.values(parsed.unitSteps));
  if (parsed.attempts) await putAll('attempts', Object.values(parsed.attempts));
  if (parsed.bookmarks) await putAll('bookmarks', Object.values(parsed.bookmarks));
  if (Array.isArray(parsed.notes)) await putAll('notes', parsed.notes);
  if (Array.isArray(parsed.portfolio)) await putAll('portfolio', parsed.portfolio);
  if (parsed.studyLogs) await putAll('studyLogs', Object.values(parsed.studyLogs));
  if (Array.isArray(parsed.spacedItems)) await putAll('spacedItems', parsed.spacedItems);
  if (parsed.weeklyPlan) await setSetting('weeklyPlan', parsed.weeklyPlan);
  if (parsed.lastLocation) await setSetting('lastLocation', parsed.lastLocation);
  if (parsed.lastSpeakingLocation)
    await setSetting('lastSpeakingLocation', parsed.lastSpeakingLocation);
  if (parsed.topicCovers) await setSetting('topicCovers', parsed.topicCovers);
  if (Array.isArray(parsed.speakingReviewQueue))
    await setSetting('speakingReviewQueue', parsed.speakingReviewQueue);
  if (parsed.speakingFeedback) await setSetting('speakingFeedback', parsed.speakingFeedback);
}
