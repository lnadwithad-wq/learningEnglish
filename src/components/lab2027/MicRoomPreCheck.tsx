/**
 * MicRoomPreCheck.tsx
 *
 * Layer 1: 5-Second Mic & Room Pre-Check ($0 API cost, 100% browser Web Audio API)
 *  - Step 1 (2.0s): Stay quiet -> measures room noise floor RMS
 *  - Step 2 (3.5s): Read 1 short test sentence -> measures speech RMS, SNR (dB), clipping %, and blob encoding
 *  - Pass: SNR >= 18 dB, blob >= 1 KB, clear volume, low clipping
 *  - Warn/Block: SNR < 15 dB, silent mic, or heavy clipping -> allows re-test or explicit override checkbox
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Mic, RotateCcw } from 'lucide-react';

export interface MicPreCheckResult {
  passed: boolean;
  status: 'pass' | 'warn' | 'fail';
  snrDb: number;
  speechRms: number;
  noiseRms: number;
  clipPct: number;
  blobBytes: number;
  message: string;
}

interface MicRoomPreCheckProps {
  onStatusChange?: (ready: boolean, result: MicPreCheckResult | null) => void;
}

const TEST_SENTENCE = 'I enjoy practicing English every day in a quiet room.';

export function MicRoomPreCheck({ onStatusChange }: MicRoomPreCheckProps) {
  const [phase, setPhase] = useState<'idle' | 'quiet' | 'speak' | 'done'>('idle');
  const [countdown, setCountdown] = useState(0);
  const [result, setResult] = useState<MicPreCheckResult | null>(null);
  const [overrideChecked, setOverrideChecked] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const timersRef = useRef<number[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const cleanup = () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
  };

  useEffect(() => cleanup, []);

  const runPreCheck = async () => {
    cleanup();
    setErrMsg(null);
    setResult(null);
    setOverrideChecked(false);
    onStatusChange?.(false, null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setErrMsg('Microphone access denied or no microphone detected. Check browser permissions.');
      return;
    }
    streamRef.current = stream;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    ctxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);

    const recorder = new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.start();

    const buf = new Float32Array(analyser.fftSize);
    const noiseSamples: number[] = [];
    const speechSamples: number[] = [];
    let totalFrames = 0;
    let clippedFrames = 0;
    let currentStage: 'quiet' | 'speak' = 'quiet';

    const sampleInterval = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i]);
        sumSq += buf[i] * buf[i];
        if (v > peak) peak = v;
      }
      const rms = Math.sqrt(sumSq / buf.length);
      if (currentStage === 'quiet') {
        noiseSamples.push(rms);
      } else {
        speechSamples.push(rms);
        totalFrames++;
        if (peak >= 0.98) clippedFrames++;
      }
    }, 60);
    timersRef.current.push(sampleInterval);

    // Phase 1: 2 seconds quiet
    setPhase('quiet');
    setCountdown(2);
    timersRef.current.push(window.setTimeout(() => setCountdown(1), 1000));

    // Phase 2: 3.5 seconds reading test sentence
    timersRef.current.push(
      window.setTimeout(() => {
        currentStage = 'speak';
        setPhase('speak');
        setCountdown(4);
      }, 2000)
    );
    timersRef.current.push(window.setTimeout(() => setCountdown(3), 2900));
    timersRef.current.push(window.setTimeout(() => setCountdown(2), 3800));
    timersRef.current.push(window.setTimeout(() => setCountdown(1), 4700));

    // Finish at 5.5s
    timersRef.current.push(
      window.setTimeout(() => {
        window.clearInterval(sampleInterval);
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const blobBytes = blob.size;
          const noiseRms =
            noiseSamples.length > 0
              ? noiseSamples.reduce((a, b) => a + b, 0) / noiseSamples.length
              : 0.001;
          // Use top-half RMS frames during speech so pauses between words don't drag SNR down
          const sortedSp = [...speechSamples].sort((a, b) => b - a);
          const topHalf = sortedSp.slice(0, Math.max(1, Math.floor(sortedSp.length * 0.55)));
          const speechRms = topHalf.reduce((a, b) => a + b, 0) / topHalf.length;
          const snrDb =
            noiseRms > 1e-6
              ? Math.round(20 * Math.log10(Math.max(speechRms, 1e-6) / noiseRms) * 10) / 10
              : 30;
          const clipPct =
            totalFrames > 0 ? Math.round((clippedFrames / totalFrames) * 1000) / 10 : 0;

          let status: 'pass' | 'warn' | 'fail' = 'pass';
          let message = 'Audio check passed! Ready to start.';

          if (blobBytes < 1024 || speechRms < 0.008) {
            status = 'fail';
            message =
              'Your mic looks muted or too quiet. Please switch microphones or move closer before starting.';
          } else if (snrDb < 15) {
            status = 'fail';
            message =
              'Your room is too noisy for reliable Pronunciation and Fluency scores. Please move to a quieter space or use headphones.';
          } else if (clipPct >= 8) {
            status = 'warn';
            message =
              'Your mic volume is peaking/distorting slightly. Try moving the mic slightly farther from your mouth.';
          } else if (snrDb < 18) {
            status = 'warn';
            message =
              'Background noise is borderline (15-18 dB). A quieter spot will give even cleaner Pronunciation feedback.';
          }

          const resObj: MicPreCheckResult = {
            passed: status === 'pass',
            status,
            snrDb,
            speechRms: Math.round(speechRms * 1000) / 1000,
            noiseRms: Math.round(noiseRms * 1000) / 1000,
            clipPct,
            blobBytes,
            message,
          };
          setResult(resObj);
          setPhase('done');
          onStatusChange?.(status !== 'fail', resObj);
          cleanup();
        };
        try {
          recorder.stop();
        } catch {
          cleanup();
          setPhase('idle');
        }
      }, 5500)
    );
  };

  return (
    <div className="lab-dnd-row stack-xs" style={{ background: '#fffafa', borderStyle: 'dashed' }}>
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 8 }}>
          <Mic size={15} style={{ color: '#9c2d50' }} />
          <strong style={{ fontSize: 13.5 }}>5-Second Mic & Room Check ($0)</strong>
          {result && (
            <span
              className={
                result.status === 'pass'
                  ? 'lab-tag-jade'
                  : result.status === 'warn'
                  ? 'lab-tag-neutral'
                  : 'lab-tag-pink'
              }
            >
              {result.status === 'pass' ? 'Passed' : result.status === 'warn' ? 'Borderline' : 'Needs Fix'} · SNR {result.snrDb} dB
            </span>
          )}
        </div>

        <button
          type="button"
          className="lab-btn-quiet"
          style={{ padding: '5px 13px', fontSize: 12.5 }}
          disabled={phase === 'quiet' || phase === 'speak'}
          onClick={runPreCheck}
        >
          {result ? <RotateCcw size={13} /> : <Mic size={13} />}
          {phase === 'quiet'
            ? `Stay quiet (${countdown}s)...`
            : phase === 'speak'
            ? `Read aloud (${countdown}s)...`
            : result
            ? 'Re-test mic'
            : 'Run 5s Mic Check'}
        </button>
      </div>

      {phase === 'quiet' && (
        <div style={{ fontSize: 13, color: '#775c56' }}>
          Stay quiet for 2 seconds so we can measure your room noise floor...
        </div>
      )}

      {phase === 'speak' && (
        <div style={{ fontSize: 14, fontWeight: 700, color: '#d93668' }}>
          Read aloud now: "{TEST_SENTENCE}"
        </div>
      )}

      {errMsg && (
        <div className="pill pill-rose" style={{ fontSize: 12.5 }}>
          {errMsg}
        </div>
      )}

      {result && (
        <div className="stack-xs">
          <div className="row" style={{ gap: 7, fontSize: 13, color: '#3f2a26' }}>
            {result.status === 'pass' ? (
              <Check size={14} style={{ color: '#2f6b55', flexShrink: 0 }} />
            ) : (
              <AlertTriangle size={14} style={{ color: '#d93668', flexShrink: 0 }} />
            )}
            <span>{result.message}</span>
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
            <span className="lab-tag-neutral">SNR: {result.snrDb} dB</span>
            <span className="lab-tag-neutral">Clipping: {result.clipPct}%</span>
            <span className="lab-tag-neutral">Encoded: {(result.blobBytes / 1024).toFixed(1)} KB</span>
          </div>

          {result.status === 'fail' && (
            <label
              className="row"
              style={{ gap: 7, fontSize: 12.5, color: '#775c56', cursor: 'pointer', paddingTop: 2 }}
            >
              <input
                type="checkbox"
                checked={overrideChecked}
                onChange={(e) => {
                  setOverrideChecked(e.target.checked);
                  onStatusChange?.(e.target.checked, result);
                }}
              />
              Continue anyway (I understand my Pronunciation and Fluency scores may be less accurate)
            </label>
          )}
        </div>
      )}
    </div>
  );
}
