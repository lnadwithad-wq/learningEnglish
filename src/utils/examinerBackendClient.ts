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
  if (blob.size <= AUTO_DOWNSAMPLE_THRESHOLD_BYTES || typeof window === 'undefined') {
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

export async function gradeSpeakingViaBackend(params: {
  part: string;
  question: string;
  transcript: string;
  telemetry: unknown;
  pastMistakes: string[];
  audioBlob?: Blob | null;
  baseUrl?: string;
}): Promise<BackendSpeakingGradeResponse> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  const form = new FormData();
  form.append('part', params.part);
  form.append('question', params.question);
  form.append('transcript', params.transcript);
  form.append('telemetry_json', JSON.stringify(params.telemetry || {}));
  form.append('past_mistakes_json', JSON.stringify(params.pastMistakes || []));

  if (params.audioBlob && params.audioBlob.size > 0) {
    const uploadBlob = await shrinkLargeAudioIfNeeded(params.audioBlob);
    form.append('audio', uploadBlob, 'speech.webm');
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 115_000);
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
