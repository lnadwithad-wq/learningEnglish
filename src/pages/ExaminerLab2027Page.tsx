/**
 * ExaminerLab2027Page.tsx
 *
 * Phases 3 & 4 of 2027 Lab:
 *  - Azure Speech F0 Quota Meter (5 free hours = 300 min/month) + Region selector + Graceful Fallback
 *  - Feedback Display Mode Toggle (`Top 3 Priorities Only` vs `All + Top 3 Pinned`, 100% saved to DB)
 *  - Tab 1: Family A ("Correctness & Vibe" — No IELTS Band Score)
 *  - Tab 2: Family B Speaking Examiner + Strict SP2 Exam-Mode Timer (5s -> 1:00 lock -> 5s -> 2:00)
 *           + 16 kHz WAV + Pure-JS YIN Pitch + Azure F0 PA + HFL/LFL Accent Neutrality + May 2023 Band Gates
 *  - Tab 3: Family B Writing Examiner + Live Deterministic AWE Telemetry (Bolton, MTLD, Biber & Gray)
 *           + May 2023 Band Gates
 *  - Tab 4: Permanent Performance Bank + 100% Past-Mistake Inventory + Longitudinal Gemini Diagnostic
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  Mic,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  applySpeakingBandGates,
  applyWritingBandGates,
  computeComplexityDisfluencyDelta,
  computeMTLD,
  extractSpeakingTextTelemetry,
  extractWritingTelemetry,
  formatMistakeDisplay,
  type MistakeItem2027,
  type SpeakingTelemetry,
  type TeacherReviewFlag2027,
} from '../utils/ieltsMvpEngine';
import {
  BATCH_FLEX_EXAMINER_MODEL,
  EXAMINER_LLM_MODELS,
  getPreferredExaminerModel,
  gradeFamilyAViaBackend,
  gradeSpeakingViaBackend,
  gradeWritingViaBackend,
  setPreferredExaminerModel,
  type QualityGateResult2027,
} from '../utils/examinerBackendClient';
import {
  analyzeRecordedAudio,
  AZURE_REGIONS,
  azureQuotaController,
  getAzureApiKey,
  getAzureSpeechRegion,
  setAzureSpeechRegion,
  type AudioAnalysisResult,
} from '../utils/azureSpeechAdapter';
import {
  analyzeWithCustomGpu,
  getAccentTarget,
  getCustomGpuUrl,
  getPreferredSpeechEngine,
  pingCustomGpuEndpoint,
  setAccentTarget,
  setCustomGpuUrl,
  setPreferredSpeechEngine,
  type AccentTargetMode,
  type SpeechEngineProvider,
} from '../utils/customGpuSpeechAdapter';
import {
  appendPastMistakes,
  appendPerformanceSession,
  loadFeedbackPreferences,
  loadPastMistakes,
  loadPerformanceBank,
  loadSessionAudioBlob,
  resolveSessionQualityGate,
  runLongitudinalDiagnostic,
  saveFeedbackPreferences,
  saveSessionAudioBlob,
  triggerBlobDownload,
  triggerJsonDownload,
  updateSessionOfficialLabel,
  type FeedbackPreferences2027,
  type LongitudinalDiagnosticReport,
  type PerformanceSession2027,
  type StoredPastMistake2027,
} from '../data/performanceBank2027';
import { BearProgressBar } from '../components/BearProgressBar';
import { AzurePronunciationPanel } from '../components/lab2027/AzurePronunciationPanel';
import { MicRoomPreCheck } from '../components/lab2027/MicRoomPreCheck';
import {
  VoiceRecordTranscribeButton,
  stopAllVoiceRecorders,
} from '../components/VoiceRecordTranscribeButton';
import { DictateButton } from '../components/DictateButton';
import { playCorrect, playPop } from '../utils/soundEngine';

/* =========================================================
   REUSABLE DUAL-LAYER MISTAKE LIST RENDERER
   ========================================================= */
function DualLayerMistakePanel({
  mistakes,
  prefs,
}: {
  mistakes: MistakeItem2027[];
  prefs: FeedbackPreferences2027;
}) {
  if (!mistakes || mistakes.length === 0) {
    return (
      <div className="pill pill-green" style={{ fontSize: 12.5 }}>
        <Check size={13} />
        Zero critical mistakes logged
      </div>
    );
  }

  const formatted = formatMistakeDisplay(mistakes, {
    mode: prefs.displayMode,
    topN: prefs.topN,
  });

  const renderRow = (m: MistakeItem2027, idx: number, pinned?: boolean) => (
    <div
      key={`${m.quote}-${idx}`}
      className="lab-dnd-row stack-xs"
      style={{
        fontSize: 13.5,
        borderColor: pinned ? 'var(--lab-accent-border)' : 'rgba(62,39,35,0.08)',
      }}
    >
      <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {pinned && <span className="lab-tag-pill">Priority #{idx + 1}</span>}
          {m.criterion && <span className="pill" style={{ fontSize: 11 }}>{m.criterion}</span>}
          <span className="pill" style={{ fontSize: 11 }}>{m.error_type}</span>
          {m.is_recurring_past_mistake && (
            <span className="pill pill-rose" style={{ fontSize: 11 }}>
              Recurring
            </span>
          )}
        </div>
        <span className="muted" style={{ fontSize: 11 }}>
          Severity {m.severity_rank}/10
        </span>
      </div>
      <div>
        <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>{m.quote}</span>
        <span style={{ margin: '0 6px' }}>→</span>
        <strong style={{ color: 'var(--lab-accent-ink)' }}>{m.correction}</strong>
      </div>
      <div className="muted" style={{ fontSize: 12.5 }}>{m.why}</div>
    </div>
  );

  if (formatted.display_mode === 'top_priorities_only') {
    return (
      <div className="stack-xs">
        <div className="row-between">
          <span className="eyebrow" style={{ fontSize: 10 }}>
            Top {prefs.topN} Priorities (Display Cap Active)
          </span>
          <span className="muted" style={{ fontSize: 11.5 }}>
            {formatted.hidden_count_saved_to_db > 0
              ? `+${formatted.hidden_count_saved_to_db} more saved to Past-Mistake Inventory`
              : `${formatted.total_logged_to_db} total logged`}
          </span>
        </div>
        {formatted.visible_mistakes.map((m, i) => renderRow(m, i, true))}
      </div>
    );
  }

  return (
    <div className="stack-sm">
      <div className="stack-xs">
        <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
          Pinned Top {prefs.topN} Priorities to Fix First
        </span>
        {formatted.pinned_top_priorities.map((m, i) => renderRow(m, i, true))}
      </div>
      {formatted.other_mistakes.length > 0 && (
        <div className="stack-xs">
          <span className="eyebrow" style={{ fontSize: 10 }}>
            All Remaining Logged Mistakes ({formatted.other_mistakes.length})
          </span>
          {formatted.other_mistakes.map((m, i) => renderRow(m, i, false))}
        </div>
      )}
    </div>
  );
}

/* =========================================================
   EXPANDABLE PERFORMANCE BANK SESSION ARCHIVE CARD
   (Replays & downloads saved audio + inspects full thinking trace + Official Band label)
   ========================================================= */
function SessionArchiveCard({
  session,
  onOfficialBandChange,
}: {
  session: PerformanceSession2027;
  onOfficialBandChange: (sessionId: string, label: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [labelDraft, setLabelDraft] = useState(session.official_band_label || '');

  useEffect(() => {
    setLabelDraft(session.official_band_label || '');
  }, [session.official_band_label]);

  useEffect(() => {
    if (!expanded || !session.has_audio || audioBlob) return;
    let active = true;
    setAudioLoading(true);
    loadSessionAudioBlob(session.session_id).then((blob) => {
      if (!active) return;
      setAudioBlob(blob);
      setAudioLoading(false);
    });
    return () => {
      active = false;
    };
  }, [expanded, session.has_audio, session.session_id, audioBlob]);

  useEffect(() => {
    if (!audioBlob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioBlob]);

  const numericOfficial = Number.parseFloat(labelDraft);
  const bandDelta =
    Number.isFinite(numericOfficial) && session.overall_band !== undefined
      ? Number((session.overall_band - numericOfficial).toFixed(1))
      : null;

  const audioExt = (session.audio_mime || audioBlob?.type || '').includes('wav')
    ? 'wav'
    : (session.audio_mime || audioBlob?.type || '').includes('mp3') ||
        (session.audio_mime || audioBlob?.type || '').includes('mpeg')
      ? 'mp3'
      : (session.audio_mime || audioBlob?.type || '').includes('mp4') ||
          (session.audio_mime || audioBlob?.type || '').includes('m4a')
        ? 'm4a'
        : 'webm';

  const providerLabel =
    session.provider === 'custom_gpu'
      ? 'Custom GPU'
      : session.provider === 'azure_speech'
        ? 'Azure F0'
        : session.provider === 'writing'
          ? 'Writing AWE'
          : 'Local';

  return (
    <div
      className="lab-dnd-row stack-sm"
      style={{
        borderColor: expanded ? 'var(--lab-accent-border)' : 'rgba(62,39,35,0.09)',
      }}
    >
      <div
        className="row-between"
        style={{ gap: 10, flexWrap: 'wrap', cursor: 'pointer' }}
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="stack-xs" style={{ flex: 1, minWidth: 220 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="lab-tag-pill">{session.module}</span>
            {session.overall_band !== undefined && (
              <span className="pill pill-green" style={{ fontWeight: 700 }}>
                AI Band {session.overall_band.toFixed(1)}
              </span>
            )}
            {session.official_band_label && (
              <span className="pill pill-gold" style={{ fontWeight: 600 }}>
                Official: {session.official_band_label}
                {bandDelta !== null
                  ? ` (${bandDelta === 0 ? 'Exact' : bandDelta > 0 ? `+${bandDelta}` : bandDelta})`
                  : ''}
              </span>
            )}
            <span className="pill" style={{ fontSize: 11 }}>
              {providerLabel}
            </span>
            {session.has_audio && (
              <span className="pill" style={{ fontSize: 11 }}>
                Audio Saved
              </span>
            )}
            <span className="muted" style={{ fontSize: 11.5 }}>
              {new Date(session.recorded_at).toLocaleString()}
            </span>
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 500 }}>
            {session.question.slice(0, 125)}
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            {session.mistake_count} mistakes
          </span>
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {expanded && (
        <div
          className="stack-md"
          style={{ borderTop: '1px solid var(--divider)', paddingTop: 12 }}
        >
          {/* Audio Player + Downloads + Official Ground-Truth Band Tag */}
          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {session.has_audio && (
                <>
                  {audioLoading && (
                    <span className="muted" style={{ fontSize: 12 }}>
                      Loading audio...
                    </span>
                  )}
                  {audioUrl && (
                    <audio controls src={audioUrl} style={{ height: 34, maxWidth: 260 }} />
                  )}
                  {audioBlob && (
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 12, padding: '5px 10px' }}
                      onClick={() =>
                        triggerBlobDownload(audioBlob, `${session.session_id}.${audioExt}`)
                      }
                    >
                      <Download size={13} />
                      Download Audio
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 12, padding: '5px 10px' }}
                onClick={() => triggerJsonDownload(session, `${session.session_id}.json`)}
              >
                <Download size={13} />
                Download Full JSON
              </button>
            </div>

            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Official Band:
              </span>
              <input
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={() => onOfficialBandChange(session.session_id, labelDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onOfficialBandChange(session.session_id, labelDraft);
                  }
                }}
                placeholder="e.g. 7.5"
                style={{ width: 96, padding: '4px 8px', fontSize: 12.5 }}
              />
            </div>
          </div>

          {/* Saved Transcript / Essay */}
          <div
            style={{
              background: '#FAF8F5',
              padding: '10px 12px',
              borderRadius: 10,
              fontSize: 13,
              lineHeight: 1.55,
            }}
          >
            <div className="eyebrow" style={{ fontSize: 10, marginBottom: 4 }}>
              {session.module.startsWith('WT') ? 'Essay Submitted' : 'Transcript Graded'}
              {session.transcript_source ? ` (${session.transcript_source})` : ''}
              {session.model_used ? ` — ${session.model_used}` : ''}
            </div>
            {session.transcript_or_essay}
          </div>

          {/* Component Scores & Full Criterion Rationales */}
          {session.criteria && (
            <div className="grid-2" style={{ gap: 8 }}>
              {Object.entries(session.criteria).map(([k, val]) => {
                const rawVal = session.raw_scores_before_gates?.[k];
                return (
                  <div
                    key={k}
                    style={{
                      background: '#FFFFFF',
                      border: '1px solid rgba(62,39,35,0.08)',
                      borderRadius: 10,
                      padding: '8px 10px',
                      fontSize: 12.5,
                      lineHeight: 1.5,
                    }}
                  >
                    <div className="row-between" style={{ marginBottom: 4 }}>
                      <strong>{k}</strong>
                      <span className="lab-tag-pill" style={{ fontSize: 11.5 }}>
                        Band {val}
                        {rawVal !== undefined && rawVal !== val ? ` (raw ${rawVal})` : ''}
                      </span>
                    </div>
                    {session.criterion_rationale?.[k] && (
                      <div className="muted">{session.criterion_rationale[k]}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Acoustic / Pitch / Writing Telemetry Snapshot */}
          {(session.speaking_telemetry?.fluency_metrics ||
            session.pitch_telemetry ||
            session.writing_telemetry) && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {session.speaking_telemetry?.fluency_metrics && (
                <>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    SR {session.speaking_telemetry.fluency_metrics.SR_syll_per_min} syll/min
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    AR {session.speaking_telemetry.fluency_metrics.AR_syll_per_min} syll/min
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    MLR {session.speaking_telemetry.fluency_metrics.MLR_syll_per_run}
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    PTR {session.speaking_telemetry.fluency_metrics.PTR_pct}%
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    Mid-clause pauses {session.speaking_telemetry.fluency_metrics.mid_clause_pauses}
                  </span>
                </>
              )}
              {session.speaking_telemetry?.phonetic_load_analysis && (
                <span className="pill" style={{ fontSize: 11.5 }}>
                  HFL errors {session.speaking_telemetry.phonetic_load_analysis.hfl_error_count} / LFL{' '}
                  {session.speaking_telemetry.phonetic_load_analysis.lfl_accent_only_count}
                </span>
              )}
              {session.pitch_telemetry && (
                <span className="pill" style={{ fontSize: 11.5 }}>
                  Pitch span {session.pitch_telemetry.semitone_span_p05_p95} ST
                </span>
              )}
              {session.stress_timing_ratio !== undefined && (
                <span className="pill" style={{ fontSize: 11.5 }}>
                  Stress timing {session.stress_timing_ratio}
                </span>
              )}
              {session.snr_db !== undefined && (
                <span className="pill" style={{ fontSize: 11.5 }}>
                  SNR {session.snr_db} dB
                </span>
              )}
              {session.writing_telemetry && (
                <>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    {session.writing_telemetry.word_count} words
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    MTLD {session.writing_telemetry.lexical_audit.mtld_diversity}
                  </span>
                  <span className="pill" style={{ fontSize: 11.5 }}>
                    Bolton linkers {session.writing_telemetry.cohesion_audit.front_loaded_linker_count}
                  </span>
                </>
              )}
            </div>
          )}

          {session.gates_applied && session.gates_applied.length > 0 && (
            <div className="stack-xs">
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Band Gates Applied
              </span>
              {session.gates_applied.map((g, idx) => (
                <div key={idx} className="pill pill-gold" style={{ fontSize: 11.5, width: 'fit-content' }}>
                  {g}
                </div>
              ))}
            </div>
          )}

          {session.teacher_review_flags && session.teacher_review_flags.length > 0 && (
            <div className="stack-xs">
              <span className="eyebrow" style={{ fontSize: 10 }}>
                Teacher Check Recommended ({session.teacher_review_flags.length})
              </span>
              {session.teacher_review_flags.map((f, idx) => (
                <div key={idx} style={{ fontSize: 12.5, background: '#FAF8F5', padding: '6px 10px', borderRadius: 8 }}>
                  <strong>{f.metric_id}</strong>
                  {f.timestamp_hint ? ` (${f.timestamp_hint})` : ''}
                  {f.quote ? ` "${f.quote}"` : ''}: {f.reason}
                </div>
              ))}
            </div>
          )}

          {session.upgraded_model_snippet && (
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>
              <span className="eyebrow" style={{ fontSize: 10, marginRight: 6 }}>
                Model Echo
              </span>
              {session.upgraded_model_snippet}
            </div>
          )}

          {/* Collapsible Raw Thinking Trace & Telemetry JSON */}
          <div className="stack-xs">
            {session.raw_gemini_output !== undefined && (
              <details>
                <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                  Saved Raw Gemini Thinking &amp; Output JSON
                </summary>
                <pre
                  style={{
                    fontSize: 11,
                    overflow: 'auto',
                    maxHeight: 240,
                    background: '#FAF8F5',
                    padding: 10,
                    borderRadius: 10,
                    marginTop: 6,
                  }}
                >
                  {JSON.stringify(session.raw_gemini_output, null, 2)}
                </pre>
              </details>
            )}
            {session.telemetry_sent_to_gemini !== undefined && (
              <details>
                <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
                  Saved Acoustic / AWE Telemetry Sent to Gemini
                </summary>
                <pre
                  style={{
                    fontSize: 11,
                    overflow: 'auto',
                    maxHeight: 240,
                    background: '#FAF8F5',
                    padding: 10,
                    borderRadius: 10,
                    marginTop: 6,
                  }}
                >
                  {JSON.stringify(session.telemetry_sent_to_gemini, null, 2)}
                </pre>
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* =========================================================
   MAIN 2027 EXAMINER & AZURE LAB PAGE
   ========================================================= */
type Sp2Phase = 'idle' | 'prep_countdown' | 'notes_1min' | 'speak_countdown' | 'recording_2min' | 'done';

interface BatchAudioItem {
  id: string;
  file: File;
  part: 'part1' | 'part2' | 'part3' | 'full_test';
  officialBandLabel: string;
  stripExaminer: boolean;
  status: 'pending' | 'running' | 'done' | 'error';
  overallBand?: number;
  criteria?: Record<string, number>;
  error?: string;
  sessionId?: string;
  sessionRecord?: PerformanceSession2027;
}

function parseBatchFilenameMeta(
  filename: string,
  fallbackPart: 'part1' | 'part2' | 'part3' | 'full_test'
): { part: 'part1' | 'part2' | 'part3' | 'full_test'; officialBandLabel: string } {
  const stem = filename.replace(/\.[^/.]+$/, '').trim();
  const lower = stem.toLowerCase();
  let part: 'part1' | 'part2' | 'part3' | 'full_test' = fallbackPart;
  if (/(?:mock|full[\s_\-]?test|all[\s_\-]?parts)/.test(lower)) part = 'full_test';
  else if (/(?:^|[\s_\-.])(?:part[\s_\-]?1|p1|sp1)(?:$|[\s_\-.])/.test(lower)) part = 'part1';
  else if (/(?:^|[\s_\-.])(?:part[\s_\-]?2|p2|sp2)(?:$|[\s_\-.])/.test(lower)) part = 'part2';
  else if (/(?:^|[\s_\-.])(?:part[\s_\-]?3|p3|sp3)(?:$|[\s_\-.])/.test(lower)) part = 'part3';

  return { part, officialBandLabel: stem };
}

function b64Mp3ToBlob(b64?: string): Blob | null {
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'audio/mpeg' });
  } catch {
    return null;
  }
}

export function ExaminerLab2027Page() {
  const { activeGradingJobs, runGradingJob, showToast } = useLearner();

  const [tab, setTab] = useState<'family_a' | 'speaking_b' | 'writing_b' | 'bank'>('speaking_b');
  const [prefs, setPrefs] = useState<FeedbackPreferences2027>(loadFeedbackPreferences);
  const [speechEngine, setSpeechEngineState] = useState<SpeechEngineProvider>(getPreferredSpeechEngine);
  const [accentTarget, setAccentTargetState] = useState<AccentTargetMode>(getAccentTarget);
  const [examinerModel, setExaminerModelState] = useState<string>(getPreferredExaminerModel);
  const [customGpuUrl, setCustomGpuUrlState] = useState<string>(getCustomGpuUrl);
  const [gpuPingStatus, setGpuPingStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [pingingGpu, setPingingGpu] = useState(false);
  const [azureRegion, setAzureRegionState] = useState<string>(getAzureSpeechRegion);
  const [usedAzureSec, setUsedAzureSec] = useState<number>(() => azureQuotaController.getUsedSeconds());
  const azureKeyPresent = Boolean(getAzureApiKey());

  // Persistent Bank & Mistakes
  const [sessions, setSessions] = useState<PerformanceSession2027[]>(loadPerformanceBank);
  const [pastMistakes, setPastMistakes] = useState<StoredPastMistake2027[]>(loadPastMistakes);
  const [mistakeFilter, setMistakeFilter] = useState<'all' | 'speaking' | 'writing'>('all');
  const [longitudinalReport, setLongitudinalReport] = useState<LongitudinalDiagnosticReport | null>(null);

  // ---- TAB 1: FAMILY A (VIBE & RECALL) ----
  const [famAMode, setFamAMode] = useState<'sentence_reconstruction' | 'cue_reconstruction' | 'context_transfer'>('sentence_reconstruction');
  const [famARef, setFamARef] = useState("Good art can be prohibitively expensive, though, so I'd want to settle on an aesthetic first.");
  const [famATargets, setFamATargets] = useState('prohibitively expensive, settle on');
  const [famAAnswer, setFamAAnswer] = useState('');
  const [famAResult, setFamAResult] = useState<{
    is_correct: boolean;
    vibe_and_register_match: string;
    target_vocab_coverage: Array<{ item: string; used_naturally: boolean; note: string }>;
    short_feedback: string;
    minimal_polish: string | null;
    full_mistake_inventory: MistakeItem2027[];
  } | null>(null);

  // ---- TAB 2: SPEAKING EXAMINER (FAMILY B + STRICT SP2 TIMER + FULL 3-PART TEST) ----
  const [spPart, setSpPart] = useState<'part1' | 'part2' | 'part3' | 'full_test'>('part2');
  const [spPrompt, setSpPrompt] = useState(
    'Describe a website you often visit. You should say: what it is, how you found it, what you do on it, and explain why you visit it so often.'
  );
  const [spNotes, setSpNotes] = useState('');
  const [spTranscript, setSpTranscript] = useState('');
  const [spInterim, setSpInterim] = useState('');
  const [spAudioBlob, setSpAudioBlob] = useState<Blob | null>(null);
  const [spAudioName, setSpAudioName] = useState<string | null>(null);
  const [spAudioUrl, setSpAudioUrl] = useState<string | null>(null);
  const [stripExaminerVoice, setStripExaminerVoice] = useState<boolean>(false);
  const [swapSpeakerCluster, setSwapSpeakerCluster] = useState<boolean>(false);
  const audioUploadRef = useRef<HTMLInputElement | null>(null);

  // Bulk Benchmark Queue (upload 20+ audio files at once, grade 1-by-1 on Modal GPU + Flex)
  const batchUploadRef = useRef<HTMLInputElement | null>(null);
  const batchCancelRef = useRef<boolean>(false);
  const [batchQueue, setBatchQueue] = useState<BatchAudioItem[]>([]);
  const [batchRunning, setBatchRunning] = useState<boolean>(false);
  const [batchStatusMsg, setBatchStatusMsg] = useState<string>('');

  // Full 3-Part Test state (unlocks Official Note (ii) full-test averaging + FC.1.3.3 delta)
  const [ftPrompts, setFtPrompts] = useState({
    part1: 'Do you enjoy spending time online? What kind of websites do you usually visit?',
    part2: 'Describe a website you often visit. You should say: what it is, how you found it, what you do on it, and explain why you visit it so often.',
    part3: 'How has the internet changed the way people learn new skills compared to the past?',
  });
  const [ftTranscripts, setFtTranscripts] = useState({ part1: '', part2: '', part3: '' });
  const [ftAudioBlobs, setFtAudioBlobs] = useState<{ part1: Blob | null; part2: Blob | null; part3: Blob | null }>({
    part1: null,
    part2: null,
    part3: null,
  });
  const [ftAudioNames, setFtAudioNames] = useState<{ part1: string | null; part2: string | null; part3: string | null }>({
    part1: null,
    part2: null,
    part3: null,
  });
  const ftUploadRefs = {
    part1: useRef<HTMLInputElement | null>(null),
    part2: useRef<HTMLInputElement | null>(null),
    part3: useRef<HTMLInputElement | null>(null),
  };
  const [spPhase, setSpPhase] = useState<Sp2Phase>('idle');
  const [spTimerSec, setSpTimerSec] = useState<number>(0);
  const [spAudioAnalysis, setSpAudioAnalysis] = useState<AudioAnalysisResult | null>(null);
  const [spAnalyzedAudioKey, setSpAnalyzedAudioKey] = useState<string | null>(null);
  const [showSampleAzurePreview, setShowSampleAzurePreview] = useState(false);
  const [spGradeResult, setSpGradeResult] = useState<{
    sessionId: string;
    modelUsed: string;
    audioAttached: boolean;
    audioAttachNote?: string;
    qualityGate?: QualityGateResult2027;
    suppressHflPhonemeCards?: boolean;
    transcriptUsed: string;
    transcriptSource: 'custom_gpu' | 'azure_stt' | 'web_speech_or_typed';
    rawGeminiOutput: unknown;
    telemetrySentToGemini: unknown;
    textTelemetry: ReturnType<typeof extractSpeakingTextTelemetry>;
    audited: {
      criteria: { FC: number | null; LR: number | null; GRA: number | null; P: number | null };
      raw_average: number | null;
      overall_band: number | null;
      borderline_flag: boolean;
      gates_applied: string[];
    };
    rationale: Record<string, string>;
    teacherReviewFlags: TeacherReviewFlag2027[];
    mistakes: MistakeItem2027[];
    upgraded_model_snippet: string;
  } | null>(null);
  const [showSpInspector, setShowSpInspector] = useState(false);

  // ---- TAB 3: WRITING EXAMINER (FAMILY B + LIVE AWE TELEMETRY) ----
  const [wtType, setWtType] = useState<'task1' | 'task2'>('task2');
  const [wtPrompt, setWtPrompt] = useState(
    'Some people argue that governments should spend public money on space exploration, while others believe funds should focus on urgent problems on Earth. Discuss both views and give your own opinion.'
  );
  const [wtEssay, setWtEssay] = useState('');
  const [wtGradeResult, setWtGradeResult] = useState<{
    sessionId: string;
    modelUsed: string;
    rawGeminiOutput: unknown;
    telemetrySentToGemini: unknown;
    audited: ReturnType<typeof applyWritingBandGates>;
    rationale: Record<string, string>;
    mistakes: MistakeItem2027[];
  } | null>(null);
  const [showWtInspector, setShowWtInspector] = useState(false);

  const [labErr, setLabErr] = useState<string | null>(null);

  const famAJob = activeGradingJobs.find((j) => j.id === 'lab2027:famA');
  const spJob = activeGradingJobs.find((j) => j.id === 'lab2027:spB');
  const wtJob = activeGradingJobs.find((j) => j.id === 'lab2027:wtB');
  const diagJob = activeGradingJobs.find((j) => j.id === 'lab2027:diag');

  // Cleanup audio URL
  useEffect(() => {
    if (!spAudioBlob) {
      setSpAudioUrl(null);
      return;
    }
    const u = URL.createObjectURL(spAudioBlob);
    setSpAudioUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [spAudioBlob]);

  // Strict SP2 Exam-Mode Non-Pausable Sequence: 5s -> 1:00 (lock) -> 5s -> 2:00
  const spPhaseRef = useRef<Sp2Phase>(spPhase);
  spPhaseRef.current = spPhase;

  useEffect(() => {
    if (
      spPhase === 'idle' ||
      spPhase === 'done'
    ) {
      return;
    }
    const id = window.setInterval(() => {
      setSpTimerSec((prev) => {
        if (prev > 1) return prev - 1;
        // Phase transitions
        const cur = spPhaseRef.current;
        if (cur === 'prep_countdown') {
          playPop();
          setSpPhase('notes_1min');
          return 60;
        }
        if (cur === 'notes_1min') {
          playPop();
          setSpPhase('speak_countdown');
          return 5;
        }
        if (cur === 'speak_countdown') {
          playCorrect();
          setSpPhase('recording_2min');
          return 120;
        }
        if (cur === 'recording_2min') {
          stopAllVoiceRecorders();
          playCorrect();
          setSpPhase('done');
          showToast('2:00 Long Turn finished — click Grade with Examiner!');
          return 0;
        }
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [spPhase, showToast]);

  const startStrictSp2Exam = () => {
    stopAllVoiceRecorders();
    setSpNotes('');
    setSpTranscript('');
    setSpAudioBlob(null);
    setSpGradeResult(null);
    setSpAudioAnalysis(null);
    setSpPhase('prep_countdown');
    setSpTimerSec(5);
    playPop();
  };

  const liveWritingTelemetry = useMemo(
    () => extractWritingTelemetry(wtEssay, { taskType: wtType, promptText: wtPrompt }),
    [wtEssay, wtType, wtPrompt]
  );

  const updateDisplayMode = (mode: FeedbackPreferences2027['displayMode']) => {
    const next = { ...prefs, displayMode: mode };
    setPrefs(next);
    saveFeedbackPreferences(next);
  };

  // ---- RUN FAMILY A (VIBE & RECALL) ----
  const handleGradeFamilyA = async () => {
    if (!famAAnswer.trim()) return;
    setLabErr(null);
    const targets = famATargets
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const res = await runGradingJob('lab2027:famA', 'speaking', 'Grading vibe & target recall (private backend)...', async () => {
        const { parsed } = await gradeFamilyAViaBackend<NonNullable<typeof famAResult>>({
          mode: famAMode,
          originalText: famARef,
          userAnswer: famAAnswer,
          targetVocab: targets,
          baseUrl: customGpuUrl.trim() || undefined,
        });
        return parsed;
      });
      setFamAResult(res);
      const sessId = `sess_${Date.now()}_famA`;
      setSessions(
        appendPerformanceSession({
          session_id: sessId,
          recorded_at: new Date().toISOString(),
          module: 'FamilyA',
          question: famARef,
          transcript_or_essay: famAAnswer,
          provider: 'web_speech_local',
          mistakes: res.full_mistake_inventory || [],
          raw_gemini_output: res,
          mistake_count: (res.full_mistake_inventory || []).length,
        })
      );
      if (res.full_mistake_inventory?.length) {
        setPastMistakes(appendPastMistakes(sessId, 'FamilyA', res.full_mistake_inventory));
      }
      if (res.is_correct) playCorrect();
      showToast('Family A feedback ready');
    } catch (e) {
      setLabErr(String(e instanceof Error ? e.message : e));
    }
  };

  // ---- BULK BENCHMARK QUEUE (20+ AUDIO FILES AT ONCE, SEQUENTIAL GPU + OPENROUTER FLEX) ----
  const handleAddBatchFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fallbackPart: 'part1' | 'part2' | 'part3' | 'full_test' = spPart;
    const newItems: BatchAudioItem[] = Array.from(files).map((file, idx) => {
      const meta = parseBatchFilenameMeta(file.name, fallbackPart);
      return {
        id: `batch_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        part: meta.part,
        officialBandLabel: meta.officialBandLabel,
        stripExaminer: stripExaminerVoice && meta.part !== 'part1' && meta.part !== 'part2',
        status: 'pending',
      };
    });
    setBatchQueue((prev) => [...prev, ...newItems]);
    showToast(`Added ${newItems.length} audio file${newItems.length > 1 ? 's' : ''} to Bulk Queue`);
  };

  const handleRunBatchQueue = async (retryErrored = false) => {
    if (batchRunning) return;
    const targets = batchQueue.filter(
      (item) => item.status === 'pending' || (retryErrored && item.status === 'error')
    );
    if (targets.length === 0) {
      showToast('No pending files in queue');
      return;
    }

    stopAllVoiceRecorders();
    setLabErr(null);
    batchCancelRef.current = false;
    setBatchRunning(true);

    let completedCount = 0;
    let errorCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (batchCancelRef.current) {
          setBatchStatusMsg(`Stopped after ${completedCount}/${targets.length} files (saved to Bank).`);
          break;
        }
        const item = targets[i];
        setBatchStatusMsg(
          `[${i + 1}/${targets.length}] Analyzing ${item.file.name} (${item.part.toUpperCase()})...`
        );
        setBatchQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'running', error: undefined } : q))
        );

        try {
          // 1. Acoustic + Neural STT pass (respects per-item stripExaminer toggle!)
          const azurePart: 'part1' | 'part2' | 'part3' = item.part === 'full_test' ? 'part3' : item.part;
          let analysis: AudioAnalysisResult;
          if (speechEngine === 'custom_gpu') {
            if (!customGpuUrl.trim()) {
              throw new Error('Custom GPU URL is empty.');
            }
            analysis = await analyzeWithCustomGpu({
              audioBlob: item.file,
              part: item.part,
              accent: accentTarget,
              stripExaminer: item.stripExaminer && item.part !== 'part1' && item.part !== 'part2',
              swapSpeaker: swapSpeakerCluster,
              baseUrl: customGpuUrl.trim(),
            });
          } else {
            analysis = await analyzeRecordedAudio({ audioBlob: item.file, part: azurePart });
            setUsedAzureSec(azureQuotaController.getUsedSeconds());
          }

          const effectiveTranscript = analysis.azureTranscript?.trim() || '';
          if (!effectiveTranscript) {
            throw new Error('No speech/transcript detected in audio.');
          }
          const transcriptSource: 'custom_gpu' | 'azure_stt' =
            analysis.provider === 'custom_gpu' ? 'custom_gpu' : 'azure_stt';

          // 2. Wave 1 Pure-JS + spaCy Lexical Telemetry
          const textTelemetry = extractSpeakingTextTelemetry(effectiveTranscript, {
            part: item.part === 'full_test' ? 'part2' : item.part,
            durationSec: analysis.durationSec ?? analysis.speakingTelemetry.duration_sec,
            computeMtldFn: computeMTLD,
            spacyLexical: analysis.speakingTelemetry.spacy_lexical,
          });
          const telemetry: SpeakingTelemetry = {
            ...analysis.speakingTelemetry,
            text_telemetry: textTelemetry,
          };
          const {
            word_heatmap: _omitHeatmap,
            spacy_lexical: _omitSpacy,
            ...compactTelemetry
          } = telemetry;

          setBatchStatusMsg(
            `[${i + 1}/${targets.length}] Grading ${item.file.name} with ${BATCH_FLEX_EXAMINER_MODEL}...`
          );

          // 3. Examiner LLM Grading (Offline batch always uses :flex 50% off + blind prompt!)
          // Pass Candidate-only stripped MP3 whenever Examiner Stripper ran so Gemini hears ONLY the Candidate!
          const candidateOnlyAudio = b64Mp3ToBlob(analysis.candidateAudioMp3B64);
          const effectivePrompt = `Official IELTS ${item.part.toUpperCase()} Speaking Recording`;
          const backendRes = await gradeSpeakingViaBackend({
            part: item.part,
            question: effectivePrompt,
            transcript: effectiveTranscript,
            telemetry: compactTelemetry,
            pastMistakes: [],
            audioBlob: candidateOnlyAudio || item.file,
            llmModel: BATCH_FLEX_EXAMINER_MODEL,
            baseUrl: customGpuUrl.trim() || undefined,
          });

          const {
            modelUsed,
            audioAttached,
            audited,
            rationale,
            teacherReviewFlags,
            mistakes,
            upgraded_model_snippet,
            rawGeminiOutput,
            telemetrySentToGemini,
          } = backendRes;
          const safeOverall = audited.overall_band ?? 0;
          const safeCriteria: Record<string, number> = {
            FC: audited.criteria.FC ?? 0,
            LR: audited.criteria.LR ?? 0,
            GRA: audited.criteria.GRA ?? 0,
            P: audited.criteria.P ?? 0,
          };

          const sessId = `sess_${Date.now()}_${item.part}`;
          const mod =
            item.part === 'full_test'
              ? 'SP_FULL'
              : item.part === 'part1'
                ? 'SP1'
                : item.part === 'part2'
                  ? 'SP2'
                  : 'SP3';

          await saveSessionAudioBlob(sessId, item.file);
          const sessionRec: PerformanceSession2027 = {
            session_id: sessId,
            recorded_at: new Date().toISOString(),
            module: mod,
            question: effectivePrompt,
            transcript_or_essay: effectiveTranscript,
            transcript_source: transcriptSource,
            audio_duration_sec: telemetry.duration_sec ?? analysis.durationSec,
            has_audio: true,
            audio_mime: item.file.type || undefined,
            provider: analysis.provider,
            provider_detail: analysis.regionUsed,
            model_used: modelUsed,
            audio_sent_to_gemini: audioAttached,
            overall_band: safeOverall,
            raw_scores_before_gates: rawGeminiOutput?.raw_scores,
            criteria: safeCriteria,
            criterion_rationale: rationale,
            gates_applied: audited.gates_applied,
            teacher_review_flags: teacherReviewFlags,
            upgraded_model_snippet,
            stress_timing_ratio: analysis.stressTimingRatio,
            snr_db: analysis.snrDb,
            speaking_telemetry: telemetry,
            pitch_telemetry: analysis.pitchTelemetry,
            mistakes,
            raw_gemini_output: rawGeminiOutput,
            telemetry_sent_to_gemini: telemetrySentToGemini,
            mistake_count: mistakes.length,
            official_band_label: item.officialBandLabel.trim() || undefined,
            quality_gate: backendRes.qualityGate,
          };
          setSessions(appendPerformanceSession(sessionRec));
          setPastMistakes(appendPastMistakes(sessId, mod, mistakes));

          completedCount += 1;
          setBatchQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'done',
                    overallBand: safeOverall,
                    criteria: safeCriteria,
                    sessionId: sessId,
                    sessionRecord: sessionRec,
                  }
                : q
            )
          );
        } catch (err) {
          errorCount += 1;
          const msg = err instanceof Error ? err.message : String(err);
          setBatchQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: msg } : q))
          );
        }
      }

      if (!batchCancelRef.current) {
        playCorrect();
        const summary = `Batch complete: ${completedCount} graded${errorCount ? `, ${errorCount} failed` : ''} — saved to Performance Bank!`;
        setBatchStatusMsg(summary);
        showToast(summary);
      }
    } finally {
      setBatchRunning(false);
    }
  };

  // ---- RUN FAMILY B SPEAKING EXAMINER (+ AZURE F0 / CUSTOM GPU / NATIVE AUDIO / FULL 3-PART TEST) ----
  const runSinglePartAudioEngine = async (
    blob: Blob,
    partKey: 'part1' | 'part2' | 'part3'
  ): Promise<AudioAnalysisResult> => {
    if (speechEngine === 'custom_gpu') {
      if (!customGpuUrl.trim()) {
        throw new Error('Custom GPU URL is empty. Paste your Modal URL or explicitly switch to Azure Speech F0.');
      }
      // Do NOT silently fall back to Azure when Custom GPU is selected — surface any GPU error clearly
      return await analyzeWithCustomGpu({
        audioBlob: blob,
        part: partKey,
        accent: accentTarget,
        stripExaminer: stripExaminerVoice && partKey !== 'part1' && partKey !== 'part2',
        swapSpeaker: swapSpeakerCluster,
        baseUrl: customGpuUrl.trim(),
      });
    }
    const res = await analyzeRecordedAudio({ audioBlob: blob, part: partKey });
    setUsedAzureSec(azureQuotaController.getUsedSeconds());
    return res;
  };

  const handlePreviewGpuOnly = async () => {
    stopAllVoiceRecorders();
    if (!spAudioBlob || spPart === 'full_test') {
      showToast('Upload or record a Part 1, 2, or 3 audio first');
      return;
    }
    setLabErr(null);
    try {
      await runGradingJob('lab2027:spB', 'speaking', 'Extracting Candidate-only audio & acoustics ($0 LLM)...', async () => {
        const analysis = await runSinglePartAudioEngine(spAudioBlob, spPart);
        const currentKey = `${spAudioName || 'rec'}:${spAudioBlob.size}:${spPart}:${speechEngine}:${accentTarget}:${stripExaminerVoice}:${swapSpeakerCluster}`;
        setSpAudioAnalysis(analysis);
        setSpAnalyzedAudioKey(currentKey);
        if (analysis.azureTranscript?.trim()) {
          setSpTranscript(analysis.azureTranscript.trim());
        }
        playCorrect();
        showToast('Candidate audio & acoustics ready — verify before grading!');
      });
    } catch (e) {
      setLabErr(String(e instanceof Error ? e.message : e));
    }
  };

  const handleGradeSpeakingB = async () => {
    stopAllVoiceRecorders();
    const isFullTest = spPart === 'full_test';
    if (isFullTest) {
      const hasAny =
        Boolean(ftAudioBlobs.part1 || ftAudioBlobs.part2 || ftAudioBlobs.part3) ||
        Boolean(ftTranscripts.part1.trim() || ftTranscripts.part2.trim() || ftTranscripts.part3.trim());
      if (!hasAny) {
        showToast('Record, upload, or type at least one part first');
        return;
      }
    } else if (!spTranscript.trim() && !spAudioBlob) {
      showToast('Record, upload, or type your spoken response first');
      return;
    }

    setLabErr(null);
    try {
      await runGradingJob(
        'lab2027:spB',
        'speaking',
        isFullTest ? 'Analyzing Full 3-Part Test (P1+P2+P3)...' : 'Analyzing audio & IELTS rubric...',
        async () => {
        let analysis: AudioAnalysisResult | null = null;
        let telemetry: SpeakingTelemetry = { part: spPart };
        let effectiveTranscript = '';
        let transcriptSource: 'custom_gpu' | 'azure_stt' | 'web_speech_or_typed' = 'web_speech_or_typed';
        let audioBlobForGemini: Blob | null = spAudioBlob;
        let effectivePrompt = spPrompt;

        if (isFullTest) {
          const p1Analysis = ftAudioBlobs.part1
            ? await runSinglePartAudioEngine(ftAudioBlobs.part1, 'part1')
            : null;
          const p2Analysis = ftAudioBlobs.part2
            ? await runSinglePartAudioEngine(ftAudioBlobs.part2, 'part2')
            : null;
          const p3Analysis = ftAudioBlobs.part3
            ? await runSinglePartAudioEngine(ftAudioBlobs.part3, 'part3')
            : null;

          const p1Text = (p1Analysis?.azureTranscript?.trim() || ftTranscripts.part1.trim());
          const p2Text = (p2Analysis?.azureTranscript?.trim() || ftTranscripts.part2.trim());
          const p3Text = (p3Analysis?.azureTranscript?.trim() || ftTranscripts.part3.trim());

          effectiveTranscript = [
            p1Text ? `[PART 1]\n${p1Text}` : '',
            p2Text ? `[PART 2]\n${p2Text}` : '',
            p3Text ? `[PART 3]\n${p3Text}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');

          if (!effectiveTranscript) {
            throw new Error('No transcript detected across Parts 1-3.');
          }

          effectivePrompt = `FULL 3-PART IELTS SPEAKING TEST (Official Note ii)\nPart 1: ${ftPrompts.part1}\nPart 2: ${ftPrompts.part2}\nPart 3: ${ftPrompts.part3}`;
          analysis = p2Analysis || p3Analysis || p1Analysis;
          if (analysis) setSpAudioAnalysis(analysis);
          audioBlobForGemini = ftAudioBlobs.part2 || ftAudioBlobs.part3 || ftAudioBlobs.part1;

          const usedNeural = Boolean(p1Analysis?.azureTranscript || p2Analysis?.azureTranscript || p3Analysis?.azureTranscript);
          transcriptSource = usedNeural
            ? analysis?.provider === 'custom_gpu'
              ? 'custom_gpu'
              : 'azure_stt'
            : 'web_speech_or_typed';

          const delta = computeComplexityDisfluencyDelta(
            p1Analysis?.speakingTelemetry,
            p3Analysis?.speakingTelemetry
          );
          const totalDur =
            (p1Analysis?.durationSec || 0) +
            (p2Analysis?.durationSec || 0) +
            (p3Analysis?.durationSec || 0);

          telemetry = {
            ...(analysis?.speakingTelemetry || { part: 'full_test' }),
            part: 'full_test',
            duration_sec: totalDur || analysis?.durationSec,
            complexity_disfluency_delta: delta,
          };
        } else {
          if (spAudioBlob) {
            const currentKey = `${spAudioName || 'rec'}:${spAudioBlob.size}:${spPart}:${speechEngine}:${accentTarget}:${stripExaminerVoice}:${swapSpeakerCluster}`;
            if (spAudioAnalysis && spAnalyzedAudioKey === currentKey) {
              // Reuse already-completed GPU/Azure acoustic analysis (0s GPU wait, $0 GPU cost!)
              analysis = spAudioAnalysis;
            } else {
              analysis = await runSinglePartAudioEngine(spAudioBlob, spPart);
              setSpAudioAnalysis(analysis);
              setSpAnalyzedAudioKey(currentKey);
              if (analysis.azureTranscript?.trim() && !spTranscript.trim()) {
                setSpTranscript(analysis.azureTranscript.trim());
              }
            }
            telemetry = analysis.speakingTelemetry;
          }

          // Prefer Custom GPU / Azure neural transcript when available; fall back to Web Speech / typed
          const usedNeuralStt = Boolean(analysis?.azureTranscript?.trim());
          transcriptSource = usedNeuralStt
            ? analysis?.provider === 'custom_gpu'
              ? 'custom_gpu'
              : 'azure_stt'
            : 'web_speech_or_typed';
          effectiveTranscript = usedNeuralStt
            ? analysis!.azureTranscript!.trim()
            : spTranscript.trim();
          if (!effectiveTranscript) {
            throw new Error('No transcript detected. Please speak or type your answer.');
          }
        }

        // Wave 1 Pure-JS Speaking Text Telemetry (uses spaCy PROPN-filtered lemmas when Modal GPU ran!)
        const textTelemetry = extractSpeakingTextTelemetry(effectiveTranscript, {
          part: isFullTest ? 'part2' : spPart,
          durationSec: analysis?.durationSec ?? telemetry.duration_sec,
          computeMtldFn: computeMTLD,
          spacyLexical: telemetry.spacy_lexical,
        });
        telemetry = { ...telemetry, text_telemetry: textTelemetry };

        // Send compact telemetry to Gemini (exclude huge word_heatmap & raw spacy_lexical arrays to keep tokens tiny)
        const {
          word_heatmap: _omitHeatmap,
          spacy_lexical: _omitSpacy,
          ...compactTelemetry
        } = telemetry;

        const recentPastTags = pastMistakes
          .filter((m) => m.module.startsWith('SP'))
          .slice(0, 10)
          .map((m) => `${m.error_type}: ${m.quote} -> ${m.correction}`);

        // Call private Modal Examiner Backend (holds OPENROUTER_API_KEY, .md rubrics & Band Gates server-side!)
        // Use Candidate-only stripped MP3 whenever Examiner Stripper ran so Gemini never hears the Examiner!
        const candidateOnlyAudioSingle = b64Mp3ToBlob(analysis?.candidateAudioMp3B64);
        const backendRes = await gradeSpeakingViaBackend({
          part: spPart,
          question: effectivePrompt,
          transcript: effectiveTranscript,
          telemetry: compactTelemetry,
          pastMistakes: recentPastTags,
          audioBlob: candidateOnlyAudioSingle || audioBlobForGemini,
          llmModel: examinerModel,
          baseUrl: customGpuUrl.trim() || undefined,
        });

        const {
          modelUsed,
          audioAttached,
          audioAttachNote,
          audited,
          rationale,
          teacherReviewFlags,
          mistakes,
          upgraded_model_snippet,
          rawGeminiOutput,
          telemetrySentToGemini,
        } = backendRes;

        const sessId = `sess_${Date.now()}_${spPart}`;
        const mod =
          spPart === 'full_test'
            ? 'SP_FULL'
            : spPart === 'part1'
              ? 'SP1'
              : spPart === 'part2'
                ? 'SP2'
                : 'SP3';

        if (audioBlobForGemini) {
          await saveSessionAudioBlob(sessId, audioBlobForGemini);
        }

        setSpGradeResult({
          sessionId: sessId,
          modelUsed,
          audioAttached,
          audioAttachNote,
          qualityGate: backendRes.qualityGate,
          suppressHflPhonemeCards: backendRes.suppressHflPhonemeCards,
          transcriptUsed: effectiveTranscript,
          transcriptSource,
          rawGeminiOutput,
          telemetrySentToGemini,
          textTelemetry,
          audited,
          rationale,
          teacherReviewFlags,
          mistakes,
          upgraded_model_snippet,
        });

        const safeOverallSingle = audited.overall_band ?? 0;
        const safeCriteriaSingle: Record<string, number> = {
          FC: audited.criteria.FC ?? 0,
          LR: audited.criteria.LR ?? 0,
          GRA: audited.criteria.GRA ?? 0,
          P: audited.criteria.P ?? 0,
        };
        const isHeldForReview = backendRes.qualityGate?.status === 'HOLD_FOR_REVIEW';

        setSessions(
          appendPerformanceSession({
            session_id: sessId,
            recorded_at: new Date().toISOString(),
            module: mod,
            question: effectivePrompt,
            transcript_or_essay: effectiveTranscript,
            transcript_source: transcriptSource,
            audio_duration_sec: telemetry.duration_sec ?? analysis?.durationSec,
            has_audio: Boolean(audioBlobForGemini),
            audio_mime: audioBlobForGemini?.type || undefined,
            provider: analysis?.provider ?? 'web_speech_local',
            provider_detail: analysis?.regionUsed,
            model_used: modelUsed,
            audio_sent_to_gemini: audioAttached,
            overall_band: safeOverallSingle,
            raw_scores_before_gates: rawGeminiOutput?.raw_scores,
            criteria: safeCriteriaSingle,
            criterion_rationale: rationale,
            gates_applied: audited.gates_applied,
            teacher_review_flags: teacherReviewFlags,
            upgraded_model_snippet,
            stress_timing_ratio: analysis?.stressTimingRatio,
            snr_db: analysis?.snrDb,
            speaking_telemetry: telemetry,
            pitch_telemetry: analysis?.pitchTelemetry,
            mistakes,
            raw_gemini_output: rawGeminiOutput,
            telemetry_sent_to_gemini: telemetrySentToGemini,
            mistake_count: mistakes.length,
            quality_gate: backendRes.qualityGate,
          })
        );
        setPastMistakes(appendPastMistakes(sessId, mod, mistakes));
        playCorrect();
        showToast(
          isHeldForReview
            ? 'Recording sent to teacher quality check (score held safely)'
            : `Examiner graded: Band ${safeOverallSingle.toFixed(1)} (saved to Bank)`
        );
      });
    } catch (e) {
      setLabErr(String(e instanceof Error ? e.message : e));
    }
  };

  // ---- RUN FAMILY B WRITING EXAMINER (PRIVATE MODAL BACKEND) ----
  const handleGradeWritingB = async () => {
    if (!wtEssay.trim()) return;
    setLabErr(null);
    try {
      await runGradingJob('lab2027:wtB', 'writing', 'Auditing AWE telemetry & May 2023 rubric (private backend)...', async () => {
        const recentPastTags = pastMistakes
          .filter((m) => m.module.startsWith('WT'))
          .slice(0, 10)
          .map((m) => `${m.error_type}: ${m.quote} -> ${m.correction}`);

        const backendRes = await gradeWritingViaBackend({
          taskType: wtType,
          promptText: wtPrompt,
          essayText: wtEssay,
          pastMistakes: recentPastTags,
          llmModel: examinerModel,
          baseUrl: customGpuUrl.trim() || undefined,
        });

        const {
          modelUsed,
          audited,
          rationale,
          mistakes,
          rawGeminiOutput,
          telemetrySentToGemini,
        } = backendRes;

        const sessId = `sess_${Date.now()}_${wtType}`;
        const mod = wtType === 'task1' ? 'WT1' : 'WT2';
        setWtGradeResult({
          sessionId: sessId,
          modelUsed,
          rawGeminiOutput,
          telemetrySentToGemini,
          audited,
          rationale,
          mistakes,
        });

        setSessions(
          appendPerformanceSession({
            session_id: sessId,
            recorded_at: new Date().toISOString(),
            module: mod,
            question: wtPrompt,
            transcript_or_essay: wtEssay,
            provider: 'writing',
            model_used: modelUsed,
            overall_band: audited.overall_band,
            raw_scores_before_gates: rawGeminiOutput?.raw_scores,
            criteria: audited.criteria,
            criterion_rationale: rationale,
            gates_applied: audited.gates_applied,
            writing_telemetry: liveWritingTelemetry,
            mistakes,
            raw_gemini_output: rawGeminiOutput,
            telemetry_sent_to_gemini: telemetrySentToGemini,
            mistake_count: mistakes.length,
          })
        );
        setPastMistakes(appendPastMistakes(sessId, mod, mistakes));
        playCorrect();
        showToast(`Writing Examiner graded: Band ${audited.overall_band.toFixed(1)} (saved to Bank)`);
      });
    } catch (e) {
      setLabErr(String(e instanceof Error ? e.message : e));
    }
  };

  // ---- RUN LONGITUDINAL DIAGNOSTIC ----
  const handleLongitudinalDiagnostic = async () => {
    if (sessions.length === 0 && pastMistakes.length === 0) {
      showToast('Complete at least 1 graded session first');
      return;
    }
    setLabErr(null);
    try {
      const rep = await runGradingJob(
        'lab2027:diag',
        'speaking',
        'Analyzing Performance Bank trends...',
        () => runLongitudinalDiagnostic(sessions, pastMistakes)
      );
      setLongitudinalReport(rep);
      playCorrect();
      showToast('Longitudinal diagnostic ready');
    } catch (e) {
      setLabErr(String(e instanceof Error ? e.message : e));
    }
  };

  const sampleAzureAnalysis: AudioAnalysisResult = useMemo(
    () => ({
      provider: 'azure_speech',
      regionUsed: azureRegion,
      durationSec: 18.4,
      pitchTelemetry: {
        voiced_ratio: 0.78,
        median_f0_hz: 196.4,
        semitone_span_p05_p95: 8.6,
        monotone_flag: false,
        tone_unit_endings: { falling: 5, rising: 2, level: 1, level_share_pct: 13 },
      },
      speakingTelemetry: {
        part: 'part2',
        duration_sec: 18.4,
        phonation_sec: 15.1,
        total_words: 42,
        total_syllables: 61,
        fluency_metrics: {
          pause_cutoff_ms: 250,
          AR_syll_per_min: 242.4,
          SR_syll_per_min: 198.9,
          MLR_syll_per_run: 12.2,
          PTR_pct: 82.1,
          silent_pauses: 4,
          mid_clause_pauses: 1,
          end_clause_pauses: 3,
          mid_clause_pause_ratio: 0.25,
        },
        azure_raw_averages: {
          accuracy: 86.4,
          fluency: 83.0,
          completeness: 98.0,
          prosody: 79.5,
          unexpected_breaks_gt_075: 1,
          missing_breaks_gt_075: 0,
        },
        phonetic_load_analysis: {
          total_phonemes: 148,
          hfl_error_count: 2,
          hfl_error_rate: 0.0135,
          lfl_accent_only_count: 1,
          top_hfl_errors: [
            { word: 'prohibitively', target: 'ɪ', realized: 'iː', score: 54, load: 'HFL_VOWEL' },
            { word: 'aesthetic', target: 't', realized: 'd', score: 62, load: 'HFL_CONSONANT' },
          ],
          lfl_accent_examples: [
            { word: 'thought', target: 'θ', realized: 's', score: 60, load: 'LFL_ACCENT' },
          ],
        },
        word_heatmap: [
          {
            word: 'Good',
            accuracy_score: 96,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'ɡ', accuracy_score: 97, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'ʊ', accuracy_score: 94, heard: null, load: 'LFL_ACCENT' },
              { phoneme: 'd', accuracy_score: 96, heard: null, load: 'HFL_CONSONANT' },
            ],
          },
          {
            word: 'art',
            accuracy_score: 94,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'ɑːr', accuracy_score: 95, heard: null, load: 'NEUTRAL' },
              { phoneme: 't', accuracy_score: 93, heard: null, load: 'HFL_CONSONANT' },
            ],
          },
          {
            word: 'can',
            accuracy_score: 92,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'k', accuracy_score: 94, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'æ', accuracy_score: 90, heard: null, load: 'HFL_VOWEL' },
              { phoneme: 'n', accuracy_score: 92, heard: null, load: 'HFL_CONSONANT' },
            ],
          },
          {
            word: 'be',
            accuracy_score: 97,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'b', accuracy_score: 98, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'iː', accuracy_score: 96, heard: null, load: 'NEUTRAL' },
            ],
          },
          {
            word: 'prohibitively',
            accuracy_score: 64,
            error_type: 'Mispronunciation',
            unexpected_break: true,
            missing_break: false,
            phonemes: [
              { phoneme: 'p', accuracy_score: 88, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'r', accuracy_score: 82, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'ə', accuracy_score: 80, heard: null, load: 'NEUTRAL' },
              { phoneme: 'h', accuracy_score: 85, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'ɪ', accuracy_score: 54, heard: 'iː', load: 'HFL_VOWEL' },
              { phoneme: 'b', accuracy_score: 86, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 't', accuracy_score: 68, heard: 'd', load: 'HFL_CONSONANT' },
              { phoneme: 'v', accuracy_score: 79, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'l', accuracy_score: 84, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'i', accuracy_score: 90, heard: null, load: 'NEUTRAL' },
            ],
          },
          {
            word: 'expensive,',
            accuracy_score: 89,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'ɪ', accuracy_score: 88, heard: null, load: 'NEUTRAL' },
              { phoneme: 'k', accuracy_score: 90, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 's', accuracy_score: 91, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'p', accuracy_score: 92, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'ɛ', accuracy_score: 87, heard: null, load: 'NEUTRAL' },
              { phoneme: 'n', accuracy_score: 90, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 's', accuracy_score: 89, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'ɪ', accuracy_score: 85, heard: null, load: 'NEUTRAL' },
              { phoneme: 'v', accuracy_score: 88, heard: null, load: 'HFL_CONSONANT' },
            ],
          },
          {
            word: 'aesthetic',
            accuracy_score: 74,
            error_type: 'None',
            unexpected_break: false,
            missing_break: false,
            phonemes: [
              { phoneme: 'ɛ', accuracy_score: 82, heard: null, load: 'NEUTRAL' },
              { phoneme: 's', accuracy_score: 86, heard: null, load: 'HFL_CONSONANT' },
              { phoneme: 'θ', accuracy_score: 72, heard: 's', load: 'LFL_ACCENT' },
              { phoneme: 'ɛ', accuracy_score: 80, heard: null, load: 'NEUTRAL' },
              { phoneme: 't', accuracy_score: 62, heard: 'd', load: 'HFL_CONSONANT' },
              { phoneme: 'ɪ', accuracy_score: 76, heard: null, load: 'NEUTRAL' },
              { phoneme: 'k', accuracy_score: 85, heard: null, load: 'HFL_CONSONANT' },
            ],
          },
        ],
      },
    }),
    [azureRegion]
  );

  const usedMin = (usedAzureSec / 60).toFixed(1);
  const quotaPct = Math.min(100, Math.round((usedAzureSec / 18000) * 100));
  const surfaceModeClass = tab === 'writing_b' ? 'lab-mode-writing' : 'lab-mode-speaking';

  const filteredMistakes = useMemo(
    () =>
      pastMistakes.filter((m) => {
        if (mistakeFilter === 'speaking') return m.module.startsWith('SP') || m.module === 'FamilyA';
        if (mistakeFilter === 'writing') return m.module.startsWith('WT');
        return true;
      }),
    [pastMistakes, mistakeFilter]
  );

  return (
    <div className={`page-content wide stack-lg ${surfaceModeClass}`}>
      {/* Header */}
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="row" style={{ gap: 7 }}>
            <ShieldCheck size={14} style={{ color: 'var(--lab-accent)' }} />
            <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
              2027 Lab · Phases 3 & 4
            </span>
          </div>
          <h1 style={{ marginTop: 4 }}>Examiner & Azure Lab</h1>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>
            Two-Family Grading (Vibe vs. Strict May 2023 IELTS), Pure-JS YIN Pitch, Azure F0 Quota Guard & Performance Bank.
          </p>
        </div>

        {/* Feedback Display Preference Toggle */}
        <div className="segmented" title="100% of mistakes always save to Past-Mistake Inventory">
          <button
            type="button"
            className={prefs.displayMode === 'top_priorities_only' ? 'active' : ''}
            onClick={() => updateDisplayMode('top_priorities_only')}
          >
            Top 3 Priorities
          </button>
          <button
            type="button"
            className={prefs.displayMode === 'all_with_top_priorities_pinned' ? 'active' : ''}
            onClick={() => updateDisplayMode('all_with_top_priorities_pinned')}
          >
            All + Top 3 Pinned
          </button>
        </div>
      </div>

      {/* Speech Engine Control Bar: Custom GPU (Modal) vs. Azure Speech F0 + US/UK Accent */}
      <div className="lab-dnd-card stack-sm" style={{ padding: '14px 18px' }}>
        <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <Activity size={16} style={{ color: 'var(--lab-accent)' }} />
            <div className="segmented" aria-label="Speech audio engine">
              <button
                type="button"
                className={speechEngine === 'custom_gpu' ? 'active' : ''}
                onClick={() => {
                  setSpeechEngineState('custom_gpu');
                  setPreferredSpeechEngine('custom_gpu');
                }}
              >
                Custom GPU (Modal)
              </button>
              <button
                type="button"
                className={speechEngine === 'azure' ? 'active' : ''}
                onClick={() => {
                  setSpeechEngineState('azure');
                  setPreferredSpeechEngine('azure');
                }}
              >
                Azure Speech F0
              </button>
            </div>

            <div className="segmented" aria-label="Student accent target">
              {(
                [
                  ['auto', 'Auto (US + UK)'],
                  ['en-US', 'American'],
                  ['en-GB', 'British'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={accentTarget === id ? 'active' : ''}
                  onClick={() => {
                    setAccentTargetState(id);
                    setAccentTarget(id);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              value={examinerModel}
              onChange={(e) => {
                setExaminerModelState(e.target.value);
                setPreferredExaminerModel(e.target.value);
                showToast(`Examiner Brain: ${e.target.value}`);
              }}
              aria-label="Examiner LLM Model (OpenRouter)"
              style={{
                padding: '5px 10px',
                borderRadius: 10,
                border: '1px solid rgba(62,39,35,0.16)',
                background: '#FFFFFF',
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              {EXAMINER_LLM_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="ghost"
            style={{ fontSize: 12, padding: '5px 10px' }}
            onClick={() => setShowSampleAzurePreview((v) => !v)}
          >
            {showSampleAzurePreview ? 'Hide Sample Report' : 'Preview Acoustic Report'}
          </button>
        </div>

        {speechEngine === 'custom_gpu' ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={customGpuUrl}
              onChange={(e) => {
                setCustomGpuUrlState(e.target.value);
                setCustomGpuUrl(e.target.value);
                setGpuPingStatus(null);
              }}
              placeholder="Paste your Modal URL (https://...--mandy-ielts-2027-speech-web-api.modal.run)"
              style={{ flex: 1, minWidth: 260, fontSize: 13 }}
            />
            <button
              type="button"
              disabled={!customGpuUrl.trim() || pingingGpu}
              onClick={async () => {
                setPingingGpu(true);
                const res = await pingCustomGpuEndpoint(customGpuUrl);
                setGpuPingStatus(res);
                setPingingGpu(false);
                if (res.ok) playCorrect();
              }}
            >
              {pingingGpu ? 'Testing...' : 'Test Connection'}
            </button>
            {gpuPingStatus && (
              <span
                className={`pill ${gpuPingStatus.ok ? 'pill-green' : 'pill-rose'}`}
                style={{ fontSize: 11.5 }}
              >
                {gpuPingStatus.ok ? 'Online: ' : 'Error: '}
                {gpuPingStatus.message}
              </span>
            )}
          </div>
        ) : (
          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span
                className={`pill ${azureKeyPresent ? 'pill-green' : 'pill-gold'}`}
                style={{ fontSize: 11 }}
              >
                {azureKeyPresent ? 'VITE_AZURE_API_KEY Active' : 'Web Speech + YIN Pitch Fallback'}
              </span>
              <span className="muted" style={{ fontSize: 12 }}>
                {usedMin} / 300.0 free min used this month ({quotaPct}%)
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                Region:
              </span>
              <select
                value={azureRegion}
                onChange={(e) => {
                  setAzureRegionState(e.target.value);
                  setAzureSpeechRegion(e.target.value);
                  showToast(`Azure region set to ${e.target.value}`);
                }}
                style={{
                  padding: '4px 9px',
                  borderRadius: 10,
                  border: '1px solid rgba(62,39,35,0.14)',
                  background: '#FFFFFF',
                  fontSize: 12.5,
                }}
              >
                {AZURE_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {showSampleAzurePreview && (
        <div className="lab-dnd-card">
          <AzurePronunciationPanel analysis={sampleAzureAnalysis} isSamplePreview />
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="segmented" style={{ width: 'fit-content' }}>
        <button type="button" className={tab === 'family_a' ? 'active' : ''} onClick={() => setTab('family_a')}>
          <Sparkles size={14} />
          Family A (Vibe)
        </button>
        <button type="button" className={tab === 'speaking_b' ? 'active' : ''} onClick={() => setTab('speaking_b')}>
          <Mic size={14} />
          Speaking Examiner
        </button>
        <button type="button" className={tab === 'writing_b' ? 'active' : ''} onClick={() => setTab('writing_b')}>
          <Award size={14} />
          Writing Examiner
        </button>
        <button type="button" className={tab === 'bank' ? 'active' : ''} onClick={() => setTab('bank')}>
          <Database size={14} />
          Performance Bank ({sessions.length})
        </button>
      </div>

      {labErr && (
        <div className="card-flat" style={{ background: 'var(--rose)', color: '#7a2c3c', fontSize: 13 }}>
          {labErr}
        </div>
      )}

      {/* =========================================================
          TAB 1: FAMILY A (CORRECTNESS & VIBE — NO BAND SCORE)
         ========================================================= */}
      {tab === 'family_a' && (
        <section className="lab-dnd-card stack-md">
          <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                Family A — Correctness & Vibe (No Band Score)
              </span>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                Grades cadence, register, naturalness, and target vocabulary coverage without forcing word-for-word memorization.
              </p>
            </div>
            <div className="segmented">
              {(
                [
                  ['sentence_reconstruction', 'Sentence'],
                  ['cue_reconstruction', 'Cue Part'],
                  ['context_transfer', 'Context Transfer'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={famAMode === id ? 'active' : ''}
                  onClick={() => setFamAMode(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="stack-xs">
            <div className="eyebrow" style={{ fontSize: 10 }}>
              Original reference or scenario
            </div>
            <textarea
              rows={2}
              value={famARef}
              onChange={(e) => setFamARef(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>

          <div className="stack-xs">
            <div className="eyebrow" style={{ fontSize: 10 }}>
              Required target vocabulary bubbles (comma-separated)
            </div>
            <input
              type="text"
              value={famATargets}
              onChange={(e) => setFamATargets(e.target.value)}
              style={{ width: '100%' }}
            />
          </div>

          <div className="stack-xs">
            <div className="eyebrow" style={{ fontSize: 10 }}>
              Your spoken or written response
            </div>
            <textarea
              rows={3}
              value={famAAnswer}
              onChange={(e) => setFamAAnswer(e.target.value)}
              placeholder="Speak or type your own natural version using the target phrases..."
              style={{
                width: '100%',
                borderStyle: 'dashed',
                borderColor: 'var(--lab-accent-dash)',
              }}
            />
            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <DictateButton
                onTranscriptCommit={(chunk) =>
                  setFamAAnswer((p) => (p.trim() ? `${p.trim()} ${chunk}` : chunk))
                }
              />
              <button
                type="button"
                className="primary"
                disabled={!famAAnswer.trim() || Boolean(famAJob && !famAJob.done)}
                onClick={handleGradeFamilyA}
              >
                <Sparkles size={14} />
                Check Vibe & Coverage
              </button>
            </div>
          </div>

          {famAJob && (
            <BearProgressBar
              kind="speaking"
              progress={famAJob.progress}
              label={famAJob.label}
              done={famAJob.done}
            />
          )}

          {famAResult && (
            <div className="stack-sm" style={{ borderTop: '1px solid var(--divider)', paddingTop: 14 }}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className={`pill ${famAResult.is_correct ? 'pill-green' : 'pill-rose'}`}>
                  {famAResult.is_correct ? 'Pass — Natural & On-Vibe' : 'Needs Polish'}
                </span>
                <span className="lab-tag-pill">Vibe: {famAResult.vibe_and_register_match}</span>
              </div>
              <p style={{ fontSize: 14.5, lineHeight: 1.55 }}>{famAResult.short_feedback}</p>
              {famAResult.minimal_polish && (
                <div className="lab-dnd-row" style={{ fontSize: 13.5 }}>
                  <span className="eyebrow" style={{ fontSize: 10, marginRight: 8 }}>
                    Natural echo
                  </span>
                  {famAResult.minimal_polish}
                </div>
              )}
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {(famAResult.target_vocab_coverage || []).map((t, i) => (
                  <span key={i} className={`pill ${t.used_naturally ? 'pill-green' : 'pill-rose'}`}>
                    {t.used_naturally ? '✓' : '×'} {t.item}
                  </span>
                ))}
              </div>
              <DualLayerMistakePanel mistakes={famAResult.full_mistake_inventory || []} prefs={prefs} />
            </div>
          )}
        </section>
      )}

      {/* =========================================================
          TAB 2: SPEAKING EXAMINER (FAMILY B + STRICT SP2 EXAM TIMER)
         ========================================================= */}
      {tab === 'speaking_b' && (
        <div className="stack-md">
          <section className="lab-dnd-card stack-md">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div>
                <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                  Family B — Strict IELTS Speaking Examiner (May 2023)
                </span>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Official .25/.75 round-down, Carter & McCarthy spoken-grammar whitelist, Pure-JS YIN pitch & HFL/LFL Accent Neutrality.
                </p>
              </div>
              <div className="segmented">
                {(
                  [
                    ['part1', 'Part 1'],
                    ['part2', 'Part 2 (Strict Timer)'],
                    ['part3', 'Part 3'],
                    ['full_test', 'Full Test (P1+P2+P3)'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={spPart === id ? 'active' : ''}
                    onClick={() => {
                      setSpPart(id);
                      setSpPhase('idle');
                      if (id === 'part2') {
                        setStripExaminerVoice(false);
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Layer 1: 5-Second Mic & Room Pre-Check ($0 API Cost) */}
            <MicRoomPreCheck />

            {/* 2-Speaker Official Benchmark Filter (Part 1, Part 3, Full Test) */}
            {(spPart === 'part1' || spPart === 'part3' || spPart === 'full_test') && (
              <div
                className="row-between"
                style={{
                  gap: 10,
                  flexWrap: 'wrap',
                  background: '#FAF8F5',
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(62,39,35,0.08)',
                  fontSize: 12.5,
                }}
              >
                <label className="row" style={{ gap: 7, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={stripExaminerVoice}
                    onChange={(e) => setStripExaminerVoice(e.target.checked)}
                  />
                  <span>
                    <strong>Strip Examiner Voice (2-Speaker Official Audio)</strong> — keeps Candidate only for Part 1 &amp; Part 3 acoustics
                  </span>
                </label>
                {stripExaminerVoice && (
                  <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={swapSpeakerCluster}
                      onChange={(e) => setSwapSpeakerCluster(e.target.checked)}
                    />
                    <span className="muted">Swap Speaker (A ↔ B)</span>
                  </label>
                )}
              </div>
            )}

            {spPart === 'full_test' ? (
              <div className="stack-sm">
                <p className="muted" style={{ fontSize: 12.5 }}>
                  Official Note (ii) Full-Test Mode: upload or record Parts 1, 2, and 3 together to unlock automatic{' '}
                  <strong>FC.1.3.3 Complexity-Induced Disfluency Delta</strong> (Part 3 vs. Part 1) and full-test band averaging.
                </p>
                {(['part1', 'part2', 'part3'] as const).map((pk) => {
                  const title =
                    pk === 'part1'
                      ? 'Part 1 — Familiar Questions'
                      : pk === 'part2'
                        ? 'Part 2 — 2-Minute Long Turn'
                        : 'Part 3 — Abstract Discussion';
                  return (
                    <div key={pk} className="lab-dnd-row stack-xs">
                      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13.5 }}>{title}</strong>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <VoiceRecordTranscribeButton
                            onTranscriptCommit={(chunk) =>
                              setFtTranscripts((prev) => ({
                                ...prev,
                                [pk]: prev[pk].trim() ? `${prev[pk].trim()} ${chunk}` : chunk,
                              }))
                            }
                            onAudioReady={(blob) => {
                              setFtAudioBlobs((prev) => ({ ...prev, [pk]: blob }));
                              setFtAudioNames((prev) => ({ ...prev, [pk]: `${pk}_recording.webm` }));
                            }}
                          />
                          <input
                            ref={ftUploadRefs[pk]}
                            type="file"
                            accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              setFtAudioBlobs((prev) => ({ ...prev, [pk]: f }));
                              setFtAudioNames((prev) => ({ ...prev, [pk]: f.name }));
                              showToast(`Loaded ${title}: ${f.name}`);
                              e.target.value = '';
                            }}
                          />
                          <button
                            type="button"
                            className="ghost"
                            style={{ fontSize: 12, padding: '5px 9px' }}
                            onClick={() => ftUploadRefs[pk].current?.click()}
                          >
                            <Upload size={13} />
                            Upload {pk.toUpperCase()}
                          </button>
                          {ftAudioNames[pk] && (
                            <span className="pill pill-green" style={{ fontSize: 11 }}>
                              {ftAudioNames[pk]}
                            </span>
                          )}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={ftPrompts[pk]}
                        onChange={(e) => setFtPrompts((prev) => ({ ...prev, [pk]: e.target.value }))}
                        style={{ width: '100%', fontSize: 13 }}
                      />
                      <textarea
                        rows={2}
                        value={ftTranscripts[pk]}
                        onChange={(e) => setFtTranscripts((prev) => ({ ...prev, [pk]: e.target.value }))}
                        placeholder={`Optional ${pk.toUpperCase()} transcript (auto-transcribed by Whisper / Azure if audio uploaded)...`}
                        style={{ width: '100%', fontSize: 13 }}
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
            <textarea
              rows={2}
              value={spPrompt}
              onChange={(e) => setSpPrompt(e.target.value)}
              placeholder="Enter speaking prompt or cue card..."
              style={{ width: '100%', fontWeight: 600 }}
            />

            {/* Strict SP2 Exam-Mode Sequence Box */}
            {spPart === 'part2' && (
              <div
                className="lab-dnd-bank stack-sm"
                style={{ flexDirection: 'column', alignItems: 'stretch' }}
              >
                <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div className="row" style={{ gap: 8 }}>
                    <Clock size={16} style={{ color: 'var(--lab-accent)' }} />
                    <strong style={{ fontSize: 14 }}>
                      {spPhase === 'idle' && 'Strict Exam Sequence: 5s Prep → 1:00 Notes (Auto-Lock) → 5s → 2:00 Speech'}
                      {spPhase === 'prep_countdown' && `Get ready to take notes: ${spTimerSec}s`}
                      {spPhase === 'notes_1min' && `1-Minute Note-Taking Window: ${spTimerSec}s remaining`}
                      {spPhase === 'speak_countdown' && `Notes locked! Start speaking in ${spTimerSec}s...`}
                      {spPhase === 'recording_2min' && `2-Minute Long Turn: ${Math.floor(spTimerSec / 60)}:${String(spTimerSec % 60).padStart(2, '0')} remaining`}
                      {spPhase === 'done' && 'Long Turn Complete — Ready to Grade!'}
                    </strong>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {spPhase === 'idle' || spPhase === 'done' ? (
                      <button
                        type="button"
                        className="primary"
                        onClick={startStrictSp2Exam}
                      >
                        <Play size={14} />
                        Start Exam Timer
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          stopAllVoiceRecorders();
                          setSpPhase('idle');
                        }}
                      >
                        <Square size={14} />
                        Stop
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={spNotes}
                  readOnly={spPhase === 'speak_countdown' || spPhase === 'recording_2min' || spPhase === 'done'}
                  onChange={(e) => setSpNotes(e.target.value)}
                  placeholder={
                    spPhase === 'notes_1min'
                      ? 'Jot rapid keyword notes here — locks automatically at 00:00...'
                      : 'Optional 1-minute prep notes (auto-locks during speech)...'
                  }
                  style={{
                    width: '100%',
                    background:
                      spPhase === 'speak_countdown' || spPhase === 'recording_2min'
                        ? '#F4F1EC'
                        : '#FFFFFF',
                  }}
                />
              </div>
            )}

            {/* Simultaneous Audio Recorder + Upload Official Test Audio + Download */}
            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <VoiceRecordTranscribeButton
                  onInterimChange={setSpInterim}
                  onTranscriptCommit={(chunk) =>
                    setSpTranscript((p) => (p.trim() ? `${p.trim()} ${chunk}` : chunk))
                  }
                  onAudioReady={(blob) => {
                    setSpAudioBlob(blob);
                    setSpAudioName(`recording_${spPart}_${Date.now()}.webm`);
                  }}
                />
                <input
                  ref={audioUploadRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setSpAudioBlob(f);
                    setSpAudioName(f.name);
                    setSpGradeResult(null);
                    setSpAudioAnalysis(null);
                    showToast(`Loaded audio: ${f.name}`);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 12.5, padding: '6px 11px' }}
                  onClick={() => audioUploadRef.current?.click()}
                  title="Upload a single official IELTS Band 4–9 recording (.mp3, .wav, .m4a, .webm)"
                >
                  <Upload size={14} />
                  Upload Audio
                </button>
                <input
                  ref={batchUploadRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleAddBatchFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="ghost"
                  style={{
                    fontSize: 12.5,
                    padding: '6px 11px',
                    borderColor: 'var(--sp-border)',
                    color: 'var(--sp-accent)',
                  }}
                  onClick={() => batchUploadRef.current?.click()}
                  title="Select 20+ audio files at once to grade sequentially into your Performance Bank"
                >
                  <Upload size={14} />
                  Batch Upload (20+)
                </button>
              </div>
              {spAudioUrl && spAudioBlob && (
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <audio controls src={spAudioUrl} style={{ height: 34, maxWidth: 250 }} />
                  <button
                    type="button"
                    className="ghost"
                    style={{ fontSize: 12, padding: '5px 10px' }}
                    onClick={() =>
                      triggerBlobDownload(
                        spAudioBlob,
                        spAudioName || `speaking_${spPart}_${Date.now()}.webm`
                      )
                    }
                  >
                    <Download size={13} />
                    Download Audio
                  </button>
                </div>
              )}
            </div>
            {batchQueue.length > 0 && (
              <div
                className="dashed-pink stack"
                style={{ padding: 12, gap: 10, background: '#fff' }}
              >
                <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 13, color: 'var(--sp-accent)' }}>
                      Bulk Benchmark Queue ({batchQueue.filter((q) => q.status === 'done').length}/{batchQueue.length} done
                      {batchQueue.some((q) => q.status === 'error')
                        ? ` · ${batchQueue.filter((q) => q.status === 'error').length} errors`
                        : ''}
                      )
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {batchStatusMsg ||
                        'Grades 1-by-1 (Modal GPU → OpenRouter Flex 50% off) & auto-saves every result + audio to your Performance Bank.'}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {!batchRunning ? (
                      <>
                        <button
                          type="button"
                          className="primary-sp"
                          style={{ fontSize: 12, padding: '6px 12px' }}
                          disabled={!batchQueue.some((q) => q.status === 'pending')}
                          onClick={() => handleRunBatchQueue(false)}
                        >
                          <Sparkles size={13} />
                          Run Queue ({batchQueue.filter((q) => q.status === 'pending').length})
                        </button>
                        {batchQueue.some((q) => q.status === 'error') && (
                          <button
                            type="button"
                            className="ghost"
                            style={{ fontSize: 11.5, padding: '5px 10px' }}
                            onClick={() => handleRunBatchQueue(true)}
                          >
                            Retry Failed ({batchQueue.filter((q) => q.status === 'error').length})
                          </button>
                        )}
                        {batchQueue.some((q) => q.status === 'done' && q.sessionRecord) && (
                          <button
                            type="button"
                            className="ghost"
                            style={{ fontSize: 11.5, padding: '5px 10px', borderColor: 'var(--wr-border)', color: 'var(--wr-accent)' }}
                            onClick={() => {
                              const recs = batchQueue
                                .map((q) => q.sessionRecord)
                                .filter((r): r is PerformanceSession2027 => Boolean(r));
                              triggerJsonDownload(
                                { exported_at: new Date().toISOString(), batch_count: recs.length, sessions: recs },
                                `mandy_2027_batch_${recs.length}_sessions_${new Date().toISOString().slice(0, 10)}.json`
                              );
                            }}
                          >
                            <Download size={12} />
                            Download Batch JSON ({batchQueue.filter((q) => q.status === 'done').length})
                          </button>
                        )}
                        <button
                          type="button"
                          className="ghost"
                          style={{ fontSize: 11.5, padding: '5px 10px' }}
                          onClick={() => batchUploadRef.current?.click()}
                        >
                          + Add More
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          style={{ fontSize: 11.5, padding: '5px 10px' }}
                          onClick={() => {
                            setBatchQueue([]);
                            setBatchStatusMsg('');
                          }}
                        >
                          Clear Queue
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ghost"
                        style={{
                          fontSize: 12,
                          padding: '6px 12px',
                          borderColor: '#d94848',
                          color: '#c92a2a',
                        }}
                        onClick={() => {
                          batchCancelRef.current = true;
                          setBatchStatusMsg('Stopping after current file finishes...');
                        }}
                      >
                        Stop After Current
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick global Part / Strip Examiner bulk toggles */}
                {!batchRunning && batchQueue.some((q) => q.status === 'pending') && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                    <span className="muted">Set all pending:</span>
                    {(['part1', 'part2', 'part3', 'full_test'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        className="ghost"
                        style={{ fontSize: 11, padding: '2px 7px' }}
                        onClick={() =>
                          setBatchQueue((prev) =>
                            prev.map((q) =>
                              q.status === 'pending'
                                ? { ...q, part: p, stripExaminer: p === 'part2' ? false : q.stripExaminer }
                                : q
                            )
                          )
                        }
                      >
                        All {p === 'full_test' ? 'FULL' : p.toUpperCase()}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11, padding: '2px 7px' }}
                      onClick={() =>
                        setBatchQueue((prev) =>
                          prev.map((q) =>
                            q.status === 'pending' && q.part !== 'part2'
                              ? { ...q, stripExaminer: true }
                              : q
                          )
                        )
                      }
                    >
                      Strip Examiner: ON
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 11, padding: '2px 7px' }}
                      onClick={() =>
                        setBatchQueue((prev) =>
                          prev.map((q) => (q.status === 'pending' ? { ...q, stripExaminer: false } : q))
                        )
                      }
                    >
                      Strip Examiner: OFF
                    </button>
                  </div>
                )}

                <div style={{ maxHeight: 280, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-soft)', textAlign: 'left' }}>
                        <th style={{ padding: '6px 8px' }}>#</th>
                        <th style={{ padding: '6px 8px' }}>Audio File</th>
                        <th style={{ padding: '6px 8px' }}>Part</th>
                        <th style={{ padding: '6px 8px' }}>Official Label / Band</th>
                        <th style={{ padding: '6px 8px' }}>Strip Exam.</th>
                        <th style={{ padding: '6px 8px' }}>Status / Result</th>
                        <th style={{ padding: '6px 6px' }} />
                      </tr>
                    </thead>
                    <tbody>
                      {batchQueue.map((item, idx) => (
                        <tr key={item.id} style={{ borderTop: '1px solid var(--border)' }}>
                          <td style={{ padding: '5px 8px', color: 'var(--muted)' }}>{idx + 1}</td>
                          <td
                            style={{
                              padding: '5px 8px',
                              maxWidth: 180,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              fontWeight: 600,
                            }}
                            title={item.file.name}
                          >
                            {item.file.name}
                          </td>
                          <td style={{ padding: '5px 8px' }}>
                            <select
                              value={item.part}
                              disabled={batchRunning || item.status === 'done'}
                              onChange={(e) => {
                                const np = e.target.value as 'part1' | 'part2' | 'part3' | 'full_test';
                                setBatchQueue((prev) =>
                                  prev.map((q) =>
                                    q.id === item.id
                                      ? { ...q, part: np, stripExaminer: np === 'part2' ? false : q.stripExaminer }
                                      : q
                                  )
                                );
                              }}
                              style={{ fontSize: 11.5, padding: '2px 4px', borderRadius: 5 }}
                            >
                              <option value="part1">P1</option>
                              <option value="part2">P2</option>
                              <option value="part3">P3</option>
                              <option value="full_test">FULL</option>
                            </select>
                          </td>
                          <td style={{ padding: '5px 8px' }}>
                            <input
                              type="text"
                              value={item.officialBandLabel}
                              disabled={batchRunning || item.status === 'done'}
                              placeholder="e.g. 7.0 Gabriel"
                              onChange={(e) => {
                                const val = e.target.value;
                                setBatchQueue((prev) =>
                                  prev.map((q) => (q.id === item.id ? { ...q, officialBandLabel: val } : q))
                                );
                              }}
                              style={{ fontSize: 11.5, padding: '2px 6px', width: 120, borderRadius: 5 }}
                            />
                          </td>
                          <td style={{ padding: '5px 8px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={item.stripExaminer}
                              disabled={batchRunning || item.status === 'done' || item.part === 'part2'}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setBatchQueue((prev) =>
                                  prev.map((q) => (q.id === item.id ? { ...q, stripExaminer: checked } : q))
                                );
                              }}
                            />
                          </td>
                          <td style={{ padding: '5px 8px' }}>
                            {item.status === 'pending' && <span className="muted">Pending</span>}
                            {item.status === 'running' && (
                              <span className="pill" style={{ fontSize: 11 }}>
                                Grading...
                              </span>
                            )}
                            {item.status === 'done' && (
                              <span className="pill pill-green" style={{ fontSize: 11 }}>
                                Band {item.overallBand?.toFixed(1)} (
                                {item.criteria
                                  ? `${item.criteria.FC}/${item.criteria.LR}/${item.criteria.GRA}/${item.criteria.P}`
                                  : ''}
                                )
                              </span>
                            )}
                            {item.status === 'error' && (
                              <span style={{ color: '#c92a2a', fontSize: 11 }} title={item.error}>
                                Error: {(item.error || '').slice(0, 48)}
                              </span>
                            )}
                          </td>
                          <td style={{ padding: '5px 6px' }}>
                            {!batchRunning && (
                              <button
                                type="button"
                                className="ghost"
                                style={{ fontSize: 11, padding: '1px 6px' }}
                                title="Remove from queue"
                                onClick={() => setBatchQueue((prev) => prev.filter((q) => q.id !== item.id))}
                              >
                                ×
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {spAudioName && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Active audio file: <strong>{spAudioName}</strong> (auto-saved to Performance Bank when graded)
                </div>
                {spAudioAnalysis &&
                  spAudioBlob &&
                  spAnalyzedAudioKey ===
                    `${spAudioName || 'rec'}:${spAudioBlob.size}:${spPart}:${speechEngine}:${accentTarget}:${stripExaminerVoice}:${swapSpeakerCluster}` && (
                    <span className="pill pill-green" style={{ fontSize: 11 }}>
                      GPU/Acoustic Result Cached (Retry skips GPU — $0 extra cost)
                    </span>
                  )}
              </div>
            )}

            {spInterim && (
              <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
                Hearing: {spInterim}...
              </div>
            )}

            <textarea
              rows={4}
              value={spTranscript}
              onChange={(e) => setSpTranscript(e.target.value)}
              placeholder="Live transcript appears here as you speak (or paste a transcript to test the Examiner)..."
              style={{
                width: '100%',
                borderStyle: 'dashed',
                borderColor: 'var(--lab-accent-dash)',
                lineHeight: 1.6,
              }}
            />
              </>
            )}

            {spJob && (
              <BearProgressBar
                kind="speaking"
                progress={spJob.progress}
                label={spJob.label}
                done={spJob.done}
              />
            )}

            <div className="row-between">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setSpTranscript('');
                  setSpAudioBlob(null);
                  setSpAudioName(null);
                  setFtTranscripts({ part1: '', part2: '', part3: '' });
                  setFtAudioBlobs({ part1: null, part2: null, part3: null });
                  setFtAudioNames({ part1: null, part2: null, part3: null });
                  setSpGradeResult(null);
                  setSpAudioAnalysis(null);
                  setSpAnalyzedAudioKey(null);
                }}
              >
                <RotateCcw size={14} />
                Clear
              </button>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {spPart !== 'full_test' && spAudioBlob && (
                  <button
                    type="button"
                    className="ghost"
                    disabled={Boolean(spJob && !spJob.done)}
                    onClick={handlePreviewGpuOnly}
                    title="Run Modal GPU + 2-Speaker Cutter only ($0 LLM cost) so you can listen to the extracted Candidate audio first"
                  >
                    <Activity size={14} />
                    1. Extract &amp; Preview Audio ($0 LLM)
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={
                    (spPart === 'full_test'
                      ? !ftAudioBlobs.part1 &&
                        !ftAudioBlobs.part2 &&
                        !ftAudioBlobs.part3 &&
                        !ftTranscripts.part1.trim() &&
                        !ftTranscripts.part2.trim() &&
                        !ftTranscripts.part3.trim()
                      : !spTranscript.trim() && !spAudioBlob) || Boolean(spJob && !spJob.done)
                  }
                  onClick={handleGradeSpeakingB}
                >
                  <Award size={15} />
                  {spPart === 'full_test' ? 'Grade Full 3-Part Test (Note ii)' : '2. Grade with IELTS Examiner'}
                </button>
              </div>
            </div>
          </section>

          {/* Show completed Acoustic Report + Playable Candidate-Only Audio Preview immediately ($0 LLM verify step!) */}
          {!spGradeResult && spAudioAnalysis && (
            <section className="lab-dnd-card stack-md">
              <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="pill pill-green" style={{ fontSize: 12 }}>
                  Acoustic Analysis Ready &amp; Cached — verify below, then click &ldquo;2. Grade with IELTS Examiner&rdquo; ($0 extra GPU)
                </span>
              </div>
              {spAudioAnalysis.diarizationSummary?.enabled && (
                <div className="lab-dnd-row stack-xs" style={{ fontSize: 12.5, background: '#FAF8F5' }}>
                  <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill pill-green" style={{ fontSize: 11.5 }}>
                        Neural 2-Speaker Filter
                      </span>
                      <span>
                        Kept <strong>{spAudioAnalysis.diarizationSummary.candidate_segments}</strong> Candidate turns, removed{' '}
                        <strong>{spAudioAnalysis.diarizationSummary.examiner_segments_removed}</strong> Examiner turns
                        {spAudioAnalysis.diarizationSummary.swapped ? ' (Swapped)' : ''}.
                      </span>
                    </div>
                    {spAudioAnalysis.candidateAudioMp3B64 && (
                      <audio
                        controls
                        src={`data:audio/mp3;base64,${spAudioAnalysis.candidateAudioMp3B64}`}
                        style={{ height: 34, maxWidth: 280 }}
                      />
                    )}
                  </div>
                  {spAudioAnalysis.diarizationSummary.examiner_preview.length > 0 && (
                    <div className="muted" style={{ fontSize: 12 }}>
                      Removed Examiner lines:{' '}
                      {spAudioAnalysis.diarizationSummary.examiner_preview.map((line) => `"${line}"`).join(' | ')}
                    </div>
                  )}
                </div>
              )}
              <AzurePronunciationPanel analysis={spAudioAnalysis} />
            </section>
          )}

          {/* Speaking Examiner Results Card */}
          {spGradeResult && spGradeResult.qualityGate?.status === 'HOLD_FOR_REVIEW' && (
            <section className="lab-dnd-card stack-md" style={{ borderColor: 'rgba(200, 138, 46, 0.45)', background: '#FFFBF2' }}>
              <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="pill pill-gold" style={{ fontSize: 13.5, fontWeight: 700 }}>
                  Quality Check in Progress (Score Held)
                </span>
                <span className="muted" style={{ fontSize: 12 }}>
                  Flags: {(spGradeResult.qualityGate.reasons || []).join(', ') || 'REVIEW_REQUIRED'}
                </span>
              </div>
              <p style={{ fontSize: 14.5, lineHeight: 1.55, margin: 0 }}>
                {spGradeResult.qualityGate.student_message}
              </p>
            </section>
          )}
          {spGradeResult && spGradeResult.qualityGate?.status !== 'HOLD_FOR_REVIEW' && (
            <section className="lab-dnd-card stack-md">
              <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: 10 }}>
                  <span
                    className="lab-tag-pill"
                    style={{ fontSize: 16, padding: '6px 16px' }}
                  >
                    Overall Band {(spGradeResult.audited.overall_band ?? 0).toFixed(1)}
                  </span>
                  {spGradeResult.audited.borderline_flag && (
                    <span className="pill pill-gold" style={{ fontSize: 11.5 }}>
                      Borderline (.25/.75 rounded down per official IELTS rule)
                    </span>
                  )}
                </div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span
                    className={`pill ${spGradeResult.audioAttached ? 'pill-green' : ''}`}
                    style={{ fontSize: 11.5 }}
                    title={spGradeResult.audioAttachNote || 'Multimodal raw audio sent to Gemini alongside telemetry'}
                  >
                    {spGradeResult.audioAttached
                      ? 'Gemini Native Audio Attached'
                      : 'Text + Telemetry Only'}
                  </span>
                  {spAudioAnalysis && (
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      {spAudioAnalysis.provider === 'custom_gpu'
                        ? 'Custom GPU (Whisper + Praat + GOP)'
                        : spAudioAnalysis.provider === 'azure_speech'
                          ? 'Azure F0 + YIN Pitch'
                          : 'Web Speech + YIN Pitch'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    style={{ fontSize: 12, padding: '5px 10px' }}
                    onClick={() => {
                      const saved = sessions.find((s) => s.session_id === spGradeResult.sessionId);
                      triggerJsonDownload(
                        saved || spGradeResult,
                        `${spGradeResult.sessionId}.json`
                      );
                    }}
                  >
                    <Download size={13} />
                    Download Session JSON
                  </button>
                </div>
              </div>

              {/* 4 Criterion Grid (Clearly attributed to Gemini + Band Gate Engine) */}
              <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
                  IELTS Speaking Criteria — Graded by Gemini ({spGradeResult.modelUsed}) + JS Band Gates
                </span>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  Transcript sent:{' '}
                  <strong>
                    {spGradeResult.transcriptSource === 'custom_gpu'
                      ? 'Whisper v3-turbo (Custom GPU)'
                      : spGradeResult.transcriptSource === 'azure_stt'
                        ? 'Azure Neural STT'
                        : 'Web Speech / Typed'}
                  </strong>
                </span>
              </div>
              <div className="grid-2" style={{ gap: 10 }}>
                {(['FC', 'LR', 'GRA', 'P'] as const).map((k) => (
                  <div key={k} className="lab-dnd-row stack-xs" style={{ lineHeight: 1.5 }}>
                    <div className="row-between">
                      <strong>{k}</strong>
                      <span className="lab-tag-pill">Band {spGradeResult.audited.criteria[k]}</span>
                    </div>
                    <p className="muted" style={{ fontSize: 13 }}>
                      {spGradeResult.rationale[k]}
                    </p>
                  </div>
                ))}
              </div>

                {spAudioAnalysis?.diarizationSummary?.enabled && (
                  <div className="lab-dnd-row stack-xs" style={{ fontSize: 12.5, background: '#FAF8F5' }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill pill-green" style={{ fontSize: 11.5 }}>
                        2-Speaker Filter Active
                      </span>
                      <span>
                        Kept <strong>{spAudioAnalysis.diarizationSummary.candidate_segments}</strong> Candidate turns, removed{' '}
                        <strong>{spAudioAnalysis.diarizationSummary.examiner_segments_removed}</strong> Examiner turns
                        {spAudioAnalysis.diarizationSummary.swapped ? ' (Swapped A ↔ B)' : ''}.
                      </span>
                    </div>
                    {spAudioAnalysis.diarizationSummary.examiner_preview.length > 0 && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        Removed examiner lines preview:{' '}
                        {spAudioAnalysis.diarizationSummary.examiner_preview.map((line) => `"${line}"`).join(' | ')}
                      </div>
                    )}
                  </div>
                )}

                {spAudioAnalysis?.notice && (
                  <div className="pill pill-gold" style={{ fontSize: 12, width: 'fit-content' }}>
                    {spAudioAnalysis.notice}
                  </div>
                )}

                {/* Full Azure Pronunciation & Prosody + Pure-JS YIN Pitch Breakdown */}
                <AzurePronunciationPanel
                  analysis={spAudioAnalysis}
                  suppressHflCards={Boolean(
                    spGradeResult.suppressHflPhonemeCards ||
                      (spGradeResult.audited.criteria.P ?? 0) >= 7
                  )}
                />

              {/* Wave 1 Deterministic Text & Lexical Telemetry Strip */}
              {spGradeResult.textTelemetry && (
                <div className="lab-dnd-row stack-xs">
                  <span className="eyebrow" style={{ fontSize: 10 }}>
                    Wave 1 Lexical, Fluency &amp; Spoken Telemetry (Pure JS)
                  </span>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      K1 {spGradeResult.textTelemetry.lexical_profile.k1_pct}%
                    </span>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      K2 {spGradeResult.textTelemetry.lexical_profile.k2_pct}%
                    </span>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      AWL {spGradeResult.textTelemetry.lexical_profile.awl_pct}%
                    </span>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      Off-List {spGradeResult.textTelemetry.lexical_profile.off_list_pct}%
                    </span>
                    {spGradeResult.textTelemetry.lexical_profile.mtld_diversity !== null && (
                      <span className="pill" style={{ fontSize: 11.5 }}>
                        MTLD {spGradeResult.textTelemetry.lexical_profile.mtld_diversity}
                      </span>
                    )}
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      Content Types {spGradeResult.textTelemetry.lexical_profile.content_word_types}
                    </span>
                    {spGradeResult.textTelemetry.fluency_text_signals.pruned_sr_syll_per_min !== null && (
                      <span className="pill" style={{ fontSize: 11.5 }}>
                        Pruned SR {spGradeResult.textTelemetry.fluency_text_signals.pruned_sr_syll_per_min} syll/min
                      </span>
                    )}
                    {spGradeResult.textTelemetry.fluency_text_signals.turn_sustainability_ratio_p2 !== null && (
                      <span className="pill" style={{ fontSize: 11.5 }}>
                        P2 Sustainability {Math.round(spGradeResult.textTelemetry.fluency_text_signals.turn_sustainability_ratio_p2 * 100)}%
                      </span>
                    )}
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      Filled Pauses {spGradeResult.textTelemetry.fluency_text_signals.filled_pause_mid_clause} mid /{' '}
                      {spGradeResult.textTelemetry.fluency_text_signals.filled_pause_end_clause} end
                    </span>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      Modals {spGradeResult.textTelemetry.grammar_and_spoken_signals.modal_epistemic_count}
                    </span>
                    <span className="pill" style={{ fontSize: 11.5 }}>
                      Contractions {spGradeResult.textTelemetry.grammar_and_spoken_signals.spoken_contractions_count}
                    </span>
                    {spAudioAnalysis?.speakingTelemetry?.prominence_metrics && (
                      <span
                        className={`pill ${
                          spAudioAnalysis.speakingTelemetry.prominence_metrics.flat_overstressing_flag
                            ? 'pill-gold'
                            : ''
                        }`}
                        style={{ fontSize: 11.5 }}
                      >
                        Prominence {spAudioAnalysis.speakingTelemetry.prominence_metrics.prominence_pace_per_min}/min (
                        {Math.round(spAudioAnalysis.speakingTelemetry.prominence_metrics.prominence_space_ratio * 100)}% space)
                      </span>
                    )}
                    {spGradeResult.textTelemetry.l1_code_switching.non_ascii_token_count > 0 && (
                      <span className="pill pill-rose" style={{ fontSize: 11.5 }}>
                        L1 Tokens: {spGradeResult.textTelemetry.l1_code_switching.examples.join(', ')}
                      </span>
                    )}
                    {(() => {
                      const delta = (spGradeResult.telemetrySentToGemini as { complexity_disfluency_delta?: { mid_clause_pause_ratio_delta: number; mlr_drop_syllables: number } | null })?.complexity_disfluency_delta;
                      if (!delta) return null;
                      return (
                        <span className="pill pill-gold" style={{ fontSize: 11.5 }}>
                          FC.1.3.3 P3-P1 Delta: {delta.mid_clause_pause_ratio_delta >= 0 ? '+' : ''}
                          {delta.mid_clause_pause_ratio_delta} mid-pause / MLR drop {delta.mlr_drop_syllables}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Wave 3 Smart Teacher-in-the-Loop Review Flags */}
              {spGradeResult.teacherReviewFlags.length > 0 && (
                <div className="lab-dnd-row stack-xs" style={{ borderColor: 'rgba(180,120,40,0.28)' }}>
                  <span className="eyebrow" style={{ fontSize: 10, color: '#7a5216' }}>
                    Teacher Check Recommended (5-Second Human Ear Clips)
                  </span>
                  {spGradeResult.teacherReviewFlags.map((flag, idx) => (
                    <div key={idx} style={{ fontSize: 13, lineHeight: 1.5 }}>
                      <span className="pill pill-gold" style={{ fontSize: 11, marginRight: 6 }}>
                        {flag.metric_id}
                      </span>
                      {flag.timestamp_hint && (
                        <span className="muted" style={{ fontSize: 12, marginRight: 6 }}>
                          [{flag.timestamp_hint}]
                        </span>
                      )}
                      {flag.quote && <strong>&ldquo;{flag.quote}&rdquo; </strong>}
                      <span>{flag.reason}</span>
                    </div>
                  ))}
                </div>
              )}

              {spGradeResult.audited.gates_applied.length > 0 && (
                <div className="stack-xs">
                  <span className="eyebrow" style={{ fontSize: 10 }}>
                    Deterministic Band Gates Applied
                  </span>
                  {spGradeResult.audited.gates_applied.map((g, i) => (
                    <div key={i} className="pill pill-gold" style={{ fontSize: 12, width: 'fit-content' }}>
                      {g}
                    </div>
                  ))}
                </div>
              )}

              {spGradeResult.upgraded_model_snippet && (
                <div className="lab-dnd-row stack-xs" style={{ lineHeight: 1.55 }}>
                  <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
                    Band 8.5+ Natural Echo (Your Idea)
                  </span>
                  <p style={{ fontSize: 14 }}>{spGradeResult.upgraded_model_snippet}</p>
                </div>
              )}

              <DualLayerMistakePanel mistakes={spGradeResult.mistakes} prefs={prefs} />

              {/* Full Raw Audit Inspector ("See Literally Everything") */}
              <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 12 }}>
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 12.5, fontWeight: 600 }}
                  onClick={() => setShowSpInspector((v) => !v)}
                >
                  {showSpInspector ? 'Hide' : 'Show'} Full Raw Audit Inspector (Who Did What + Raw JSON)
                </button>
                {showSpInspector && (
                  <div className="stack-sm" style={{ marginTop: 10 }}>
                    <div className="lab-dnd-row stack-xs" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
                      <strong>Pipeline Attribution (Who Did What)</strong>
                      <div>1. <strong>Transcript ({spGradeResult.transcriptSource === 'custom_gpu' ? 'Whisper v3-turbo' : spGradeResult.transcriptSource === 'azure_stt' ? 'Azure Neural STT' : 'Web Speech / Typed'})</strong>: {spGradeResult.transcriptUsed}</div>
                      <div>2. <strong>Audio Scoring</strong>: {spAudioAnalysis?.provider === 'custom_gpu' ? `Custom GPU Modal (${spAudioAnalysis.regionUsed})` : spAudioAnalysis?.provider === 'azure_speech' ? `Azure Speech F0 (${spAudioAnalysis.regionUsed}, ${spAudioAnalysis.rawAzureSegments?.length || 1} chunks)` : 'Web Speech fallback (no Azure/GPU)'}</div>
                      <div>3. <strong>Pitch &amp; Intonation</strong>: {spAudioAnalysis?.provider === 'custom_gpu' ? 'Praat Parselmouth (median F0, P05-P95 semitones, Brazil tone endings, stress-timing, SNR)' : 'Pure-JS YIN FFT/CMND extractor (16 kHz local WAV)'}</div>
                      <div>4. <strong>Band Scores &amp; Rationale</strong>: Gemini (`{spGradeResult.modelUsed}`) → audited by JS `applySpeakingBandGates()`</div>
                    </div>
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                        Raw Gemini JSON Output (Before Band Gates)
                      </summary>
                      <pre style={{ fontSize: 11.5, overflow: 'auto', maxHeight: 280, background: '#FAF8F5', padding: 10, borderRadius: 10, marginTop: 6 }}>
                        {JSON.stringify(spGradeResult.rawGeminiOutput, null, 2)}
                      </pre>
                    </details>
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                        Exact Telemetry JSON Sent to Gemini
                      </summary>
                      <pre style={{ fontSize: 11.5, overflow: 'auto', maxHeight: 280, background: '#FAF8F5', padding: 10, borderRadius: 10, marginTop: 6 }}>
                        {JSON.stringify(spGradeResult.telemetrySentToGemini, null, 2)}
                      </pre>
                    </details>
                    {spAudioAnalysis?.rawAzureSegments && (
                      <details>
                        <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                          Raw Azure REST Response ({spAudioAnalysis.rawAzureSegments.length} chunk{spAudioAnalysis.rawAzureSegments.length === 1 ? '' : 's'})
                        </summary>
                        <pre style={{ fontSize: 11.5, overflow: 'auto', maxHeight: 280, background: '#FAF8F5', padding: 10, borderRadius: 10, marginTop: 6 }}>
                          {JSON.stringify(spAudioAnalysis.rawAzureSegments, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 3: WRITING EXAMINER (FAMILY B + LIVE AWE TELEMETRY)
         ========================================================= */}
      {tab === 'writing_b' && (
        <div className="stack-md">
          <section className="lab-dnd-card stack-md">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div>
                <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                  Family B — IELTS Writing Examiner + Empirical AWE Telemetry
                </span>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Guards against Bolton overused linkers, boilerplate, spoken-register drift, and rewards Biber & Gray phrasal compression.
                </p>
              </div>
              <div className="segmented">
                <button type="button" className={wtType === 'task1' ? 'active' : ''} onClick={() => setWtType('task1')}>
                  Task 1 (150w+)
                </button>
                <button type="button" className={wtType === 'task2' ? 'active' : ''} onClick={() => setWtType('task2')}>
                  Task 2 (250w+)
                </button>
              </div>
            </div>

            <textarea
              rows={2}
              value={wtPrompt}
              onChange={(e) => setWtPrompt(e.target.value)}
              style={{ width: '100%', fontWeight: 600 }}
            />

            <textarea
              rows={8}
              value={wtEssay}
              onChange={(e) => setWtEssay(e.target.value)}
              placeholder="Write or paste your full essay here — deterministic AWE telemetry updates live below..."
              style={{
                width: '100%',
                borderStyle: 'dashed',
                borderColor: 'var(--lab-accent-dash)',
                lineHeight: 1.65,
              }}
            />

            {/* Live Deterministic AWE Telemetry Chips */}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className={`pill ${liveWritingTelemetry.under_length ? 'pill-gold' : 'pill-green'}`}>
                {liveWritingTelemetry.word_count} / {liveWritingTelemetry.min_word_requirement}w
              </span>
              <span className="pill">MTLD Diversity: {liveWritingTelemetry.lexical_audit.mtld_diversity}</span>
              <span
                className={`pill ${
                  liveWritingTelemetry.cohesion_audit.front_loaded_linker_count >= 3 ? 'pill-rose' : ''
                }`}
              >
                Bolton Front Linkers: {liveWritingTelemetry.cohesion_audit.front_loaded_linker_count}
              </span>
              <span
                className={`pill ${
                  liveWritingTelemetry.lexical_audit.spoken_register_drift_count > 0 ? 'pill-rose' : ''
                }`}
              >
                Spoken Drift: {liveWritingTelemetry.lexical_audit.spoken_register_drift_count}
              </span>
              <span
                className={`pill ${
                  liveWritingTelemetry.syntactic_compression_proxy.comma_splice_risk_count > 0
                    ? 'pill-rose'
                    : ''
                }`}
              >
                Comma Splice Risks: {liveWritingTelemetry.syntactic_compression_proxy.comma_splice_risk_count}
              </span>
              <span className="pill">
                Nominalization / 100w: {liveWritingTelemetry.syntactic_compression_proxy.nominalization_per_100w}
              </span>
            </div>

            {wtJob && (
              <BearProgressBar
                kind="writing"
                progress={wtJob.progress}
                label={wtJob.label}
                done={wtJob.done}
              />
            )}

            <div className="row-between">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setWtEssay('');
                  setWtGradeResult(null);
                }}
              >
                <RotateCcw size={14} />
                Clear
              </button>
              <button
                type="button"
                className="primary"
                disabled={!wtEssay.trim() || Boolean(wtJob && !wtJob.done)}
                onClick={handleGradeWritingB}
              >
                <Award size={15} />
                Grade with May 2023 Examiner
              </button>
            </div>
          </section>

          {wtGradeResult && (
            <section className="lab-dnd-card stack-md">
              <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="lab-tag-pill" style={{ fontSize: 16, padding: '6px 16px' }}>
                  Overall Band {wtGradeResult.audited.overall_band.toFixed(1)}
                </span>
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 12, padding: '5px 10px' }}
                  onClick={() => {
                    const saved = sessions.find((s) => s.session_id === wtGradeResult.sessionId);
                    triggerJsonDownload(
                      saved || wtGradeResult,
                      `${wtGradeResult.sessionId}.json`
                    );
                  }}
                >
                  <Download size={13} />
                  Download Session JSON
                </button>
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                {Object.entries(wtGradeResult.audited.criteria).map(([k, score]) => (
                  <div key={k} className="lab-dnd-row stack-xs" style={{ lineHeight: 1.5 }}>
                    <div className="row-between">
                      <strong>{k}</strong>
                      <span className="lab-tag-pill">Band {score}</span>
                    </div>
                    <p className="muted" style={{ fontSize: 13 }}>
                      {wtGradeResult.rationale[k]}
                    </p>
                  </div>
                ))}
              </div>

              {wtGradeResult.audited.gates_applied.length > 0 && (
                <div className="stack-xs">
                  <span className="eyebrow" style={{ fontSize: 10 }}>
                    Deterministic Band Gates Applied
                  </span>
                  {wtGradeResult.audited.gates_applied.map((g, i) => (
                    <div key={i} className="pill pill-gold" style={{ fontSize: 12, width: 'fit-content' }}>
                      {g}
                    </div>
                  ))}
                </div>
              )}

              <DualLayerMistakePanel mistakes={wtGradeResult.mistakes} prefs={prefs} />

              <div style={{ borderTop: '1px solid var(--divider)', paddingTop: 12 }}>
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: 12.5, fontWeight: 600 }}
                  onClick={() => setShowWtInspector((v) => !v)}
                >
                  {showWtInspector ? 'Hide' : 'Show'} Full Raw Audit Inspector (Gemini `{wtGradeResult.modelUsed}` + AWE Telemetry JSON)
                </button>
                {showWtInspector && (
                  <div className="stack-sm" style={{ marginTop: 10 }}>
                    <details open>
                      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                        Raw Gemini JSON Output (Before Band Gates)
                      </summary>
                      <pre style={{ fontSize: 11.5, overflow: 'auto', maxHeight: 280, background: '#FAF8F5', padding: 10, borderRadius: 10, marginTop: 6 }}>
                        {JSON.stringify(wtGradeResult.rawGeminiOutput, null, 2)}
                      </pre>
                    </details>
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>
                        Exact AWE Telemetry JSON Sent to Gemini
                      </summary>
                      <pre style={{ fontSize: 11.5, overflow: 'auto', maxHeight: 280, background: '#FAF8F5', padding: 10, borderRadius: 10, marginTop: 6 }}>
                        {JSON.stringify(wtGradeResult.telemetrySentToGemini, null, 2)}
                      </pre>
                    </details>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* =========================================================
          TAB 4: PERFORMANCE BANK & 100% PAST-MISTAKE INVENTORY
         ========================================================= */}
      {tab === 'bank' && (
        <div className="stack-lg">
          {/* Layer 3: Teacher Review Queue (Held Edge-Case Sessions) */}
          {(() => {
            const heldSessions = sessions.filter(
              (s) => s.quality_gate?.status === 'HOLD_FOR_REVIEW' && !s.quality_gate?.resolved_action
            );
            if (heldSessions.length === 0) return null;
            return (
              <section className="lab-dnd-card stack-md" style={{ borderColor: '#f0c3ce' }}>
                <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <span className="eyebrow" style={{ color: '#9c2d50' }}>
                      Teacher Review Queue ({heldSessions.length} held)
                    </span>
                    <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                      Auto-held by Layer 2 Quality Gate so students never receive an unreliable score.
                    </p>
                  </div>
                </div>
                <div className="stack-sm">
                  {heldSessions.map((hs) => (
                    <div key={hs.session_id} className="lab-dnd-row stack-xs">
                      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="lab-tag-pink">{hs.module}</span>
                          <strong style={{ fontSize: 13.5 }}>{hs.question.slice(0, 70)}</strong>
                          {(hs.quality_gate?.reasons || []).map((r) => (
                            <span key={r} className="pill pill-rose" style={{ fontSize: 11 }}>
                              {r}
                            </span>
                          ))}
                          {hs.overall_band !== undefined && (
                            <span className="lab-tag-neutral">
                              Held Band {hs.overall_band.toFixed(1)}
                            </span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="lab-btn jades sm"
                            onClick={() => {
                              setSessions(resolveSessionQualityGate(hs.session_id, 'published'));
                              showToast('Verified & published to student');
                            }}
                          >
                            Verify & Publish
                          </button>
                          <button
                            type="button"
                            className="lab-btn-quiet"
                            style={{ padding: '6px 12px', fontSize: 12 }}
                            onClick={() => {
                              setSessions(resolveSessionQualityGate(hs.session_id, 'retake_unlocked'));
                              showToast('Free retake unlocked');
                            }}
                          >
                            Unlock Free Retake
                          </button>
                          <button
                            type="button"
                            className="lab-btn-quiet"
                            style={{ padding: '6px 12px', fontSize: 12 }}
                            onClick={async () => {
                              const blob = await loadSessionAudioBlob(hs.session_id);
                              setSpPrompt(hs.question);
                              setSpTranscript(hs.transcript_or_essay);
                              if (blob) {
                                setSpAudioBlob(blob);
                              }
                              setSessions(resolveSessionQualityGate(hs.session_id, 'rerun'));
                              setTab('speaking_b');
                              showToast('Loaded held session into Speaking Mock to rerun');
                            }}
                          >
                            Load to Rerun
                          </button>
                        </div>
                      </div>
                      <p className="muted" style={{ fontSize: 12.5 }}>
                        {hs.transcript_or_essay.slice(0, 180)}
                        {hs.transcript_or_essay.length > 180 ? '...' : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          <section className="lab-dnd-card stack-md">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div>
                <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                  Permanent Performance Bank ({sessions.length} sessions)
                </span>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Immutable history of all IELTS Speaking & Writing evaluations for longitudinal Gemini coaching.
                </p>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="ghost"
                  disabled={sessions.length === 0}
                  onClick={() =>
                    triggerJsonDownload(
                      {
                        exported_at: new Date().toISOString(),
                        session_count: sessions.length,
                        sessions,
                        past_mistakes: pastMistakes,
                      },
                      `mandy_2027_performance_bank_${new Date().toISOString().slice(0, 10)}.json`
                    )
                  }
                >
                  <Download size={14} />
                  Export All JSON
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={(sessions.length === 0 && pastMistakes.length === 0) || Boolean(diagJob && !diagJob.done)}
                  onClick={handleLongitudinalDiagnostic}
                >
                  <TrendingUp size={15} />
                  Run Longitudinal Diagnostic
                </button>
              </div>
            </div>

            {diagJob && (
              <BearProgressBar
                kind="speaking"
                progress={diagJob.progress}
                label={diagJob.label}
                done={diagJob.done}
              />
            )}

            {longitudinalReport && (
              <div className="lab-dnd-row stack-sm" style={{ borderColor: 'var(--lab-accent-border)' }}>
                <strong style={{ fontSize: 15 }}>Longitudinal Coaching Report</strong>
                <p style={{ fontSize: 14, lineHeight: 1.55 }}>{longitudinalReport.score_trends}</p>
                {longitudinalReport.top_pronunciation_habits?.length > 0 && (
                  <div className="stack-xs">
                    <span className="eyebrow" style={{ fontSize: 10 }}>
                      Top Pronunciation Habits
                    </span>
                    {longitudinalReport.top_pronunciation_habits.map((h, i) => (
                      <div key={i} style={{ fontSize: 13.5 }}>• {h}</div>
                    ))}
                  </div>
                )}
                {longitudinalReport.top_grammar_and_collocation_habits?.length > 0 && (
                  <div className="stack-xs">
                    <span className="eyebrow" style={{ fontSize: 10 }}>
                      Top Grammar & Collocation Patterns
                    </span>
                    {longitudinalReport.top_grammar_and_collocation_habits.map((h, i) => (
                      <div key={i} style={{ fontSize: 13.5 }}>• {h}</div>
                    ))}
                  </div>
                )}
                {longitudinalReport.seven_day_micro_plan?.length > 0 && (
                  <div className="stack-xs">
                    <span className="eyebrow" style={{ fontSize: 10, color: 'var(--lab-accent-ink)' }}>
                      Next 7-Day Micro-Plan
                    </span>
                    {longitudinalReport.seven_day_micro_plan.map((step, i) => (
                      <div key={i} style={{ fontSize: 13.5, fontWeight: 500 }}>
                        {i + 1}. {step}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {sessions.length === 0 ? (
              <p className="muted" style={{ fontSize: 13.5 }}>
                No graded sessions saved yet. Run a Speaking or Writing Examiner session to populate your bank.
              </p>
            ) : (
              <div className="stack-xs">
                {sessions.map((s) => (
                  <SessionArchiveCard
                    key={s.session_id}
                    session={s}
                    onOfficialBandChange={(sid, label) => {
                      setSessions(updateSessionOfficialLabel(sid, label));
                      showToast(label.trim() ? `Tagged Official Band: ${label.trim()}` : 'Cleared Official Band tag');
                    }}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 100% Past-Mistake Inventory */}
          <section className="lab-dnd-card stack-md">
            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div>
                <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
                  100% Past-Mistake Inventory ({pastMistakes.length} logged)
                </span>
                <p className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  Every detected error is stored here permanently regardless of your screen display cap.
                </p>
              </div>
              <div className="segmented">
                <button type="button" className={mistakeFilter === 'all' ? 'active' : ''} onClick={() => setMistakeFilter('all')}>
                  All
                </button>
                <button type="button" className={mistakeFilter === 'speaking' ? 'active' : ''} onClick={() => setMistakeFilter('speaking')}>
                  Speaking
                </button>
                <button type="button" className={mistakeFilter === 'writing' ? 'active' : ''} onClick={() => setMistakeFilter('writing')}>
                  Writing
                </button>
              </div>
            </div>

            {filteredMistakes.length === 0 ? (
              <p className="muted" style={{ fontSize: 13.5 }}>
                No mistakes logged in this filter yet.
              </p>
            ) : (
              <div className="stack-xs">
                {filteredMistakes.slice(0, 40).map((m) => (
                  <div key={m.id} className="lab-dnd-row stack-xs" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
                    <div className="row-between" style={{ gap: 6 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="lab-tag-pill">{m.module}</span>
                        {m.criterion && <span className="pill" style={{ fontSize: 11 }}>{m.criterion}</span>}
                        <span className="pill" style={{ fontSize: 11 }}>{m.error_type}</span>
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>
                        Severity {m.severity_rank}/10
                      </span>
                    </div>
                    <div>
                      <span style={{ textDecoration: 'line-through', opacity: 0.65 }}>{m.quote}</span>
                      <span style={{ margin: '0 6px' }}>→</span>
                      <strong style={{ color: 'var(--lab-accent-ink)' }}>{m.correction}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{m.why}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
