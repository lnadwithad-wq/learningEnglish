/**
 * ieltsMvpEngine.ts
 *
 * TypeScript port of Mandy's IELTS Speaking (ASA) & Writing (AWE) Free-Tier MVP Engine.
 * Grounded in:
 *  - Official British Council / IDP / Cambridge May 2023 IELTS Speaking & Writing Band Descriptors
 *  - Empirical ASA research (Brown 1988; Suzukida & Saito 2022; Carter & McCarthy; PitchBench 2026)
 *  - Empirical AWE research (Bolton et al. 2002; Biber & Gray 2010; Kyle & Crossley 2018; Kim & Crossley 2023)
 */
import { getGeminiApiKey } from './geminiGrader';

// ============================================================================
// MODULE 1: AUDIO PREPROCESSING (16 kHz MONO WAV) & PURE-JS YIN PITCH ENGINE
// ============================================================================

export function downsampleTo16k(float32Samples: Float32Array, inputSampleRate = 48000): Float32Array {
  if (!float32Samples || float32Samples.length === 0) return new Float32Array(0);
  if (inputSampleRate === 16000) return float32Samples;

  const ratio = inputSampleRate / 16000;
  const outputLength = Math.floor(float32Samples.length / ratio);
  const result = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(low + 1, float32Samples.length - 1);
    const frac = srcIdx - low;
    result[i] = float32Samples[low] * (1 - frac) + float32Samples[high] * frac;
  }
  return result;
}

export function encodeWav16kMono(float32Samples: Float32Array, inputSampleRate = 16000): ArrayBuffer {
  const pcm16k = downsampleTo16k(float32Samples, inputSampleRate);
  const numSamples = pcm16k.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 16000 * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, pcm16k[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

export interface PitchTelemetry {
  voiced_ratio: number;
  median_f0_hz: number | null;
  semitone_span_p05_p95: number;
  monotone_flag: boolean;
  tone_unit_endings: {
    falling: number;
    rising: number;
    level: number;
    level_share_pct: number;
  };
}

export function extractPitchYIN(
  float32Samples: Float32Array,
  sampleRate = 16000,
  options: {
    frameSize?: number;
    hopSize?: number;
    threshold?: number;
    minHz?: number;
    maxHz?: number;
    rmsGate?: number;
  } = {}
): PitchTelemetry {
  const frameSize = options.frameSize || 1024;
  const hopSize = options.hopSize || 320;
  const threshold = options.threshold || 0.15;
  const minHz = options.minHz || 75;
  const maxHz = options.maxHz || 450;
  const rmsGate = options.rmsGate || 0.01;

  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(Math.floor(frameSize / 2), Math.floor(sampleRate / minHz));

  const frames: Array<{ timeSec: number; f0Hz: number | null; voiced: boolean }> = [];
  const halfFrame = Math.floor(frameSize / 2);

  for (let start = 0; start + frameSize <= float32Samples.length; start += hopSize) {
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = float32Samples[start + i];
      energy += v * v;
    }
    const rms = Math.sqrt(energy / frameSize);
    const timeSec = start / sampleRate;

    if (rms < rmsGate) {
      frames.push({ timeSec, f0Hz: null, voiced: false });
      continue;
    }

    const diff = new Float32Array(maxTau + 1);
    const cmnd = new Float32Array(maxTau + 1);
    cmnd[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0;
      for (let j = 0; j < halfFrame; j++) {
        const delta = float32Samples[start + j] - float32Samples[start + j + tau];
        sum += delta * delta;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmnd[tau] = runningSum === 0 ? 1 : (diff[tau] * tau) / runningSum;
    }

    let tauEstimate = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmnd[tau] < threshold) {
        while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) tau++;
        tauEstimate = tau;
        break;
      }
    }

    if (tauEstimate === -1) {
      frames.push({ timeSec, f0Hz: null, voiced: false });
      continue;
    }

    let refinedTau = tauEstimate;
    if (tauEstimate > minTau && tauEstimate < maxTau) {
      const s0 = cmnd[tauEstimate - 1];
      const s1 = cmnd[tauEstimate];
      const s2 = cmnd[tauEstimate + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-9) {
        refinedTau = tauEstimate + (s2 - s0) / denom;
      }
    }

    const f0Hz = sampleRate / refinedTau;
    if (f0Hz >= minHz && f0Hz <= maxHz) {
      frames.push({ timeSec, f0Hz, voiced: true });
    } else {
      frames.push({ timeSec, f0Hz: null, voiced: false });
    }
  }

  const voicedHz = frames
    .filter((f): f is { timeSec: number; f0Hz: number; voiced: true } => f.voiced && f.f0Hz !== null)
    .map((f) => f.f0Hz)
    .sort((a, b) => a - b);

  if (voicedHz.length < 3) {
    return {
      voiced_ratio: 0,
      median_f0_hz: null,
      semitone_span_p05_p95: 0,
      monotone_flag: false,
      tone_unit_endings: { falling: 0, rising: 0, level: 0, level_share_pct: 0 },
    };
  }

  const pct = (arr: number[], p: number) =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * p)))];
  const f05 = pct(voicedHz, 0.05);
  const f50 = pct(voicedHz, 0.5);
  const f95 = pct(voicedHz, 0.95);
  const semitoneSpan = Number((12 * Math.log2(f95 / Math.max(1, f05))).toFixed(2));

  const endings = { falling: 0, rising: 0, level: 0 };
  const hopSec = hopSize / sampleRate;
  const gapFrames = Math.ceil(0.2 / hopSec);

  let run: Array<{ timeSec: number; f0Hz: number }> = [];
  let unvoicedStreak = 0;

  const classifyRunEnding = (voicedRun: Array<{ timeSec: number; f0Hz: number }>) => {
    if (voicedRun.length < 4) return;
    const tailCount = Math.min(voicedRun.length, Math.max(4, Math.round(0.25 / hopSec)));
    const tail = voicedRun.slice(-tailCount);
    const refHz = tail[0].f0Hz;
    const xs = tail.map((_, idx) => idx * hopSec);
    const ys = tail.map((pt) => 12 * Math.log2(pt.f0Hz / refHz));

    const n = xs.length;
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (xs[i] - meanX) * (ys[i] - meanY);
      den += (xs[i] - meanX) ** 2;
    }
    const slopeStPerSec = den > 1e-9 ? num / den : 0;
    const totalDeltaSt = slopeStPerSec * (xs[n - 1] - xs[0]);

    if (totalDeltaSt <= -1.2) endings.falling++;
    else if (totalDeltaSt >= 1.2) endings.rising++;
    else endings.level++;
  };

  for (const fr of frames) {
    if (fr.voiced && fr.f0Hz !== null) {
      unvoicedStreak = 0;
      run.push({ timeSec: fr.timeSec, f0Hz: fr.f0Hz });
    } else {
      unvoicedStreak++;
      if (unvoicedStreak >= gapFrames && run.length > 0) {
        classifyRunEnding(run);
        run = [];
      }
    }
  }
  if (run.length > 0) classifyRunEnding(run);

  const totalEndings = endings.falling + endings.rising + endings.level;
  const levelSharePct = totalEndings > 0 ? Math.round((endings.level / totalEndings) * 100) : 0;

  return {
    voiced_ratio: Number((voicedHz.length / Math.max(1, frames.length)).toFixed(2)),
    median_f0_hz: Number(f50.toFixed(1)),
    semitone_span_p05_p95: semitoneSpan,
    monotone_flag: semitoneSpan < 4.0,
    tone_unit_endings: {
      ...endings,
      level_share_pct: levelSharePct,
    },
  };
}

// ============================================================================
// MODULE 2: SPEAKING TELEMETRY & HFL/LFL PHONEME FILTER (AZURE PA -> COMPACT)
// ============================================================================

const TICKS_PER_MS = 10000;
const TICKS_PER_SEC = 10000000;

export const HFL_LFL_LOOKUP = {
  hflConsonantPairs: new Set([
    'p|b', 'p|f', 'm|n', 'n|l', 'l|r', 'l|ɹ', 'f|h', 't|d',
    'k|g', 'k|ɡ', 's|z', 's|ʃ', 'b|v', 'f|v', 's|ʒ',
  ]),
  hflConsonantFallbacks: new Set([
    'p', 'm', 'l', 'r', 'ɹ', 'h', 'k', 'g', 'ɡ', 'b', 'n', 'w', 'd', 'v', 's', 'z', 't', 'f',
  ]),
  hflVowelPairs: new Set([
    'e|æ', 'ɛ|æ', 'æ|ʌ', 'æ|ɒ', 'æ|ɑ', 'æ|ɑː', 'ʌ|ɒ', 'ʌ|ɑ', 'ʌ|ɑː',
    'ɔː|əʊ', 'ɔ|oʊ', 'ɔː|oʊ', 'e|ɪ', 'ɛ|ɪ', 'iː|ɪ', 'i|ɪ', 'e|eɪ', 'ɛ|eɪ',
    'ɑː|aɪ', 'ɑ|aɪ', 'ɜː|əʊ', 'ɝ|oʊ', 'ɜr|oʊ',
  ]),
  lflPairs: new Set([
    'f|θ', 'dʒ|j', 'ð|d', 'θ|s', 'θ|ð', 'v|ð', 'v|z', 'ð|z',
    'ʊ|uː', 'ʊ|u', 'ɔː|ɔɪ', 'ɔ|ɔɪ', 'uː|ʊə', 'u|ʊr',
  ]),
  lflSinglePhonemes: new Set(['θ', 'ð', 'ʃ', 'ʒ', 'dʒ', 'tʃ', 'j', 'ʊ', 'uː', 'u']),
};

function canonicalPair(a: string, b: string): string {
  const x = (a || '').toLowerCase().trim();
  const y = (b || '').toLowerCase().trim();
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

export type PhonemeLoadClass = 'HFL_CONSONANT' | 'HFL_VOWEL' | 'LFL_ACCENT' | 'NEUTRAL';

export function classifyPhonemeError(
  targetPhoneme: string,
  realizedPhoneme = ''
): { load: PhonemeLoadClass; weight: number } {
  const t = (targetPhoneme || '').toLowerCase().trim();
  const r = (realizedPhoneme || '').toLowerCase().trim();

  if (t && r && t !== r) {
    const pair = canonicalPair(t, r);
    const revPair = `${r}|${t}`;
    if (HFL_LFL_LOOKUP.lflPairs.has(pair) || HFL_LFL_LOOKUP.lflPairs.has(revPair)) {
      return { load: 'LFL_ACCENT', weight: 0.2 };
    }
    if (HFL_LFL_LOOKUP.hflConsonantPairs.has(pair) || HFL_LFL_LOOKUP.hflConsonantPairs.has(revPair)) {
      return { load: 'HFL_CONSONANT', weight: 1.0 };
    }
    if (HFL_LFL_LOOKUP.hflVowelPairs.has(pair) || HFL_LFL_LOOKUP.hflVowelPairs.has(revPair)) {
      return { load: 'HFL_VOWEL', weight: 0.85 };
    }
  }

  if (HFL_LFL_LOOKUP.lflSinglePhonemes.has(t)) {
    return { load: 'LFL_ACCENT', weight: 0.25 };
  }
  if (HFL_LFL_LOOKUP.hflConsonantFallbacks.has(t)) {
    return { load: 'HFL_CONSONANT', weight: 0.85 };
  }
  return { load: 'NEUTRAL', weight: 0.5 };
}

const CLAUSE_BOUNDARY_WORDS = new Set([
  'and', 'but', 'or', 'so', 'because', 'although', 'though', 'while', 'when',
  'if', 'which', 'who', 'that', 'however', 'therefore', 'actually', 'well',
]);

export interface PhonemeErrorItem {
  word: string;
  target: string;
  realized: string | null;
  score: number;
  load: PhonemeLoadClass;
}

export interface WordHeatmapItem {
  word: string;
  accuracy_score: number | null;
  error_type: string;
  unexpected_break: boolean;
  missing_break: boolean;
  phonemes: Array<{
    phoneme: string;
    accuracy_score: number;
    heard: string | null;
    load: PhonemeLoadClass;
  }>;
}

export interface SpeakingTelemetry {
  error?: string;
  part: string;
  duration_sec?: number;
  phonation_sec?: number;
  total_words?: number;
  total_syllables?: number;
  fluency_metrics?: {
    pause_cutoff_ms: number;
    AR_syll_per_min: number;
    SR_syll_per_min: number;
    MLR_syll_per_run: number;
    PTR_pct: number;
    silent_pauses: number;
    mid_clause_pauses: number;
    end_clause_pauses: number;
    mid_clause_pause_ratio: number;
  };
  azure_raw_averages?: {
    accuracy: number | null;
    fluency: number | null;
    completeness: number | null;
    prosody: number | null;
    unexpected_breaks_gt_075: number;
    missing_breaks_gt_075: number;
  };
  phonetic_load_analysis?: {
    total_phonemes: number;
    hfl_error_count: number;
    hfl_error_rate: number;
    lfl_accent_only_count: number;
    top_hfl_errors: PhonemeErrorItem[];
    lfl_accent_examples: PhonemeErrorItem[];
  };
  word_heatmap?: WordHeatmapItem[];
  pitch_telemetry?: PitchTelemetry | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseAndCompressAzurePA(
  azureInput: any,
  options: {
    part?: string;
    pauseCutoffMs?: number;
    breakConfidenceThreshold?: number;
    phonemeErrorThreshold?: number;
    pitchSummary?: PitchTelemetry | null;
  } = {}
): SpeakingTelemetry {
  const part = options.part || 'part2';
  const pauseCutoffMs = options.pauseCutoffMs || (part === 'part2' ? 250 : 200);
  const breakConfidenceThreshold = options.breakConfidenceThreshold || 0.75;
  const phonemeErrorThreshold = options.phonemeErrorThreshold || 65;

  const segments = Array.isArray(azureInput) ? azureInput : [azureInput];
  const allWords: any[] = [];
  let totalSyllables = 0;
  let prosodySum = 0;
  let prosodyCount = 0;
  let accuracySum = 0;
  let accuracyCount = 0;
  let fluencySum = 0;
  let fluencyCount = 0;
  let completenessSum = 0;
  let completenessCount = 0;

  for (const seg of segments) {
    const nbest = seg?.NBest?.[0];
    if (!nbest) continue;
    const pa = nbest.PronunciationAssessment || {};
    const accVal =
      typeof pa.AccuracyScore === 'number'
        ? pa.AccuracyScore
        : typeof nbest.AccuracyScore === 'number'
        ? nbest.AccuracyScore
        : null;
    const fluVal =
      typeof pa.FluencyScore === 'number'
        ? pa.FluencyScore
        : typeof nbest.FluencyScore === 'number'
        ? nbest.FluencyScore
        : null;
    const compVal =
      typeof pa.CompletenessScore === 'number'
        ? pa.CompletenessScore
        : typeof nbest.CompletenessScore === 'number'
        ? nbest.CompletenessScore
        : null;
    const prosVal =
      typeof pa.ProsodyScore === 'number'
        ? pa.ProsodyScore
        : typeof nbest.ProsodyScore === 'number'
        ? nbest.ProsodyScore
        : null;

    if (accVal !== null) {
      accuracySum += accVal;
      accuracyCount++;
    }
    if (fluVal !== null) {
      fluencySum += fluVal;
      fluencyCount++;
    }
    if (compVal !== null) {
      completenessSum += compVal;
      completenessCount++;
    }
    if (prosVal !== null) {
      prosodySum += prosVal;
      prosodyCount++;
    }

    const words = nbest.Words || [];
    for (const w of words) {
      allWords.push(w);
      if (Array.isArray(w.Syllables) && w.Syllables.length > 0) {
        totalSyllables += w.Syllables.length;
      } else {
        const est = (w.Word || '').toLowerCase().replace(/[^a-z]/g, '').match(/[aeiouy]+/g);
        totalSyllables += Math.max(1, est ? est.length : 1);
      }
    }
  }

  if (allWords.length === 0) {
    return { error: 'NO_WORDS_IN_AZURE_RESPONSE', part, pitch_telemetry: options.pitchSummary || null };
  }

  allWords.sort((a, b) => (a.Offset || 0) - (b.Offset || 0));

  const firstStartTicks = allWords[0].Offset || 0;
  const lastWord = allWords[allWords.length - 1];
  const lastEndTicks = (lastWord.Offset || 0) + (lastWord.Duration || 0);
  const totalDurationSec = Math.max(0.1, (lastEndTicks - firstStartTicks) / TICKS_PER_SEC);

  let silentPauseCount = 0;
  let silentPauseTotalMs = 0;
  let midClausePauses = 0;
  let endClausePauses = 0;
  let unexpectedBreakCount = 0;
  let missingBreakCount = 0;

  const hflErrors: PhonemeErrorItem[] = [];
  const lflAccentOnly: PhonemeErrorItem[] = [];
  const wordHeatmap: WordHeatmapItem[] = [];
  let totalPhonemesEvaluated = 0;

  for (let i = 0; i < allWords.length; i++) {
    const w = allWords[i];
    const wpa = w.PronunciationAssessment || {};

    const breakFeedback = wpa.Feedback?.Prosody?.Break || w.Feedback?.Prosody?.Break;
    let hasUnexpectedBreak = false;
    let hasMissingBreak = false;
    if (breakFeedback) {
      const errorTypes: string[] = Array.isArray(breakFeedback.ErrorTypes)
        ? breakFeedback.ErrorTypes
        : [];
      const hasErrorTypesList = errorTypes.length > 0;
      const ubConf = breakFeedback.UnexpectedBreak?.Confidence ?? 0;
      const mbConf = breakFeedback.MissingBreak?.Confidence ?? 0;
      const isFlaggedUnexpected = hasErrorTypesList
        ? errorTypes.includes('UnexpectedBreak') && ubConf > breakConfidenceThreshold
        : ubConf > breakConfidenceThreshold;
      const isFlaggedMissing = hasErrorTypesList
        ? errorTypes.includes('MissingBreak') && mbConf > breakConfidenceThreshold
        : false;
      if (isFlaggedUnexpected) {
        unexpectedBreakCount++;
        hasUnexpectedBreak = true;
      }
      if (isFlaggedMissing) {
        missingBreakCount++;
        hasMissingBreak = true;
      }
    }

    if (i < allWords.length - 1) {
      const next = allWords[i + 1];
      const gapTicks = (next.Offset || 0) - ((w.Offset || 0) + (w.Duration || 0));
      const gapMs = gapTicks / TICKS_PER_MS;
      if (gapMs >= pauseCutoffMs) {
        silentPauseCount++;
        silentPauseTotalMs += gapMs;

        const wordText = (w.Word || '').trim();
        const nextWordLower = (next.Word || '').toLowerCase().replace(/[^a-z]/g, '');
        const isEndClause = /[.!?;,]$/.test(wordText) || CLAUSE_BOUNDARY_WORDS.has(nextWordLower);
        if (isEndClause) endClausePauses++;
        else midClausePauses++;
      }
    }

    const phonemes = w.Phonemes || [];
    const wordPhonemes: WordHeatmapItem['phonemes'] = [];
    for (const ph of phonemes) {
      totalPhonemesEvaluated++;
      const score =
        typeof ph.PronunciationAssessment?.AccuracyScore === 'number'
          ? ph.PronunciationAssessment.AccuracyScore
          : typeof ph.AccuracyScore === 'number'
          ? ph.AccuracyScore
          : 100;
      const realized =
        ph.PronunciationAssessment?.NBestPhonemes?.[0]?.Phoneme ||
        ph.NBestPhonemes?.[0]?.Phoneme ||
        '';
      const classification = classifyPhonemeError(ph.Phoneme, realized);
      wordPhonemes.push({
        phoneme: ph.Phoneme || '',
        accuracy_score: Math.round(score),
        heard: realized && realized !== ph.Phoneme ? realized : null,
        load: classification.load,
      });
      if (score < phonemeErrorThreshold) {
        const item: PhonemeErrorItem = {
          word: w.Word,
          target: ph.Phoneme,
          realized: realized || null,
          score: Math.round(score),
          load: classification.load,
        };
        if (classification.load === 'LFL_ACCENT') {
          lflAccentOnly.push(item);
        } else if (classification.load === 'HFL_CONSONANT' || classification.load === 'HFL_VOWEL') {
          hflErrors.push(item);
        }
      }
    }

    const wordAcc =
      typeof wpa.AccuracyScore === 'number'
        ? Math.round(wpa.AccuracyScore)
        : typeof w.AccuracyScore === 'number'
        ? Math.round(w.AccuracyScore)
        : null;

    wordHeatmap.push({
      word: w.Word || '',
      accuracy_score: wordAcc,
      error_type: wpa.ErrorType || w.ErrorType || 'None',
      unexpected_break: hasUnexpectedBreak,
      missing_break: hasMissingBreak,
      phonemes: wordPhonemes,
    });
  }

  const silentPauseTotalSec = silentPauseTotalMs / 1000;
  const phonationSec = Math.max(0.1, totalDurationSec - silentPauseTotalSec);

  const arSyllPerMin = (totalSyllables / phonationSec) * 60;
  const srSyllPerMin = (totalSyllables / totalDurationSec) * 60;
  const mlrSyllPerRun = totalSyllables / (silentPauseCount + 1);
  const ptrPct = (phonationSec / totalDurationSec) * 100;
  const hflErrorRate = totalPhonemesEvaluated > 0 ? hflErrors.length / totalPhonemesEvaluated : 0;

  return {
    part,
    duration_sec: Number(totalDurationSec.toFixed(2)),
    phonation_sec: Number(phonationSec.toFixed(2)),
    total_words: allWords.length,
    total_syllables: totalSyllables,
    fluency_metrics: {
      pause_cutoff_ms: pauseCutoffMs,
      AR_syll_per_min: Number(arSyllPerMin.toFixed(1)),
      SR_syll_per_min: Number(srSyllPerMin.toFixed(1)),
      MLR_syll_per_run: Number(mlrSyllPerRun.toFixed(2)),
      PTR_pct: Number(ptrPct.toFixed(1)),
      silent_pauses: silentPauseCount,
      mid_clause_pauses: midClausePauses,
      end_clause_pauses: endClausePauses,
      mid_clause_pause_ratio: silentPauseCount > 0 ? Number((midClausePauses / silentPauseCount).toFixed(2)) : 0,
    },
    azure_raw_averages: {
      accuracy: accuracyCount ? Number((accuracySum / accuracyCount).toFixed(1)) : null,
      fluency: fluencyCount ? Number((fluencySum / fluencyCount).toFixed(1)) : null,
      completeness: completenessCount ? Number((completenessSum / completenessCount).toFixed(1)) : null,
      prosody: prosodyCount ? Number((prosodySum / prosodyCount).toFixed(1)) : null,
      unexpected_breaks_gt_075: unexpectedBreakCount,
      missing_breaks_gt_075: missingBreakCount,
    },
    phonetic_load_analysis: {
      total_phonemes: totalPhonemesEvaluated,
      hfl_error_count: hflErrors.length,
      hfl_error_rate: Number(hflErrorRate.toFixed(4)),
      lfl_accent_only_count: lflAccentOnly.length,
      top_hfl_errors: hflErrors.sort((a, b) => a.score - b.score).slice(0, 10),
      lfl_accent_examples: lflAccentOnly.slice(0, 5),
    },
    word_heatmap: wordHeatmap,
    pitch_telemetry: options.pitchSummary || null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ============================================================================
// MODULE 3: WRITING EMPIRICAL TELEMETRY EXTRACTOR (MAY 2023 AWE RESEARCH)
// ============================================================================

export const BOLTON_OVERUSED_LINKERS = [
  { phrase: 'lastly', overuseRatio: 17.4 },
  { phrase: 'besides', overuseRatio: 16.8 },
  { phrase: 'moreover', overuseRatio: 14.9 },
  { phrase: 'secondly', overuseRatio: 12.9 },
  { phrase: 'firstly', overuseRatio: 12.5 },
  { phrase: 'consequently', overuseRatio: 11.2 },
  { phrase: 'furthermore', overuseRatio: 9.5 },
  { phrase: 'in addition', overuseRatio: 8.2 },
  { phrase: 'all in all', overuseRatio: 10.0 },
  { phrase: 'in a nutshell', overuseRatio: 10.0 },
];

const BOILERPLATE_PATTERNS = [
  /every coin has two sides/i,
  /this essay will discuss both views and give my own opinion/i,
  /with the rapid development of (science and technology|society|modern society)/i,
  /it is an undeniable fact that/i,
  /in today'?s fast-paced world/i,
  /from my point of view,?\s+i (strongly|totally) agree/i,
];

const SPOKEN_REGISTER_PATTERNS = [
  /\b(don't|can't|won't|isn't|aren't|it's|they're|we're|you're|gonna|wanna|kinda|sorta)\b/gi,
  /\b(a lot of|lots of|stuff|things like that|pretty much|super|really good|very bad)\b/gi,
];

export function computeMTLD(tokens: string[], ttrThreshold = 0.72): number {
  if (!tokens || tokens.length < 10) return 0;

  const calcOnePass = (arr: string[]) => {
    let factors = 0;
    let count = 0;
    const seen = new Set<string>();
    for (let i = 0; i < arr.length; i++) {
      count++;
      seen.add(arr[i]);
      const ttr = seen.size / count;
      if (ttr <= ttrThreshold) {
        factors++;
        count = 0;
        seen.clear();
      }
    }
    if (count > 0) {
      const partialTtr = seen.size / count;
      factors += (1 - partialTtr) / (1 - ttrThreshold);
    }
    return factors > 0 ? arr.length / factors : arr.length;
  };

  const forward = calcOnePass(tokens);
  const backward = calcOnePass([...tokens].reverse());
  return Number(((forward + backward) / 2).toFixed(2));
}

export interface WritingTelemetry {
  task_type: 'task1' | 'task2';
  word_count: number;
  min_word_requirement: number;
  under_length: boolean;
  paragraph_count: number;
  paragraph_word_counts: number[];
  is_non_connected_prose: boolean;
  sentence_count: number;
  avg_sentence_length: number;
  cohesion_audit: {
    bolton_linker_count: number;
    front_loaded_linker_count: number;
    front_loaded_linker_ratio: number;
    hits: Array<{ phrase: string; front_loaded: boolean; bolton_overuse_x: number }>;
  };
  lexical_audit: {
    mtld_diversity: number;
    copied_prompt_5grams: number;
    boilerplate_hits: string[];
    spoken_register_drift_count: number;
    spoken_register_examples: string[];
  };
  syntactic_compression_proxy: {
    nominalization_per_100w: number;
    prepositional_density_per_100w: number;
    clausal_subordinator_per_100w: number;
    comma_splice_risk_count: number;
  };
}

export function extractWritingTelemetry(
  essayText: string,
  options: { taskType?: 'task1' | 'task2'; promptText?: string } = {}
): WritingTelemetry {
  const taskType = options.taskType || 'task2';
  const promptText = options.promptText || '';
  const minWords = taskType === 'task1' ? 150 : 250;

  const rawText = (essayText || '').trim();
  const paragraphs = rawText
    .split(/\n\s*\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const lines = rawText.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const bulletLines = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l));
  const isNonConnectedProse =
    bulletLines.length >= 2 && bulletLines.length / Math.max(1, lines.length) >= 0.35;

  const tokens = (rawText.toLowerCase().match(/[a-z']+/g) || []).filter(Boolean);
  const wordCount = tokens.length;
  const sentences = rawText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const linkerHits: Array<{ phrase: string; front_loaded: boolean; bolton_overuse_x: number }> = [];
  let frontLoadedLinkerCount = 0;
  for (const s of sentences) {
    const sLower = s.toLowerCase();
    for (const item of BOLTON_OVERUSED_LINKERS) {
      const re = new RegExp(`\\b${item.phrase}\\b`, 'i');
      if (re.test(sLower)) {
        const isFrontLoaded = new RegExp(`^${item.phrase}\\b`, 'i').test(sLower);
        if (isFrontLoaded) frontLoadedLinkerCount++;
        linkerHits.push({
          phrase: item.phrase,
          front_loaded: isFrontLoaded,
          bolton_overuse_x: item.overuseRatio,
        });
      }
    }
  }

  const promptTokens = promptText.toLowerCase().match(/[a-z]+/g) || [];
  let copied5Grams = 0;
  if (promptTokens.length >= 5 && tokens.length >= 5) {
    const promptGrams = new Set<string>();
    for (let i = 0; i <= promptTokens.length - 5; i++) {
      promptGrams.add(promptTokens.slice(i, i + 5).join(' '));
    }
    for (let i = 0; i <= tokens.length - 5; i++) {
      if (promptGrams.has(tokens.slice(i, i + 5).join(' '))) copied5Grams++;
    }
  }

  const boilerplateHits = BOILERPLATE_PATTERNS.filter((re) => re.test(rawText)).map((re) => re.source);

  const spokenHits: string[] = [];
  for (const re of SPOKEN_REGISTER_PATTERNS) {
    const matches = rawText.match(re) || [];
    spokenHits.push(...matches.map((m) => m.toLowerCase()));
  }

  const nominalizations = tokens.filter(
    (w) => w.length >= 7 && /(tion|sion|ment|ity|ance|ence|ship)$/.test(w)
  ).length;
  const prepositions = tokens.filter((w) =>
    /^(of|in|for|with|on|at|from|by|about|as|into|through|over|between|against|during|without|within)$/.test(w)
  ).length;
  const clausalMarkers = tokens.filter((w) =>
    /^(that|because|if|when|while|although|though|since|unless)$/.test(w)
  ).length;

  const commaSpliceMatches =
    rawText.match(/,\s*(however|therefore|moreover|furthermore|consequently|nevertheless)\s*,/gi) || [];

  const mtld = computeMTLD(tokens);
  const avgSentenceLen = sentences.length > 0 ? Number((wordCount / sentences.length).toFixed(1)) : 0;

  return {
    task_type: taskType,
    word_count: wordCount,
    min_word_requirement: minWords,
    under_length: wordCount < minWords,
    paragraph_count: paragraphs.length,
    paragraph_word_counts: paragraphs.map((p) => (p.match(/[a-z']+/gi) || []).length),
    is_non_connected_prose: isNonConnectedProse,
    sentence_count: sentences.length,
    avg_sentence_length: avgSentenceLen,
    cohesion_audit: {
      bolton_linker_count: linkerHits.length,
      front_loaded_linker_count: frontLoadedLinkerCount,
      front_loaded_linker_ratio: sentences.length
        ? Number((frontLoadedLinkerCount / sentences.length).toFixed(2))
        : 0,
      hits: linkerHits.slice(0, 12),
    },
    lexical_audit: {
      mtld_diversity: mtld,
      copied_prompt_5grams: copied5Grams,
      boilerplate_hits: boilerplateHits,
      spoken_register_drift_count: spokenHits.length,
      spoken_register_examples: [...new Set(spokenHits)].slice(0, 8),
    },
    syntactic_compression_proxy: {
      nominalization_per_100w: wordCount ? Number(((nominalizations / wordCount) * 100).toFixed(2)) : 0,
      prepositional_density_per_100w: wordCount ? Number(((prepositions / wordCount) * 100).toFixed(2)) : 0,
      clausal_subordinator_per_100w: wordCount ? Number(((clausalMarkers / wordCount) * 100).toFixed(2)) : 0,
      comma_splice_risk_count: commaSpliceMatches.length,
    },
  };
}

// ============================================================================
// MODULE 4: EXAMINER-VERIFIED CONDITIONAL BAND GATE ENGINES
// ============================================================================

function clampBand(val: number): number {
  return Math.max(0, Math.min(9, Math.round(val || 0)));
}

export function roundIeltsSpeaking(fc: number, lr: number, gra: number, p: number) {
  const sum = fc + lr + gra + p;
  const rawAvg = sum / 4;
  const finalBand = Math.floor(rawAvg * 2) / 2;
  const remainder = sum % 4;
  const borderlineFlag = remainder === 1 || remainder === 3;
  return { rawAvg, finalBand, borderlineFlag };
}

export function roundIeltsWriting(taskScore: number, cc: number, lr: number, gra: number) {
  const rawAvg = (taskScore + cc + lr + gra) / 4;
  const finalBand = Math.round(rawAvg * 2) / 2;
  return { rawAvg, finalBand };
}

export function applySpeakingBandGates(
  rawScores: { FC: number; LR: number; GRA: number; P: number },
  telemetry: Partial<SpeakingTelemetry> = {},
  flags: {
    comprehensibilityHigh?: boolean;
    showsBand6PlusSomeBand8Pron?: boolean;
    hasNonNativeGraError?: boolean;
    wideComplexRange?: boolean;
    rarelyImpedes?: boolean;
  } = {}
) {
  let fc = clampBand(rawScores.FC);
  let lr = clampBand(rawScores.LR);
  let gra = clampBand(rawScores.GRA);
  let p = clampBand(rawScores.P);
  const gatesApplied: string[] = [];

  const hflRate = telemetry?.phonetic_load_analysis?.hfl_error_rate ?? 0;
  const lflCount = telemetry?.phonetic_load_analysis?.lfl_accent_only_count ?? 0;
  if (flags.comprehensibilityHigh && hflRate < 0.05 && lflCount > 0 && p < 7) {
    p = 7;
    gatesApplied.push('ACCENT_NEUTRALITY_OVERRIDE: Lifted P to 7 (low HFL error rate, LFL accent-only features)');
  }

  if (flags.showsBand6PlusSomeBand8Pron && p === 6) {
    p = 7;
    gatesApplied.push('PRONUNCIATION_ODD_BAND_BRIDGE: Applied Band 7 bridge (Band 6 baseline + some Band 8 features)');
  }

  if (p <= 4) {
    gatesApplied.push('UNINTELLIGIBILITY_CASCADE: P <= 4 severely impedes comprehension; downstream FC/LR/GRA capped <= 5');
    if (fc > 5) fc = 5;
    if (lr > 5) lr = 5;
    if (gra > 5) gra = 5;
  }

  if (gra === 9 && flags.hasNonNativeGraError) {
    gra = 8;
    gatesApplied.push('GRA_BAND9_CEILING: Non-native grammatical error detected; capped GRA at 8');
  }

  if (gra < 6 && flags.wideComplexRange && flags.rarelyImpedes) {
    gra = 6;
    gatesApplied.push('GRA_RISK_TAKER_FLOOR: Wide complex structures with rare communication breakdown; floored GRA at 6');
  }

  if (p >= 8 && telemetry?.pitch_telemetry?.monotone_flag) {
    p = 7;
    gatesApplied.push('PITCH_MONOTONE_CAP: Narrow F0 semitone span (< 4 st) caps P at 7');
  }

  const { rawAvg, finalBand, borderlineFlag } = roundIeltsSpeaking(fc, lr, gra, p);

  return {
    criteria: { FC: fc, LR: lr, GRA: gra, P: p },
    raw_average: rawAvg,
    overall_band: finalBand,
    borderline_flag: borderlineFlag,
    gates_applied: gatesApplied,
  };
}

export function applyWritingBandGates(
  rawScores: { TA?: number; TR?: number; CC: number; LR: number; GRA: number },
  telemetry: Partial<WritingTelemetry> = {},
  flags: {
    missingOverview?: boolean;
    mechanicalCellListing?: boolean;
    unansweredPromptPart?: boolean;
    partialPromptCoverage?: boolean;
    heavyMemorizedTemplate?: boolean;
    mechanicalCohesion?: boolean;
    hasSystematicGraErrors?: boolean;
  } = {},
  taskType: 'task1' | 'task2' = 'task2'
) {
  const taskKey = taskType === 'task1' ? 'TA' : 'TR';
  let taskScore = clampBand(rawScores[taskKey] ?? rawScores.TR ?? rawScores.TA ?? 0);
  let cc = clampBand(rawScores.CC);
  let lr = clampBand(rawScores.LR);
  let gra = clampBand(rawScores.GRA);
  const gatesApplied: string[] = [];

  if (telemetry?.is_non_connected_prose && taskScore > 4) {
    taskScore = 4;
    gatesApplied.push(`${taskKey}_NON_CONNECTED_PROSE_CAP: Bullet/list format caps ${taskKey} at 4`);
  }

  if (taskType === 'task1') {
    if ((flags.missingOverview || flags.mechanicalCellListing) && taskScore > 5) {
      taskScore = 5;
      gatesApplied.push('TA_OVERVIEW_OR_MECHANICAL_CAP: Missing clear overview or mechanical data listing caps TA at 5');
    }
  }

  if (taskType === 'task2') {
    if (flags.unansweredPromptPart && taskScore > 5) {
      taskScore = 5;
      gatesApplied.push('TR_UNANSWERED_SUBPART_CAP: Unanswered prompt sub-part caps TR at 5');
    } else if (flags.partialPromptCoverage && taskScore > 6) {
      taskScore = 6;
      gatesApplied.push('TR_PARTIAL_COVERAGE_CAP: Uneven/partial prompt coverage caps TR at 6');
    }
  }

  if (flags.heavyMemorizedTemplate && lr > 4) {
    lr = 4;
    gatesApplied.push('LR_MEMORIZED_TEMPLATE_CAP: Heavy reliance on inappropriate memorized templates caps LR at 4');
  }

  const frontLinkerRatio = telemetry?.cohesion_audit?.front_loaded_linker_ratio ?? 0;
  if (frontLinkerRatio >= 0.35 && flags.mechanicalCohesion && cc > 6) {
    cc = 6;
    gatesApplied.push('CC_MECHANICAL_LINKER_CAP: Heavy front-loaded linker overuse with mechanical cohesion caps CC at 6');
  }

  if (gra >= 8 && flags.hasSystematicGraErrors) {
    gra = 7;
    gatesApplied.push('GRA_SYSTEMATIC_ERROR_CAP: Persistent systematic grammatical errors cap GRA at 7');
  }

  const { rawAvg, finalBand } = roundIeltsWriting(taskScore, cc, lr, gra);

  return {
    criteria: { [taskKey]: taskScore, CC: cc, LR: lr, GRA: gra } as Record<string, number>,
    raw_average: rawAvg,
    overall_band: finalBand,
    gates_applied: gatesApplied,
  };
}

// ============================================================================
// MODULE 5: DUAL-LAYER MISTAKE DISPLAY & PROMPT BUILDERS
// ============================================================================

export interface MistakeItem2027 {
  criterion?: string;
  error_type: string;
  quote: string;
  correction: string;
  why: string;
  severity_rank: number;
  is_recurring_past_mistake?: boolean;
}

export type MistakeDisplayMode = 'top_priorities_only' | 'all_with_top_priorities_pinned';

export function formatMistakeDisplay(
  fullMistakeInventory: MistakeItem2027[] = [],
  userSetting: { mode?: MistakeDisplayMode; topN?: number } = {}
) {
  const mode = userSetting.mode || 'top_priorities_only';
  const topN = Math.max(1, Math.min(5, userSetting.topN || 3));

  const sorted = [...fullMistakeInventory].sort(
    (a, b) => (b.severity_rank || 0) - (a.severity_rank || 0)
  );
  const topPriorities = sorted.slice(0, topN);
  const remaining = sorted.slice(topN);

  if (mode === 'all_with_top_priorities_pinned') {
    return {
      display_mode: mode,
      pinned_top_priorities: topPriorities,
      other_mistakes: remaining,
      total_logged_to_db: fullMistakeInventory.length,
    };
  }
  return {
    display_mode: 'top_priorities_only' as const,
    visible_mistakes: topPriorities,
    hidden_count_saved_to_db: remaining.length,
    total_logged_to_db: fullMistakeInventory.length,
  };
}

export function buildSpeakingExaminerPrompt(params: {
  part: string;
  question: string;
  transcript: string;
  telemetry: unknown;
  pastMistakes?: string[];
}) {
  return `You are a certified senior IELTS Speaking Examiner (2023 British Council / IDP Band Descriptors).
Evaluate ONLY using the verified transcript and deterministic acoustic/phonetic telemetry below. DO NOT hallucinate audio features not present in telemetry.

### CRITICAL EXAMINER RULES (MANDATORY)
1. SPOKEN-GRAMMAR WHITELIST (Carter & McCarthy): NEVER penalize natural spoken English under GRA:
   - Heads (left dislocation: "My uncle, he loves fishing"), tails (right dislocation: "It's great, that place"), situational/textual ellipsis ("Sounds good"), free-standing "which"-clauses, direct speech, question tags, vague language ("or something"), contractions.
   - Count false starts / online reformulations under FC (self-correction/hesitation), NEVER under GRA.
2. ACCENT NEUTRALITY (HFL vs. LFL):
   - Penalize High Functional Load (HFL) errors in \`phonetic_load_analysis.top_hfl_errors\` that risk intelligibility.
   - NEVER cap Pronunciation at Band 6 for Low Functional Load (LFL) accent-only features (e.g., /θ/-/s/, /ð/-/d/) if speech is effortlessly intelligible.
   - Explicitly use odd bands (5, 7) when performance shows all features of the lower even band plus some positive features of the higher even band.
3. FLUENCY GROUNDING:
   - Rely primarily on MLR (mean length of run), mid-clause pause ratio, and SR (speech rate), NOT raw articulation rate.
4. BAND CALIBRATION (DO NOT DEFAULT TO 7):
   - Evaluate each criterion independently from 0 to 9 based strictly on the May 2023 descriptors and telemetry:
     * Pronunciation (P): If Azure Accuracy >= 90, Prosody >= 82, HFL error rate < 0.02, and speech is effortlessly intelligible, award Band 8 or 9 (NOT Band 7!).
     * Fluency (FC): If Speech Rate is natural (160-210 syll/min), MLR >= 12 syllables, and self-corrections are rare/content-related, award Band 8 or 9.
     * Lexical Resource (LR) & GRA: Ignore obvious single-word STT homophone artifacts (e.g. "tongue" vs "song") when context is unmistakably clear; award Band 8-9 when idiomaticity and complex spoken structures are sustained.
5. DUAL-LAYER MISTAKE LOGGING:
   - Log EVERY genuine error into \`full_mistake_inventory\` (with criterion, error_type, quote, fix, severity_rank 1-10, and whether it repeats a past mistake).
6. Never use em dashes or en dashes.

### INPUT DATA
- Part: ${params.part}
- Prompt: ${JSON.stringify(params.question)}
- Transcript: ${JSON.stringify(params.transcript)}
- Deterministic Telemetry JSON: ${JSON.stringify(params.telemetry)}
- User's Recurring Past Mistakes: ${JSON.stringify((params.pastMistakes || []).slice(0, 10))}

### REQUIRED JSON OUTPUT SCHEMA
Return ONLY valid JSON matching this exact structure (replace <integer 0-9> with your genuine independent band score for each criterion):
{
  "raw_scores": { "FC": "<integer 0-9>", "LR": "<integer 0-9>", "GRA": "<integer 0-9>", "P": "<integer 0-9>" },
  "gate_flags": {
    "comprehensibilityHigh": true,
    "showsBand6PlusSomeBand8Pron": false,
    "hasNonNativeGraError": false,
    "wideComplexRange": true,
    "rarelyImpedes": true
  },
  "criterion_rationale": {
    "FC": "Concise 2-sentence evidence-grounded rationale citing MLR/pauses.",
    "LR": "Concise 2-sentence rationale citing collocations/idiomaticity.",
    "GRA": "Concise 2-sentence rationale respecting spoken-grammar whitelist.",
    "P": "Concise 2-sentence rationale citing HFL/LFL & pitch contour."
  },
  "full_mistake_inventory": [
    {
      "criterion": "FC",
      "error_type": "short_tag",
      "quote": "verbatim excerpt",
      "correction": "natural spoken fix",
      "why": "1-sentence explanation",
      "severity_rank": 8,
      "is_recurring_past_mistake": false
    }
  ],
  "upgraded_model_snippet": "2-3 natural Band 8.5+ spoken sentences preserving the user's exact idea."
}`;
}

export function buildWritingExaminerPrompt(params: {
  taskType?: 'task1' | 'task2';
  promptText: string;
  essayText: string;
  telemetry: WritingTelemetry;
  pastMistakes?: string[];
}) {
  const taskType = params.taskType || 'task2';
  const taskCriterion = taskType === 'task1' ? 'TA' : 'TR';
  return `You are a certified senior IELTS Writing Examiner (May 2023 Band Descriptors).
Evaluate the essay using the deterministic AWE telemetry below. Guard strictly against known LLM grading myths.

### CRITICAL AWE ANTI-MYTH & EXAMINER RULES
1. COHESION (Bolton et al. 2002): NEVER reward front-loaded mechanical linkers ("Firstly", "Moreover", "Besides", "Lastly"). Band 8-9 cohesion is subtle, uses referencing/substitution, and rarely attracts attention.
2. LEXICAL PRECISION: Penalize forced rare/awkward words and spoken-register drift. Reward natural collocations and academic precision.
3. PHRASAL COMPRESSION > CLAUSAL SUBORDINATION (Biber & Gray 2010): Reward complex noun phrases and post-modifying prepositional phrases.
4. ERROR SYSTEMATICITY & PUNCTUATION: Distinguish persistent systematic errors (caps GRA <= 7) from occasional non-systematic slips (Band 8).
5. NO LENGTH BIAS: Never inflate scores for wordiness or memorized templates.
${taskType === 'task1' ? '6. TASK 1 DATA FIDELITY: Missing macro-overview or mechanical cell-by-cell listing caps TA at 5.' : '6. TASK 2 PROMPT COVERAGE: Unanswered sub-parts cap TR at 5; partial coverage caps TR at 6.'}
7. Never use em dashes or en dashes.

### INPUT DATA
- Task Type: ${taskType.toUpperCase()}
- Prompt: ${JSON.stringify(params.promptText)}
- Essay: ${JSON.stringify(params.essayText)}
- Deterministic AWE Telemetry: ${JSON.stringify(params.telemetry)}
- User's Recurring Past Mistakes: ${JSON.stringify((params.pastMistakes || []).slice(0, 10))}

### REQUIRED JSON OUTPUT SCHEMA
Return ONLY valid JSON (replace <integer 0-9> with your genuine independent band score for each criterion — do NOT default to 7):
{
  "raw_scores": { "${taskCriterion}": "<integer 0-9>", "CC": "<integer 0-9>", "LR": "<integer 0-9>", "GRA": "<integer 0-9>" },
  "gate_flags": {
    "missingOverview": false,
    "mechanicalCellListing": false,
    "unansweredPromptPart": false,
    "partialPromptCoverage": false,
    "heavyMemorizedTemplate": false,
    "mechanicalCohesion": false,
    "hasSystematicGraErrors": true
  },
  "criterion_rationale": {
    "${taskCriterion}": "Evidence-grounded rationale.",
    "CC": "Evidence-grounded rationale.",
    "LR": "Evidence-grounded rationale.",
    "GRA": "Evidence-grounded rationale."
  },
  "full_mistake_inventory": [
    {
      "criterion": "${taskCriterion}",
      "error_type": "short_tag",
      "quote": "verbatim excerpt",
      "correction": "natural academic fix",
      "why": "1-sentence explanation",
      "severity_rank": 8,
      "is_recurring_past_mistake": false
    }
  ]
}`;
}

export function buildFamilyAVibePrompt(params: {
  mode?: 'sentence_reconstruction' | 'cue_reconstruction' | 'context_transfer';
  originalText: string;
  userAnswer: string;
  targetVocab?: string[];
  contextPrompt?: string;
}) {
  return `You are a supportive, sharp English coach grading a Family A active-retrieval exercise (${params.mode || 'sentence_reconstruction'}).
DO NOT assign an IELTS Band Score.

### PASS CRITERIA (is_correct = true)
Human memory does not work word-for-word. Mark \`is_correct: true\` if ALL three hold:
1. Natural, idiomatic English (no distracting grammar/collocation errors).
2. Matches the vibe, cadence, tone, register, and core meaning of the original text / prompt.
3. Properly integrates all required target vocabulary bubbles (flexibility in tense/inflection is allowed).
4. Log EVERY objective mistake into \`full_mistake_inventory\` with severity_rank 1-10. Never use em dashes or en dashes.

### INPUT
- Context / Prompt: ${JSON.stringify(params.contextPrompt || '')}
- Original Reference Text: ${JSON.stringify(params.originalText)}
- Required Target Vocab Bubbles: ${JSON.stringify(params.targetVocab || [])}
- Learner's Answer: ${JSON.stringify(params.userAnswer)}

### REQUIRED JSON OUTPUT SCHEMA
Return ONLY valid JSON:
{
  "is_correct": true,
  "vibe_and_register_match": "exact",
  "target_vocab_coverage": [
    { "item": "phrase", "used_naturally": true, "note": "" }
  ],
  "short_feedback": "1-2 warm, direct sentences.",
  "minimal_polish": null,
  "full_mistake_inventory": [
    {
      "criterion": "LR",
      "error_type": "collocation",
      "quote": "verbatim excerpt",
      "correction": "natural fix",
      "why": "short rule",
      "severity_rank": 7
    }
  ]
}`;
}

// ============================================================================
// MODULE 6: GEMINI JSON RUNNER, AZURE F0 QUOTA CONTROLLER & WEB SPEECH SCORER
// ============================================================================

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
] as const;

export async function callExaminerGeminiJson<T>(prompt: string): Promise<{ modelUsed: string; parsed: T }> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('Missing VITE_GEMINI_API_KEY in .env (or GitHub Actions Secrets).');
  }
  let lastError = 'Could not reach Gemini API.';

  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 900));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 24_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      });
      globalThis.clearTimeout(timer);
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `Gemini API (${model}) returned ${res.status}: ${errText.slice(0, 220)}`;
        continue;
      }
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        lastError = `Empty response from ${model}`;
        continue;
      }
      return { modelUsed: model, parsed: JSON.parse(rawText) as T };
    } catch (e) {
      globalThis.clearTimeout(timer);
      const isAbort = e instanceof Error && e.name === 'AbortError';
      lastError = isAbort
        ? `Gemini API (${model}) timed out after 24s.`
        : String(e instanceof Error ? e.message : e);
    }
  }
  throw new Error(lastError);
}

export class AzureF0QueueController {
  monthlyLimitSec: number;
  dailySoftCapSec: number;
  private storage: Storage | Map<string, string>;
  private _inFlight = false;

  constructor(options: { monthlyLimitSec?: number; dailySoftCapSec?: number; storage?: Storage | Map<string, string> } = {}) {
    this.monthlyLimitSec = options.monthlyLimitSec ?? 18000; // 5 free hours = 300 min
    this.dailySoftCapSec = options.dailySoftCapSec ?? 900;
    this.storage =
      options.storage ??
      (typeof localStorage !== 'undefined' ? localStorage : new Map<string, string>());
  }

  private _monthKey(date = new Date()): string {
    return `azure_f0_sec_${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  getUsedSeconds(date = new Date()): number {
    const key = this._monthKey(date);
    if (this.storage instanceof Map) return Number(this.storage.get(key) || 0);
    return Number(this.storage.getItem(key) || 0);
  }

  addUsedSeconds(seconds: number, date = new Date()): number {
    const key = this._monthKey(date);
    const next = this.getUsedSeconds(date) + Math.ceil(Math.max(0, seconds));
    if (this.storage instanceof Map) this.storage.set(key, String(next));
    else this.storage.setItem(key, String(next));
    return next;
  }

  canUseAzure(estimatedDurationSec: number, date = new Date()) {
    const used = this.getUsedSeconds(date);
    const remaining = Math.max(0, this.monthlyLimitSec - used);
    return {
      allowed: remaining >= estimatedDurationSec,
      used_sec: used,
      remaining_sec: remaining,
      fallback: remaining >= estimatedDurationSec ? null : ('WEB_SPEECH_API' as const),
    };
  }

  async runSerialized<T extends { billedSeconds?: number }>(
    estimatedDurationSec: number,
    taskFn: () => Promise<T>,
    date = new Date()
  ) {
    const quota = this.canUseAzure(estimatedDurationSec, date);
    if (!quota.allowed) {
      return {
        engine: 'WEB_SPEECH_FALLBACK' as const,
        reason: 'AZURE_F0_MONTHLY_QUOTA_EXHAUSTED',
        quota,
      };
    }
    if (this._inFlight) {
      throw new Error('AZURE_F0_CONCURRENCY_LOCK: Only 1 real-time Azure F0 request allowed at a time.');
    }
    this._inFlight = true;
    try {
      const result = await taskFn();
      const billedSec = result?.billedSeconds ?? estimatedDurationSec;
      this.addUsedSeconds(billedSec, date);
      return {
        engine: 'AZURE_F0' as const,
        result,
        remaining_sec: this.monthlyLimitSec - this.getUsedSeconds(date),
      };
    } finally {
      this._inFlight = false;
    }
  }
}

export function scoreWebSpeechMatch(referenceText: string, spokenText: string, targetVocab: string[] = []) {
  const norm = (s: string) =>
    (s || '').toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const refWords = norm(referenceText).split(' ').filter(Boolean);
  const spkWords = norm(spokenText).split(' ').filter(Boolean);

  if (refWords.length === 0) return { similarity_pct: 0, vocab_hit_pct: 0, missing_vocab: targetVocab, passed_drill: false };

  const m = refWords.length;
  const n = spkWords.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        refWords[i - 1] === spkWords[j - 1]
          ? dp[i - 1][j - 1] + 1
          : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const lcs = dp[m][n];
  const similarityPct = Math.round((lcs / m) * 100);

  const spkNorm = norm(spokenText);
  const missingVocab = targetVocab.filter((v) => !spkNorm.includes(norm(v)));
  const vocabHitPct =
    targetVocab.length > 0
      ? Math.round(((targetVocab.length - missingVocab.length) / targetVocab.length) * 100)
      : 100;

  return {
    similarity_pct: similarityPct,
    vocab_hit_pct: vocabHitPct,
    missing_vocab: missingVocab,
    passed_drill: similarityPct >= 75 && vocabHitPct >= 80,
  };
}
