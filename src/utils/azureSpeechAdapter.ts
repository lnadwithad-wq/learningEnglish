/**
 * azureSpeechAdapter.ts
 *
 * Plug-and-Play Azure AI Speech Free (F0) Pronunciation Assessment Adapter:
 *  - Reads `import.meta.env.VITE_AZURE_API_KEY` (GitHub Actions secret) & `VITE_AZURE_SPEECH_REGION`
 *  - Decodes recorded audio Blob in-browser -> resamples to 16 kHz Mono 16-bit WAV
 *  - Runs Pure-JS YIN Pitch & Intonation Extractor locally (0 Azure cost!)
 *  - Splits long audio (>26s, e.g. 2-min Part 2 speeches) into sequential <=26s chunks so
 *    Azure REST never truncates AND strictly obeys F0's 1-concurrent-request limit!
 *  - Tracks exact billed seconds in `AzureF0QueueController` (5 free hours = 300 min / month)
 *    and falls back gracefully to Web Speech + YIN Pitch when key is missing or cap reached.
 */
import {
  AzureF0QueueController,
  downsampleTo16k,
  encodeWav16kMono,
  extractPitchYIN,
  parseAndCompressAzurePA,
  type PitchTelemetry,
  type SpeakingTelemetry,
} from './ieltsMvpEngine';

export const AZURE_REGIONS = [
  'southeastasia',
  'eastus',
  'eastus2',
  'westus2',
  'eastasia',
  'westeurope',
] as const;

export const azureQuotaController = new AzureF0QueueController({
  monthlyLimitSec: 18000, // 5 free hours = 300 min/month
  dailySoftCapSec: 900,
});

export function getAzureApiKey(): string {
  return ((import.meta.env.VITE_AZURE_API_KEY as string | undefined) || '').trim();
}

export function getAzureSpeechRegion(): string {
  const envRegion = ((import.meta.env.VITE_AZURE_SPEECH_REGION as string | undefined) || '').trim();
  if (envRegion) return envRegion;
  try {
    return localStorage.getItem('mandy_azure_region')?.trim() || 'southeastasia';
  } catch {
    return 'southeastasia';
  }
}

export function setAzureSpeechRegion(region: string): void {
  try {
    localStorage.setItem('mandy_azure_region', region);
  } catch {
    // ignore
  }
}

export interface AudioAnalysisResult {
  provider: 'azure_speech' | 'custom_gpu' | 'web_speech_local';
  regionUsed?: string;
  durationSec: number;
  stressTimingRatio?: number;
  snrDb?: number;
  diarizationSummary?: {
    enabled: boolean;
    swapped: boolean;
    candidate_segments: number;
    examiner_segments_removed: number;
    candidate_duration_sec?: number;
    examiner_preview: string[];
  } | null;
  candidateAudioMp3B64?: string;
  pitchTelemetry: PitchTelemetry;
  speakingTelemetry: SpeakingTelemetry;
  azureTranscript?: string;
  rawAzureSegments?: unknown[];
  notice?: string;
  azureError?: string;
}

/**
 * Decodes any browser-recorded Blob (WebM/Opus/WAV) into mono 16kHz Float32Array.
 */
async function decodeBlobTo16kMono(blob: Blob): Promise<{ samples16k: Float32Array; durationSec: number }> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const ab = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(ab.slice(0));
    const ch0 = audioBuf.getChannelData(0);
    let mono: Float32Array;
    if (audioBuf.numberOfChannels > 1) {
      const ch1 = audioBuf.getChannelData(1);
      mono = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
    } else {
      mono = ch0;
    }
    const samples16k = downsampleTo16k(mono, audioBuf.sampleRate);
    return { samples16k, durationSec: audioBuf.duration };
  } finally {
    await ctx.close().catch(() => {});
  }
}

function toBase64Utf8(jsonObj: unknown): string {
  const str = JSON.stringify(jsonObj);
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * Runs local YIN pitch + Azure F0 Pronunciation Assessment (if key & quota available).
 */
export async function analyzeRecordedAudio(params: {
  audioBlob: Blob;
  part: 'part1' | 'part2' | 'part3';
  referenceText?: string;
}): Promise<AudioAnalysisResult> {
  const { samples16k, durationSec } = await decodeBlobTo16kMono(params.audioBlob);
  const pitchTelemetry = extractPitchYIN(samples16k, 16000);

  const apiKey = getAzureApiKey();
  const region = getAzureSpeechRegion();

  if (!apiKey) {
    return {
      provider: 'web_speech_local',
      durationSec: Number(durationSec.toFixed(1)),
      pitchTelemetry,
      speakingTelemetry: {
        part: params.part,
        duration_sec: Number(durationSec.toFixed(1)),
        pitch_telemetry: pitchTelemetry,
      },
      notice:
        'VITE_AZURE_API_KEY not detected locally — ran Pure-JS YIN Pitch + Gemini Examiner with Web Speech transcript.',
    };
  }

  const estSec = Math.max(1, Math.ceil(durationSec));
  const quotaCheck = azureQuotaController.canUseAzure(estSec);
  if (!quotaCheck.allowed) {
    return {
      provider: 'web_speech_local',
      durationSec: Number(durationSec.toFixed(1)),
      pitchTelemetry,
      speakingTelemetry: {
        part: params.part,
        duration_sec: Number(durationSec.toFixed(1)),
        pitch_telemetry: pitchTelemetry,
      },
      notice: 'Azure F0 300-min monthly quota reached — fell back cleanly to Web Speech + YIN Pitch.',
    };
  }

  try {
    const runOutcome = await azureQuotaController.runSerialized(estSec, async () => {
      // Chunk into sequential <=26s segments so 2-minute Part 2 speeches never truncate on REST
      const CHUNK_SAMPLES = 26 * 16000;
      const rawSegments: unknown[] = [];
      const transcripts: string[] = [];

      const paHeader = toBase64Utf8({
        ReferenceText: params.referenceText || '',
        GradingSystem: 'HundredMark',
        Granularity: 'Phoneme',
        Dimension: 'Comprehensive',
        PhonemeAlphabet: 'IPA',
        EnableProsodyAssessment: true,
      });

      const endpoint = `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`;

      for (let offset = 0; offset < samples16k.length; offset += CHUNK_SAMPLES) {
        const slice = samples16k.subarray(offset, Math.min(samples16k.length, offset + CHUNK_SAMPLES));
        if (slice.length < 1600) continue; // skip < 0.1s tail
        const wavBuf = encodeWav16kMono(slice, 16000);

        const controller = new AbortController();
        const timer = globalThis.setTimeout(() => controller.abort(), 25_000);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Ocp-Apim-Subscription-Key': apiKey,
              'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
              Accept: 'application/json',
              'Pronunciation-Assessment': paHeader,
            },
            body: wavBuf,
            signal: controller.signal,
          });
          globalThis.clearTimeout(timer);

          if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(`Azure Speech (${region}) returned ${res.status}: ${errTxt.slice(0, 180)}`);
          }
          const json = (await res.json()) as {
            DisplayText?: string;
            NBest?: Array<{
              Display?: string;
              Words?: Array<{ Offset?: number; [k: string]: unknown }>;
            }>;
          };
          // Stitch multi-chunk offsets into one continuous global timeline (100-ns ticks)
          const chunkOffsetTicks = Math.round((offset / 16000) * 10_000_000);
          if (chunkOffsetTicks > 0 && Array.isArray(json.NBest)) {
            for (const nb of json.NBest) {
              if (Array.isArray(nb.Words)) {
                for (const w of nb.Words) {
                  if (typeof w.Offset === 'number') {
                    w.Offset += chunkOffsetTicks;
                  }
                }
              }
            }
          }
          rawSegments.push(json);
          const segText = json.DisplayText || json.NBest?.[0]?.Display || '';
          if (segText) transcripts.push(segText);
        } catch (e) {
          globalThis.clearTimeout(timer);
          throw e;
        }
      }

      return {
        billedSeconds: estSec,
        rawSegments,
        azureTranscript: transcripts.join(' ').trim(),
      };
    });

    if (runOutcome.engine !== 'AZURE_F0') {
      return {
        provider: 'web_speech_local',
        regionUsed: region,
        durationSec: Number(durationSec.toFixed(1)),
        pitchTelemetry,
        speakingTelemetry: {
          part: params.part,
          duration_sec: Number(durationSec.toFixed(1)),
          pitch_telemetry: pitchTelemetry,
        },
        notice: 'Azure F0 300-min monthly quota reached — fell back cleanly to Web Speech + YIN Pitch.',
      };
    }

    const speakingTelemetry = parseAndCompressAzurePA(runOutcome.result.rawSegments, {
      part: params.part,
      pitchSummary: pitchTelemetry,
    });

    return {
      provider: 'azure_speech',
      regionUsed: region,
      durationSec: Number(durationSec.toFixed(1)),
      pitchTelemetry,
      speakingTelemetry,
      azureTranscript: runOutcome.result.azureTranscript,
      rawAzureSegments: runOutcome.result.rawSegments,
    };
  } catch (err) {
    const errMsg = String(err instanceof Error ? err.message : err);
    return {
      provider: 'web_speech_local',
      regionUsed: region,
      durationSec: Number(durationSec.toFixed(1)),
      pitchTelemetry,
      speakingTelemetry: {
        part: params.part,
        duration_sec: Number(durationSec.toFixed(1)),
        pitch_telemetry: pitchTelemetry,
      },
      azureError: errMsg,
      notice: `Azure call failed (${errMsg}) — fell back to Web Speech + Pure-JS YIN Pitch so your grading still completed.`,
    };
  }
}
