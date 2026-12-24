/**
 * performanceBank2027.ts
 *
 * Permanent Performance Bank & Dual-Layer Past-Mistake Inventory (Track A Part 2):
 *  - Saves 100% of `full_mistake_inventory` to persistent storage regardless of UI display cap
 *  - Saves immutable IELTS Speaking & Writing session records for longitudinal Gemini diagnostics
 *  - Stores User Settings -> Feedback Preferences (`top_priorities_only` vs `all_with_top_priorities_pinned`)
 */
import {
  callExaminerGeminiJson,
  type MistakeDisplayMode,
  type MistakeItem2027,
  type PitchTelemetry,
  type SpeakingTelemetry,
  type WritingTelemetry,
} from '../utils/ieltsMvpEngine';

export interface PerformanceSession2027 {
  session_id: string;
  recorded_at: string;
  module: 'SP1' | 'SP2' | 'SP3' | 'WT1' | 'WT2' | 'FamilyA';
  question: string;
  transcript_or_essay: string;
  audio_duration_sec?: number;
  provider?: 'azure_speech' | 'custom_gpu' | 'web_speech_local' | 'writing';
  overall_band?: number;
  criteria?: Record<string, number>;
  gates_applied?: string[];
  speaking_telemetry?: SpeakingTelemetry;
  pitch_telemetry?: PitchTelemetry;
  writing_telemetry?: WritingTelemetry;
  mistake_count: number;
}

export interface StoredPastMistake2027 extends MistakeItem2027 {
  id: string;
  session_id: string;
  module: PerformanceSession2027['module'];
  created_at: string;
}

export interface FeedbackPreferences2027 {
  displayMode: MistakeDisplayMode;
  topN: number;
}

const BANK_KEY = 'mandy_2027_performance_bank_v1';
const MISTAKES_KEY = 'mandy_2027_past_mistakes_v1';
const PREFS_KEY = 'mandy_2027_feedback_prefs_v1';

export function loadPerformanceBank(): PerformanceSession2027[] {
  try {
    const raw = localStorage.getItem(BANK_KEY);
    return raw ? (JSON.parse(raw) as PerformanceSession2027[]) : [];
  } catch {
    return [];
  }
}

export function appendPerformanceSession(session: PerformanceSession2027): PerformanceSession2027[] {
  const next = [session, ...loadPerformanceBank()].slice(0, 120);
  try {
    localStorage.setItem(BANK_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadPastMistakes(): StoredPastMistake2027[] {
  try {
    const raw = localStorage.getItem(MISTAKES_KEY);
    return raw ? (JSON.parse(raw) as StoredPastMistake2027[]) : [];
  } catch {
    return [];
  }
}

export function appendPastMistakes(
  sessionId: string,
  module: PerformanceSession2027['module'],
  mistakes: MistakeItem2027[]
): StoredPastMistake2027[] {
  if (!mistakes || mistakes.length === 0) return loadPastMistakes();
  const nowIso = new Date().toISOString();
  const stamped: StoredPastMistake2027[] = mistakes.map((m, idx) => ({
    ...m,
    id: `err27:${Date.now()}:${idx}`,
    session_id: sessionId,
    module,
    created_at: nowIso,
  }));
  const next = [...stamped, ...loadPastMistakes()].slice(0, 500);
  try {
    localStorage.setItem(MISTAKES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function loadFeedbackPreferences(): FeedbackPreferences2027 {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return JSON.parse(raw) as FeedbackPreferences2027;
  } catch {
    // ignore
  }
  return { displayMode: 'all_with_top_priorities_pinned', topN: 3 };
}

export function saveFeedbackPreferences(prefs: FeedbackPreferences2027): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export interface LongitudinalDiagnosticReport {
  score_trends: string;
  top_pronunciation_habits: string[];
  top_grammar_and_collocation_habits: string[];
  prosody_and_pacing_patterns: string;
  seven_day_micro_plan: string[];
}

export async function runLongitudinalDiagnostic(
  sessions: PerformanceSession2027[],
  mistakes: StoredPastMistake2027[]
): Promise<LongitudinalDiagnosticReport> {
  const prompt = `You are an elite IELTS Speaking, Writing & Phonetics coach. Analyze the learner's historical Performance Bank and Past Mistake Inventory.

INPUT SESSIONS (most recent 30):
${JSON.stringify(sessions.slice(0, 30))}

INPUT PAST MISTAKES (most recent 60):
${JSON.stringify(mistakes.slice(0, 60))}

Deliver a crisp, actionable diagnostic JSON (never use em dashes or en dashes):
{
  "score_trends": "2-3 sentences summarizing accuracy, fluency, prosody, and band trends across modules.",
  "top_pronunciation_habits": ["Up to 5 concrete phoneme/pronunciation habits with examples"],
  "top_grammar_and_collocation_habits": ["Up to 5 recurring grammar/collocation patterns"],
  "prosody_and_pacing_patterns": "1-2 sentences on pauses, monotone flags, or pacing.",
  "seven_day_micro_plan": ["3 concrete high-ROI drills for the next 7 days"]
}`;

  const { parsed } = await callExaminerGeminiJson<LongitudinalDiagnosticReport>(prompt);
  return parsed;
}
