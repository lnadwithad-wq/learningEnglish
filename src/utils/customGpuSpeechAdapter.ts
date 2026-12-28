/**
 * customGpuSpeechAdapter.ts
 *
 * Frontend adapter for Mandy's self-hosted Modal.com NVIDIA L4 GPU speech engine
 * (`gpu-speech-service/modal_speech_engine.py`).
 * Supports American (`en-US`), British (`en-GB`), and fair `auto` dual-dialect alignment.
 */
import type { AudioAnalysisResult } from './azureSpeechAdapter';
import type { PitchTelemetry, SpeakingTelemetry } from './ieltsMvpEngine';

export type SpeechEngineProvider = 'azure' | 'custom_gpu';
export type AccentTargetMode = 'auto' | 'en-US' | 'en-GB';

const GPU_URL_KEY = 'mandy_2027_custom_gpu_url';
const ENGINE_KEY = 'mandy_2027_speech_engine';
const ACCENT_KEY = 'mandy_2027_accent_target';

const DEFAULT_MODAL_GPU_URL = 'https://lnad-withad--mandy-ielts-2027-speech-web-api.us-east.modal.run';

export function getCustomGpuUrl(): string {
  const envUrl = ((import.meta.env.VITE_CUSTOM_GPU_URL as string | undefined) || '').trim();
  try {
    const saved = localStorage.getItem(GPU_URL_KEY)?.trim();
    if (saved) return saved.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  return (envUrl || DEFAULT_MODAL_GPU_URL).replace(/\/+$/, '');
}

export function setCustomGpuUrl(url: string): void {
  try {
    const cleaned = url.trim().replace(/\/+$/, '');
    if (cleaned) localStorage.setItem(GPU_URL_KEY, cleaned);
    else localStorage.removeItem(GPU_URL_KEY);
  } catch {
    // ignore
  }
}

export function getPreferredSpeechEngine(): SpeechEngineProvider {
  try {
    const v = localStorage.getItem(ENGINE_KEY);
    if (v === 'custom_gpu' || v === 'azure') return v;
  } catch {
    // ignore
  }
  return getCustomGpuUrl() ? 'custom_gpu' : 'azure';
}

export function setPreferredSpeechEngine(engine: SpeechEngineProvider): void {
  try {
    localStorage.setItem(ENGINE_KEY, engine);
  } catch {
    // ignore
  }
}

export function getAccentTarget(): AccentTargetMode {
  try {
    const v = localStorage.getItem(ACCENT_KEY);
    if (v === 'auto' || v === 'en-US' || v === 'en-GB') return v;
  } catch {
    // ignore
  }
  return 'auto';
}

export function setAccentTarget(accent: AccentTargetMode): void {
  try {
    localStorage.setItem(ACCENT_KEY, accent);
  } catch {
    // ignore
  }
}

export async function pingCustomGpuEndpoint(baseUrl: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const cleaned = baseUrl.trim().replace(/\/+$/, '');
  if (!cleaned) return { ok: false, message: 'Enter your Modal endpoint URL first.' };
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${cleaned}/health`, { signal: controller.signal });
    globalThis.clearTimeout(timer);
    if (!res.ok) return { ok: false, message: `Server returned HTTP ${res.status}` };
    const data = (await res.json()) as { status?: string; engine?: string };
    return {
      ok: data.status === 'ok',
      message: data.engine || 'Modal GPU Engine online!',
    };
  } catch (e) {
    globalThis.clearTimeout(timer);
    return {
      ok: false,
      message: e instanceof Error && e.name === 'AbortError'
        ? 'Timed out waiting for Modal container (try again in 5s).'
        : String(e instanceof Error ? e.message : e),
    };
  }
}

export async function analyzeWithCustomGpu(params: {
  audioBlob: Blob;
  part: 'part1' | 'part2' | 'part3' | 'full_test';
  accent: AccentTargetMode;
  stripExaminer?: boolean;
  swapSpeaker?: boolean;
  baseUrl?: string;
}): Promise<AudioAnalysisResult> {
  const url = (params.baseUrl || getCustomGpuUrl()).replace(/\/+$/, '');
  if (!url) {
    throw new Error('Custom GPU URL is empty. Deploy modal_speech_engine.py and paste your Modal URL.');
  }

  const form = new FormData();
  form.append('audio', params.audioBlob, 'speech.webm');
  form.append('part', params.part);
  form.append('accent', params.accent);
  form.append('strip_examiner', params.stripExaminer ? 'true' : 'false');
  form.append('swap_speaker', params.swapSpeaker ? 'true' : 'false');

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 180_000); // allows cold-start + 30MB full-test upload + GPU pass
  try {
    const res = await fetch(`${url}/analyze`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    globalThis.clearTimeout(timer);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Modal GPU returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      accent_mode?: string;
      compute_ms?: number;
      transcript?: string;
      duration_sec?: number;
      snr_db?: number;
      stress_timing_ratio?: number;
      diarization_summary?: AudioAnalysisResult['diarizationSummary'];
      candidate_audio_mp3_b64?: string;
      pitch_telemetry: PitchTelemetry;
      speaking_telemetry: SpeakingTelemetry;
    };

    return {
      provider: 'custom_gpu',
      regionUsed: `Modal GPU · ${data.accent_mode || params.accent} · ${data.compute_ms ?? 0}ms`,
      durationSec: data.duration_sec ?? 0,
      stressTimingRatio: data.stress_timing_ratio,
      snrDb: data.snr_db,
      diarizationSummary: data.diarization_summary ?? null,
      candidateAudioMp3B64: data.candidate_audio_mp3_b64 || undefined,
      pitchTelemetry: data.pitch_telemetry,
      speakingTelemetry: data.speaking_telemetry,
      azureTranscript: data.transcript,
      rawAzureSegments: [data],
    };
  } catch (e) {
    globalThis.clearTimeout(timer);
    throw e;
  }
}
