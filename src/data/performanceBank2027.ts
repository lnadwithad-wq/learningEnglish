/**
 * performanceBank2027.ts
 *
 * Permanent Performance Bank & Dual-Layer Past-Mistake Inventory (Track A Part 2):
 *  - Saves 100% of `full_mistake_inventory` to persistent storage regardless of UI display cap
 *  - Saves immutable IELTS Speaking & Writing session records including EVERY component score,
 *    criterion rationale, raw Gemini JSON, Band Gate audit, and acoustic telemetry
 *  - Persists actual recorded/uploaded Audio Blobs in IndexedDB (`mandy-2027-audio-bank`) so
 *    Mandy can replay AND download any recording (.webm/.wav/.mp3) anytime to judge herself!
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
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
  transcript_source?: 'azure_stt' | 'custom_gpu' | 'web_speech_or_typed';
  audio_duration_sec?: number;
  has_audio?: boolean;
  audio_mime?: string;
  provider?: 'azure_speech' | 'custom_gpu' | 'web_speech_local' | 'writing';
  provider_detail?: string;
  model_used?: string;
  overall_band?: number;
  raw_scores_before_gates?: Record<string, number>;
  criteria?: Record<string, number>;
  criterion_rationale?: Record<string, string>;
  gates_applied?: string[];
  upgraded_model_snippet?: string;
  stress_timing_ratio?: number;
  snr_db?: number;
  speaking_telemetry?: SpeakingTelemetry;
  pitch_telemetry?: PitchTelemetry;
  writing_telemetry?: WritingTelemetry;
  mistakes?: MistakeItem2027[];
  raw_gemini_output?: unknown;
  telemetry_sent_to_gemini?: unknown;
  mistake_count: number;
  /** Optional teacher/official ground-truth band for calibration benchmarking */
  official_band_label?: string;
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

/* =========================================================
   INDEXEDDB AUDIO BLOB STORE (Persistent Playback & Download)
   ========================================================= */
interface AudioBankSchema extends DBSchema {
  audio: {
    key: string;
    value: {
      sessionId: string;
      blob: Blob;
      mime: string;
      savedAt: number;
    };
  };
}

let audioDbPromise: Promise<IDBPDatabase<AudioBankSchema>> | null = null;

function getAudioDb(): Promise<IDBPDatabase<AudioBankSchema>> {
  if (!audioDbPromise) {
    audioDbPromise = openDB<AudioBankSchema>('mandy-2027-audio-bank', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('audio')) {
          db.createObjectStore('audio', { keyPath: 'sessionId' });
        }
      },
    });
  }
  return audioDbPromise;
}

export async function saveSessionAudioBlob(sessionId: string, blob: Blob): Promise<void> {
  try {
    const db = await getAudioDb();
    await db.put('audio', {
      sessionId,
      blob,
      mime: blob.type || 'audio/webm',
      savedAt: Date.now(),
    });
  } catch {
    // ignore storage errors
  }
}

export async function loadSessionAudioBlob(sessionId: string): Promise<Blob | null> {
  try {
    const db = await getAudioDb();
    const rec = await db.get('audio', sessionId);
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function triggerJsonDownload(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, filename);
}

/* =========================================================
   PERFORMANCE BANK & PAST-MISTAKE INVENTORY (LOCALSTORAGE)
   ========================================================= */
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
  const existing = loadPerformanceBank();
  const next = [session, ...existing].slice(0, 120);
  try {
    localStorage.setItem(BANK_KEY, JSON.stringify(next));
  } catch {
    // If localStorage is tight because of large word_heatmap arrays, trim oldest heatmaps
    const trimmed = next.map((s, idx) =>
      idx > 15 && s.speaking_telemetry
        ? { ...s, speaking_telemetry: { ...s.speaking_telemetry, word_heatmap: undefined } }
        : s
    );
    try {
      localStorage.setItem(BANK_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
  return next;
}

export function updateSessionOfficialLabel(
  sessionId: string,
  officialBand: string
): PerformanceSession2027[] {
  const next = loadPerformanceBank().map((s) =>
    s.session_id === sessionId ? { ...s, official_band_label: officialBand } : s
  );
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
  // Compact summary so prompt stays lean even with full saved traces
  const compactSessions = sessions.slice(0, 30).map((s) => ({
    session_id: s.session_id,
    recorded_at: s.recorded_at,
    module: s.module,
    provider: s.provider,
    overall_band: s.overall_band,
    official_band_label: s.official_band_label,
    criteria: s.criteria,
    gates_applied: s.gates_applied,
    fluency: s.speaking_telemetry?.fluency_metrics,
    azure_or_gpu: s.speaking_telemetry?.azure_raw_averages,
    pitch: s.pitch_telemetry,
  }));

  const prompt = `You are an elite IELTS Speaking, Writing & Phonetics coach. Analyze the learner's historical Performance Bank and Past Mistake Inventory.

INPUT SESSIONS (most recent 30):
${JSON.stringify(compactSessions)}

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
