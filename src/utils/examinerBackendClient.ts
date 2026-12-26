/**
 * examinerBackendClient.ts
 *
 * Thin frontend client for Mandy's Private Modal Examiner Backend (`examiner_backend.py`).
 * Keeps GEMINI_API_KEY, all 4 .md rubrics, and Band Gates 100% off the browser bundle!
 */
import { getCustomGpuUrl } from './customGpuSpeechAdapter';
import {
  encodeWav16kMono,
  type MistakeItem2027,
  type TeacherReviewFlag2027,
} from './ieltsMvpEngine';

const AUTO_DOWNSAMPLE_THRESHOLD_BYTES = 9 * 1024 * 1024;

async function shrinkLargeAudioIfNeeded(blob: Blob): Promise<Blob> {
  // Already-compressed MP3s are compressed server-side by ffmpeg to 32kbps mono MP3 (~3MB for 14 min)
  if (
    blob.size <= AUTO_DOWNSAMPLE_THRESHOLD_BYTES ||
    blob.type === 'audio/mpeg' ||
    typeof window === 'undefined'
  ) {
    return blob;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return blob;
  const ctx = new AudioCtx();
  try {
    const arrBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrBuf);
    const len = audioBuf.length;
    const mono = new Float32Array(len);
    const numCh = audioBuf.numberOfChannels;
    for (let ch = 0; ch < numCh; ch++) {
      const data = audioBuf.getChannelData(ch);
      for (let i = 0; i < len; i++) mono[i] += data[i] / numCh;
    }
    const wavBuf = encodeWav16kMono(mono, audioBuf.sampleRate);
    const shrunk = new Blob([wavBuf], { type: 'audio/wav' });
    return shrunk.size < blob.size ? shrunk : blob;
  } catch {
    return blob;
  } finally {
    ctx.close().catch(() => {});
  }
}

export interface BackendSpeakingGradeResponse {
  modelUsed: string;
  audioAttached: boolean;
  audioAttachNote?: string;
  audited: {
    criteria: { FC: number; LR: number; GRA: number; P: number };
    raw_average: number;
    overall_band: number;
    borderline_flag: boolean;
    gates_applied: string[];
  };
  rationale: Record<string, string>;
  teacherReviewFlags: TeacherReviewFlag2027[];
  mistakes: MistakeItem2027[];
  upgraded_model_snippet: string;
  rawGeminiOutput: {
    raw_scores?: { FC: number; LR: number; GRA: number; P: number };
    [k: string]: unknown;
  };
  telemetrySentToGemini: unknown;
}

export const EXAMINER_LLM_MODELS = [
  { id: 'vertex:gemini-helium:flex', label: 'Vertex AI: Gemini Helium Flex (Global — 50% Off, Google Cloud Credit)' },
  { id: 'vertex:gemini-helium', label: 'Vertex AI: Gemini Helium Standard (Global — Google Cloud Credit)' },
  { id: 'google/gemini-helium:flex', label: 'Gemini Helium Flex (OpenRouter 50% Off — Validated Speaking Default)' },
  { id: 'vertex:gemini-3.1-pro-preview', label: 'Vertex AI: Gemini 3.1 Pro (Your Google Cloud Credit — Audio + Vision)' },
  { id: 'vertex:gemini-3.8-flash', label: 'Vertex AI: Gemini 3.8 Flash (Your Google Cloud Credit — Fast & Cheap)' },
  { id: 'vertex:gemini-3.1-flash-lite', label: 'Vertex AI: Gemini 3.1 Flash Lite (Your Google Cloud Credit — Ultra-Cheap)' },
  { id: 'google/gemini-helium:floor', label: 'Gemini Helium Auto-Floor (50% Off Flex + Auto-Fallback)' },
  { id: 'google/gemini-helium', label: 'Gemini Helium Standard ($1.50/$7.50)' },
  { id: 'google/gemini-4-neon', label: 'Gemini 4 Neon (Audio, Frontier)' },
  { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (OpenRouter)' },
  { id: 'anthropic/claude-sonnet-4.6', label: 'Claude Sonnet 4.6 (Text + Telemetry)' },
  { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 Mini (Fast & Reliable)' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1 (Text + Telemetry)' },
] as const;

const LLM_MODEL_KEY = 'mandy_2027_examiner_llm_model';
const VALID_LLM_IDS = new Set<string>(EXAMINER_LLM_MODELS.map((m) => m.id));

export function getPreferredExaminerModel(): string {
  try {
    const saved = localStorage.getItem(LLM_MODEL_KEY)?.trim();
    // Auto-upgrade legacy standard default to 50%-off Flex (same weights, auto-fallback on capacity)
    if (saved === 'google/gemini-helium') return 'google/gemini-helium:flex';
    if (saved && VALID_LLM_IDS.has(saved)) return saved;
  } catch {
    // ignore
  }
  return 'google/gemini-helium:flex';
}

export function setPreferredExaminerModel(modelId: string): void {
  try {
    localStorage.setItem(LLM_MODEL_KEY, modelId);
  } catch {
    // ignore
  }
}

export async function gradeSpeakingViaBackend(params: {
  part: string;
  question: string;
  transcript: string;
  telemetry: unknown;
  pastMistakes: string[];
  audioBlob?: Blob | null;
  llmModel?: string;
  baseUrl?: string;
}): Promise<BackendSpeakingGradeResponse> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  const form = new FormData();
  form.append('part', params.part);
  form.append('question', params.question);
  form.append('transcript', params.transcript);
  form.append('telemetry_json', JSON.stringify(params.telemetry || {}));
  form.append('past_mistakes_json', JSON.stringify(params.pastMistakes || []));
  form.append('llm_model', params.llmModel || getPreferredExaminerModel());

  if (params.audioBlob && params.audioBlob.size > 0) {
    const uploadBlob = await shrinkLargeAudioIfNeeded(params.audioBlob);
    form.append('audio', uploadBlob, 'speech.webm');
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 160_000);
  try {
    const res = await fetch(`${url}/grade/speaking`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    globalThis.clearTimeout(timer);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Examiner backend returned HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    return (await res.json()) as BackendSpeakingGradeResponse;
  } catch (e) {
    globalThis.clearTimeout(timer);
    throw e;
  }
}

export interface BackendWritingGradeResponse {
  modelUsed: string;
  audited: {
    criteria: Record<string, number>;
    raw_average: number;
    overall_band: number;
    gates_applied: string[];
  };
  rationale: Record<string, string>;
  mistakes: MistakeItem2027[];
  rawGeminiOutput: {
    raw_scores?: Record<string, number>;
    [k: string]: unknown;
  };
  telemetrySentToGemini: unknown;
}

export async function gradeWritingViaBackend(params: {
  taskType: 'task1' | 'task2';
  promptText: string;
  essayText: string;
  pastMistakes: string[];
  llmModel?: string;
  baseUrl?: string;
}): Promise<BackendWritingGradeResponse> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  const res = await fetch(`${url}/grade/writing`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      task_type: params.taskType,
      prompt_text: params.promptText,
      essay_text: params.essayText,
      past_mistakes: params.pastMistakes,
      llm_model: params.llmModel || getPreferredExaminerModel(),
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Writing Examiner backend returned HTTP ${res.status}: ${txt.slice(0, 240)}`);
  }
  return (await res.json()) as BackendWritingGradeResponse;
}

export async function gradeFamilyAViaBackend<T>(params: {
  mode: string;
  originalText: string;
  userAnswer: string;
  targetVocab: string[];
  contextPrompt?: string;
  baseUrl?: string;
}): Promise<{ modelUsed: string; parsed: T }> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  const res = await fetch(`${url}/grade/family-a`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: params.mode,
      original_text: params.originalText,
      user_answer: params.userAnswer,
      target_vocab: params.targetVocab,
      context_prompt: params.contextPrompt || '',
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Family A backend returned HTTP ${res.status}: ${txt.slice(0, 240)}`);
  }
  return (await res.json()) as { modelUsed: string; parsed: T };
}

export async function runLongitudinalViaBackend<T>(params: {
  sessions: unknown[];
  pastMistakes: unknown[];
  baseUrl?: string;
}): Promise<{ modelUsed: string; parsed: T }> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  const res = await fetch(`${url}/grade/longitudinal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessions: params.sessions,
      past_mistakes: params.pastMistakes,
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Longitudinal backend returned HTTP ${res.status}: ${txt.slice(0, 240)}`);
  }
  return (await res.json()) as { modelUsed: string; parsed: T };
}
