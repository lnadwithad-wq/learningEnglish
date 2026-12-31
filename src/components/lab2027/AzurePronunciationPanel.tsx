/**
 * AzurePronunciationPanel.tsx
 *
 * Complete Azure Speech Pronunciation Assessment + Pure-JS YIN Pitch Breakdown Panel:
 *  - Unambiguous Proof Banner (shows clearly whether Azure Speech F0 actually ran, region & duration,
 *    or the exact reason it fell back to Web Speech / text-only)
 *  - 4 Azure Score Gauges (Accuracy, Fluency, Completeness, Prosody) + IELTS Band equivalent & advice
 *  - Empirical Fluency Sub-Criteria (SR, AR, MLR, PTR, Mid-clause vs End-clause pauses, Prosody Breaks)
 *  - Pure-JS YIN Pitch & Intonation Sub-Criteria (Median F0 Hz, Semitone Span, Monotone Flag, Tone Endings)
 *  - Priority HFL Phoneme Fixes vs. LFL Accent-Neutral Features
 *  - Interactive Word-by-Word Pronunciation Heatmap (click any word to inspect every phoneme's IPA & score!)
 */
import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Volume2,
} from 'lucide-react';
import type { AudioAnalysisResult } from '../../utils/azureSpeechAdapter';
import type { WordHeatmapItem } from '../../utils/ieltsMvpEngine';
import { SpeakButton } from '../SpeakButton';

function mapGopMarginToPhonemeClarity(margin: number): {
  label: string;
  band: string;
  advice: string;
  tone: 'green' | 'gold' | 'rose';
} {
  if (margin >= 0.70) {
    return {
      label: 'Phoneme Clarity',
      band: 'Clear',
      advice: 'Clear individual phonemes (see Examiner Pronunciation Band for rhythm, stress & connected speech).',
      tone: 'green',
    };
  }
  if (margin >= 0.10) {
    return {
      label: 'Phoneme Clarity',
      band: 'Moderate',
      advice: 'Generally clear segments with some vowel/consonant slips to polish below.',
      tone: 'gold',
    };
  }
  return {
    label: 'Phoneme Clarity',
    band: 'Needs Focus',
    advice: 'Priority High Functional Load phoneme distortions detected — target the highlighted sounds below.',
    tone: 'rose',
  };
}

function mapAzureToIeltsBand(score: number): {
  label: string;
  band: string;
  advice: string;
  tone: 'green' | 'gold' | 'rose';
} {
  if (score >= 90) {
    return {
      label: 'Pronunciation Est',
      band: 'Band 8.5–9.0',
      advice: 'Crisp phonemes, natural rhythm and effortless intelligibility.',
      tone: 'green',
    };
  }
  if (score >= 80) {
    return {
      label: 'Pronunciation Est',
      band: 'Band 7.5–8.0',
      advice: 'Very clear delivery; polish only the top 1–2 flagged words below.',
      tone: 'green',
    };
  }
  if (score >= 70) {
    return {
      label: 'Pronunciation Est',
      band: 'Band 6.5–7.0',
      advice: 'Intelligible, with noticeable phoneme slips or choppy pacing to target.',
      tone: 'gold',
    };
  }
  return {
    label: 'Pronunciation Est',
    band: 'Band ≤ 6.0',
    advice: 'Priority pronunciation fixes detected — focus on High Functional Load phonemes first.',
    tone: 'rose',
  };
}

function ScoreGauge({
  label,
  value,
  fallbackNote,
}: {
  label: string;
  value: number | null | undefined;
  fallbackNote?: string;
}) {
  const hasVal = typeof value === 'number';
  const pct = hasVal ? Math.max(0, Math.min(100, Math.round(value))) : 0;
  const barColor =
    !hasVal
      ? '#D6D0C8'
      : pct >= 85
      ? '#4D8F5A'
      : pct >= 70
      ? '#C88A2E'
      : '#C95B82';

  return (
    <div
      className="lab-dnd-row stack-xs"
      style={{ padding: '11px 14px', lineHeight: 1.35 }}
    >
      <div className="row-between">
        <span className="eyebrow" style={{ fontSize: 10 }}>
          {label}
        </span>
        <strong style={{ fontSize: 18, color: hasVal ? 'var(--espresso)' : 'var(--muted)' }}>
          {hasVal ? `${pct}` : '—'}
          {hasVal && <span style={{ fontSize: 11, opacity: 0.55 }}>/100</span>}
        </strong>
      </div>
      <div
        style={{
          width: '100%',
          height: 6,
          borderRadius: 999,
          background: 'rgba(62,39,35,0.08)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: '100%',
            borderRadius: 999,
            background: barColor,
            transition: 'width 0.35s ease',
          }}
        />
      </div>
      {!hasVal && fallbackNote && (
        <span className="muted" style={{ fontSize: 11 }}>
          {fallbackNote}
        </span>
      )}
    </div>
  );
}

export function AzurePronunciationPanel({
  analysis,
  isSamplePreview = false,
  suppressHflCards = false,
}: {
  analysis: AudioAnalysisResult | null;
  isSamplePreview?: boolean;
  suppressHflCards?: boolean;
}) {
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [selectedWord, setSelectedWord] = useState<WordHeatmapItem | null>(null);

  // Case 1: Text-only submission (no audio recorded at all)
  if (!analysis) {
    return (
      <div
        className="lab-dnd-row row-between"
        style={{
          background: '#FFFBF2',
          borderColor: 'rgba(200, 138, 46, 0.35)',
          gap: 10,
          flexWrap: 'wrap',
          fontSize: 13,
        }}
      >
        <div className="row" style={{ gap: 8 }}>
          <AlertTriangle size={16} style={{ color: '#B07419', flexShrink: 0 }} />
          <div>
            <strong>Not graded by Azure Speech</strong> (text-only submission — no voice audio was recorded).
            <div className="muted" style={{ fontSize: 12 }}>
              Click <strong>Record &amp; transcribe</strong> to capture audio and unlock Azure Pronunciation, Fluency, Prosody, and Word-by-Word IPA scores.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isAzure = analysis.provider === 'azure_speech';
  const isCustomGpu = analysis.provider === 'custom_gpu';
  const hasFullAcoustic = isAzure || isCustomGpu;
  const tel = analysis.speakingTelemetry;
  const az = tel.azure_raw_averages;
  const fl = tel.fluency_metrics;
  const ph = tel.phonetic_load_analysis;
  const pitch = analysis.pitchTelemetry;
  const words = tel.word_heatmap || [];
  const gopMarginMean = (ph as { gop_margin_mean?: number } | undefined)?.gop_margin_mean;
  const accuracyBand =
    analysis.provider === 'custom_gpu' && typeof gopMarginMean === 'number'
      ? mapGopMarginToPhonemeClarity(gopMarginMean)
      : typeof az?.accuracy === 'number'
        ? mapAzureToIeltsBand(az.accuracy)
        : null;

  return (
    <div className="stack-md" style={{ borderTop: '1px solid var(--divider)', paddingTop: 14 }}>
      {/* 1. UNAMBIGUOUS ENGINE PROOF BANNER */}
      <div
        className="lab-dnd-row row-between"
        style={{
          background: hasFullAcoustic ? '#F2FBF4' : '#FFFBF2',
          borderColor: hasFullAcoustic ? 'rgba(77, 143, 90, 0.38)' : 'rgba(200, 138, 46, 0.38)',
          gap: 10,
          flexWrap: 'wrap',
          padding: '11px 15px',
          lineHeight: 1.45,
        }}
      >
        <div className="row" style={{ gap: 9 }}>
          {hasFullAcoustic ? (
            <CheckCircle2 size={17} style={{ color: '#2F7A42', flexShrink: 0 }} />
          ) : (
            <AlertTriangle size={17} style={{ color: '#B07419', flexShrink: 0 }} />
          )}
          <div style={{ fontSize: 13 }}>
            {isCustomGpu ? (
              <>
                <strong style={{ color: '#245B30' }}>
                  Graded by Custom GPU (Faster-Whisper + Praat + Dual US/UK GOP)
                </strong>
                <span className="muted" style={{ marginLeft: 8 }}>
                  {analysis.regionUsed} · {analysis.durationSec}s audio analyzed
                </span>
              </>
            ) : isAzure ? (
              <>
                <strong style={{ color: '#245B30' }}>
                  {isSamplePreview
                    ? 'Sample Preview — Azure Speech F0 Pronunciation Report'
                    : 'Graded by Azure Speech F0'}
                </strong>
                <span className="muted" style={{ marginLeft: 8 }}>
                  Region: {analysis.regionUsed || 'southeastasia'} · {analysis.durationSec}s audio analyzed
                </span>
              </>
            ) : (
              <>
                <strong style={{ color: '#8A560F' }}>
                  Not graded by Azure or Custom GPU (Web Speech + Pure-JS YIN Pitch used)
                </strong>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {analysis.notice || 'VITE_AZURE_API_KEY was not detected in this environment.'}
                </div>
              </>
            )}
          </div>
        </div>
        {accuracyBand && (
          <span
            className={`pill ${
              accuracyBand.tone === 'green'
                ? 'pill-green'
                : accuracyBand.tone === 'gold'
                ? 'pill-gold'
                : 'pill-rose'
            }`}
            style={{ fontWeight: 700, fontSize: 12 }}
          >
            {accuracyBand.label}: {accuracyBand.band}
          </span>
        )}
      </div>

      {/* 2. 4 PRONUNCIATION & PROSODY SCORE GAUGES (0-100) */}
      {hasFullAcoustic && az && (
        <div className="stack-xs">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
              {isCustomGpu
                ? 'Custom GPU (Praat + Dual US/UK GOP) Sub-Scores'
                : 'Azure Pronunciation Assessment Sub-Scores'}
            </span>
            {accuracyBand && (
              <span className="muted" style={{ fontSize: 12 }}>
                {accuracyBand.advice}
              </span>
            )}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 10,
            }}
          >
            <ScoreGauge label="Accuracy" value={az.accuracy} />
            <ScoreGauge label="Fluency" value={az.fluency} />
            <ScoreGauge label="Completeness" value={az.completeness} />
            <ScoreGauge
              label="Prosody"
              value={az.prosody}
              fallbackNote="Unavailable on F0 in this region (using Fluency + YIN Pitch)"
            />
          </div>
        </div>
      )}

      {/* 3. EMPIRICAL FLUENCY & PURE-JS YIN PITCH SUB-CRITERIA */}
      <div className="grid-2" style={{ gap: 10 }}>
        {fl && (
          <div className="lab-dnd-row stack-xs" style={{ lineHeight: 1.5 }}>
            <div className="row" style={{ gap: 6 }}>
              <Activity size={14} style={{ color: 'var(--lab-accent)' }} />
              <strong style={{ fontSize: 13.5 }}>Fluency &amp; Pacing Sub-Criteria</strong>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="pill">Speech Rate: {fl.SR_syll_per_min} syll/min</span>
              <span className="pill">Articulation: {fl.AR_syll_per_min} syll/min</span>
              <span className="pill">Mean Length of Run: {fl.MLR_syll_per_run} syll</span>
              <span className="pill">Phonation Ratio: {fl.PTR_pct}%</span>
              <span className="pill">
                Pauses: {fl.silent_pauses} ({fl.mid_clause_pauses} mid-clause / {fl.end_clause_pauses} end-clause)
              </span>
              {az && (
                <>
                  <span className={`pill ${az.unexpected_breaks_gt_075 > 0 ? 'pill-gold' : ''}`}>
                    Unexpected Breaks: {az.unexpected_breaks_gt_075}
                  </span>
                  <span className={`pill ${az.missing_breaks_gt_075 > 0 ? 'pill-gold' : ''}`}>
                    Missing Breaks: {az.missing_breaks_gt_075}
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {pitch && (
          <div className="lab-dnd-row stack-xs" style={{ lineHeight: 1.5 }}>
            <div className="row" style={{ gap: 6 }}>
              <Volume2 size={14} style={{ color: 'var(--lab-accent)' }} />
              <strong style={{ fontSize: 13.5 }}>Intonation &amp; Pitch (Pure-JS YIN)</strong>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="pill">
                Median Pitch: {pitch.median_f0_hz ? `${pitch.median_f0_hz} Hz` : '—'}
              </span>
              <span className="pill">
                Pitch Span: {pitch.semitone_span_p05_p95} semitones
              </span>
              <span className={`pill ${pitch.monotone_flag ? 'pill-rose' : 'pill-green'}`}>
                {pitch.monotone_flag ? 'Monotone Risk (< 4 st)' : 'Expressive Intonation'}
              </span>
              <span className="pill">
                Endings: {pitch.tone_unit_endings.falling} falling · {pitch.tone_unit_endings.rising} rising · {pitch.tone_unit_endings.level} level ({pitch.tone_unit_endings.level_share_pct}%)
              </span>
              {typeof analysis.stressTimingRatio === 'number' && (
                <span className="pill pill-green">
                  Praat Stress-Timing Ratio: {analysis.stressTimingRatio}x
                </span>
              )}
              {typeof analysis.snrDb === 'number' && (
                <span className={`pill ${analysis.snrDb < 10 ? 'pill-gold' : ''}`}>
                  Audio SNR: {analysis.snrDb} dB
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 4. PRIORITY PHONEME FIXES (HFL vs. LFL ACCENT NEUTRALITY) */}
      {hasFullAcoustic && ph && (
        <div className="stack-xs">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
              Phoneme Diagnostic (High Functional Load vs. Accent-Neutral)
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {ph.total_phonemes} phonemes checked · {ph.hfl_error_count} HFL fixes · {ph.lfl_accent_only_count} LFL accent-only
            </span>
          </div>

          {suppressHflCards ? (
            <div className="pill pill-green" style={{ width: 'fit-content', fontSize: 12.5 }}>
              <CheckCircle2 size={13} />
              High intelligibility confirmed by Examiner (Band 7+): accent-sensitive phoneme alerts suppressed.
            </div>
          ) : ph.top_hfl_errors.length > 0 ? (
            <div className="stack-xs">
              {ph.top_hfl_errors.slice(0, 5).map((err, i) => (
                <div
                  key={`${err.word}-${err.target}-${i}`}
                  className="lab-dnd-row row-between"
                  style={{ gap: 8, flexWrap: 'wrap', padding: '9px 13px', fontSize: 13.5 }}
                >
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span className="pill pill-rose" style={{ fontWeight: 700, fontSize: 11.5 }}>
                      {err.score}%
                    </span>
                    <strong>{err.word}</strong>
                    <span className="muted">
                      Expected <strong>/{err.target}/</strong>
                      {err.realized ? (
                        <>
                          {' '}→ heard <strong>/{err.realized}/</strong>
                        </>
                      ) : null}
                    </span>
                    <span className="lab-tag-pill">{err.load.replace('_', ' ')}</span>
                  </div>
                  <SpeakButton text={err.word} label="Hear model" title={`Hear ${err.word}`} />
                </div>
              ))}
            </div>
          ) : (
            <div className="pill pill-green" style={{ width: 'fit-content', fontSize: 12.5 }}>
              <CheckCircle2 size={13} />
              Zero High Functional Load phoneme errors detected!
            </div>
          )}

          {ph.lfl_accent_examples.length > 0 && (
            <div className="muted" style={{ fontSize: 12 }}>
              Accent-neutral LFL notes (do NOT cap IELTS Band 7–8):{' '}
              {ph.lfl_accent_examples
                .map((x) => `${x.word} (/${x.target}/${x.realized ? `→/${x.realized}/` : ''})`)
                .join(', ')}
            </div>
          )}
        </div>
      )}

      {/* 5. INTERACTIVE WORD-BY-WORD HEATMAP & PHONEME IPA INSPECTOR */}
      {hasFullAcoustic && words.length > 0 && (
        <div className="stack-xs">
          <button
            type="button"
            className="ghost"
            style={{ width: 'fit-content', padding: '4px 10px', fontSize: 12.5, fontWeight: 600 }}
            onClick={() => setShowHeatmap((v) => !v)}
          >
            {showHeatmap ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showHeatmap ? 'Hide' : 'Show'} Word-by-Word Pronunciation Heatmap ({words.length} words)
          </button>

          {showHeatmap && (
            <div className="lab-dnd-bank" style={{ gap: 6 }}>
              {words.map((w, i) => {
                const sc = w.accuracy_score ?? 100;
                const isSelected = selectedWord === w;
                const bg =
                  w.error_type === 'Mispronunciation' || sc < 70
                    ? '#FCE6EC'
                    : sc < 85
                    ? '#FDF3DC'
                    : '#E6F5E9';
                const fg =
                  w.error_type === 'Mispronunciation' || sc < 70
                    ? '#8A2243'
                    : sc < 85
                    ? '#85580F'
                    : '#245B30';
                return (
                  <button
                    key={`${w.word}-${i}`}
                    type="button"
                    onClick={() => setSelectedWord(isSelected ? null : w)}
                    style={{
                      padding: '4px 9px',
                      borderRadius: 10,
                      background: bg,
                      color: fg,
                      border: isSelected
                        ? '1.5px solid var(--espresso)'
                        : '1px solid rgba(62,39,35,0.08)',
                      font: '600 13px var(--ui)',
                      cursor: 'pointer',
                    }}
                    title={`Click to inspect phonemes (${sc}%)`}
                  >
                    {w.word} <span style={{ opacity: 0.72, fontSize: 11 }}>{sc}</span>
                    {w.unexpected_break && <span title="Unexpected hesitation break"> ⏸</span>}
                    {w.missing_break && <span title="Missing natural pause"> ⚡</span>}
                  </button>
                );
              })}
            </div>
          )}

          {selectedWord && (
            <div
              className="lab-dnd-row stack-xs"
              style={{ borderColor: 'var(--lab-accent-border)', padding: '12px 15px' }}
            >
              <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: 8 }}>
                  <strong style={{ fontSize: 16 }}>{selectedWord.word}</strong>
                  <span className="pill" style={{ fontWeight: 700 }}>
                    {selectedWord.accuracy_score ?? '—'}/100
                  </span>
                  {selectedWord.error_type !== 'None' && (
                    <span className="pill pill-rose">{selectedWord.error_type}</span>
                  )}
                </div>
                <SpeakButton text={selectedWord.word} label="Listen" title="Hear pronunciation" />
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {selectedWord.phonemes.map((p, pi) => (
                  <span
                    key={pi}
                    className={`pill ${
                      p.accuracy_score < 65
                        ? 'pill-rose'
                        : p.accuracy_score < 80
                        ? 'pill-gold'
                        : 'pill-green'
                    }`}
                    style={{ fontSize: 12 }}
                  >
                    /{p.phoneme}/ {p.accuracy_score}%
                    {p.heard ? ` (heard /${p.heard}/)` : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
