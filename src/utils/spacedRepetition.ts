/**
 * spacedRepetition.ts
 *
 * Pure, calendar-day Spaced Repetition (+0, +1, +3, +7, +14, +30) state machine.
 * Shared across Vocabulary Mastery, Writing & Speaking Exercises, Notes,
 * "What else I learned today", Error Log entries, and Speaking AI Prompts.
 *
 * Stages:
 *   0 -> +0d (due today / newly logged or missed -> reset here!)
 *   1 -> +1d (tomorrow)
 *   2 -> +3d
 *   3 -> +7d
 *   4 -> +14d
 *   5 -> +30d
 *   6 -> graduated (cycle complete)
 */

export const SR_INTERVALS = [0, 1, 3, 7, 14, 30] as const;
export const SR_GRADUATED_STAGE = SR_INTERVALS.length; // 6

export function getLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return getLocalDateKey(dt);
}

export function dateKeyToLocalMidnightMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

export type SrOutcome = 'pass' | 'close' | 'wrong' | 'snooze';

export interface SrState {
  stageIndex: number;
  nextReviewDate?: string;
  lastReviewedDate?: string;
  inReview: boolean;
}

export interface SrTransitionInput {
  currentStage?: number;
  currentNextReviewDate?: string;
  lastReviewedDate?: string;
  outcome: SrOutcome;
  todayKey?: string;
  /**
   * When true (e.g., re-recording a Speaking prompt intentionally), allows advancing
   * even if lastReviewedDate === today. Defaults to false to prevent double-click skips.
   */
  allowSameDayAdvance?: boolean;
}

/**
 * Computes the next Spaced Repetition state deterministically.
 */
export function computeNextReviewTransition(input: SrTransitionInput): SrState {
  const today = input.todayKey ?? getLocalDateKey();
  const currStage = Math.max(0, Math.min(SR_GRADUATED_STAGE, input.currentStage ?? 0));

  if (input.outcome === 'wrong') {
    // Missed / "Still tricky" / "Revisit in Review" -> ALWAYS reset strictly back to +0d (due today)
    return {
      stageIndex: 0,
      nextReviewDate: today,
      lastReviewedDate: undefined,
      inReview: true,
    };
  }

  if (input.outcome === 'snooze') {
    // Move due date forward by 1 day without changing stage
    const base =
      input.currentNextReviewDate && input.currentNextReviewDate > today
        ? input.currentNextReviewDate
        : today;
    return {
      stageIndex: currStage >= SR_GRADUATED_STAGE ? 0 : currStage,
      nextReviewDate: addDaysToDateKey(base, 1),
      lastReviewedDate: input.lastReviewedDate,
      inReview: true,
    };
  }

  if (input.outcome === 'close') {
    // Assisted or "Close" -> schedule tomorrow (+1d)
    return {
      stageIndex: 1,
      nextReviewDate: addDaysToDateKey(today, SR_INTERVALS[1]),
      lastReviewedDate: today,
      inReview: true,
    };
  }

  // outcome === 'pass'
  // Guard against accidental double-click advancing two stages on the exact same day
  if (
    !input.allowSameDayAdvance &&
    input.lastReviewedDate === today &&
    input.currentNextReviewDate &&
    input.currentNextReviewDate > today
  ) {
    return {
      stageIndex: currStage,
      nextReviewDate: input.currentNextReviewDate,
      lastReviewedDate: input.lastReviewedDate,
      inReview: currStage < SR_GRADUATED_STAGE,
    };
  }

  // If an already-graduated item is explicitly re-practiced (e.g., Speaking prompt), restart cycle at +1d
  const baseStage = currStage >= SR_GRADUATED_STAGE ? 0 : currStage;
  const nextStage = Math.min(SR_GRADUATED_STAGE, baseStage + 1);

  if (nextStage < SR_GRADUATED_STAGE) {
    return {
      stageIndex: nextStage,
      nextReviewDate: addDaysToDateKey(today, SR_INTERVALS[nextStage]),
      lastReviewedDate: today,
      inReview: true,
    };
  }

  // Completed full +0 -> +1 -> +3 -> +7 -> +14 -> +30 cycle -> graduated!
  return {
    stageIndex: SR_GRADUATED_STAGE,
    nextReviewDate: undefined,
    lastReviewedDate: today,
    inReview: false,
  };
}

/**
 * Checks whether a spaced-repetition item is currently due on `todayKey`.
 */
export function isSrDueToday(
  stageIndex: number | undefined,
  nextReviewDate: string | undefined,
  todayKey = getLocalDateKey(),
  inReview = true
): boolean {
  if (!inReview) return false;
  const stage = stageIndex ?? 0;
  if (stage >= SR_GRADUATED_STAGE) return false;
  const dueDate = nextReviewDate ?? todayKey;
  return dueDate <= todayKey;
}
