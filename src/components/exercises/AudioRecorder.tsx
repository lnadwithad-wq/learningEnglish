/**
 * AudioRecorder.tsx
 *
 * Browser-native speaking recorder using MediaRecorder.
 * Saves audio Blobs directly into IndexedDB Portfolio — completely offline, no server required.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, Save, Square, Trash2 } from 'lucide-react';
import { useLearner } from '../../context/LearnerContext';
import { playCorrect } from '../../utils/soundEngine';
import { DictateButton, stopAllDictation } from '../DictateButton';

interface AudioRecorderProps {
  promptId: string;
  topicId?: string;
  unitId?: string;
  eyebrow?: string;
  prompt: string;
  onSaved?: () => void;
}

export function AudioRecorder({
  promptId,
  topicId,
  unitId,
  eyebrow,
  prompt,
  onSaved,
}: AudioRecorderProps) {
  const { snapshot, upsertPortfolio, showToast } = useLearner();
  const existing = snapshot.portfolio.find((p) => p.promptId === promptId && p.kind === 'speaking');

  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(existing?.audioBlob ?? null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [notes, setNotes] = useState(existing?.text ?? '');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (!blob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  const startRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        const nextBlob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        setBlob(nextBlob);
        stream.getTracks().forEach((t) => t.stop());
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setElapsed(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => setElapsed((s) => s + 1), 1000);

      // Start live Chrome speech-to-text transcript alongside audio recording when supported
      try {
        const w = window as unknown as {
          SpeechRecognition?: new () => {
            continuous: boolean;
            interimResults: boolean;
            lang: string;
            onresult: ((ev: {
              resultIndex: number;
              results: { length: number; [i: number]: { isFinal: boolean; [j: number]: { transcript: string } } };
            }) => void) | null;
            onerror: (() => void) | null;
            onend: (() => void) | null;
            start: () => void;
            stop: () => void;
          };
          webkitSpeechRecognition?: new () => {
            continuous: boolean;
            interimResults: boolean;
            lang: string;
            onresult: ((ev: {
              resultIndex: number;
              results: { length: number; [i: number]: { isFinal: boolean; [j: number]: { transcript: string } } };
            }) => void) | null;
            onerror: (() => void) | null;
            onend: (() => void) | null;
            start: () => void;
            stop: () => void;
          };
        };
        const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
        if (Ctor) {
          const rec = new Ctor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-US';
          rec.onresult = (ev) => {
            let finalText = '';
            let interimText = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const r = ev.results[i];
              const chunk = r[0]?.transcript ?? '';
              if (r.isFinal) finalText += chunk;
              else interimText += chunk;
            }
            setInterim(interimText.trim());
            if (finalText.trim()) {
              setNotes((prev) => (prev.trim() ? `${prev.trim()} ${finalText.trim()}` : finalText.trim()));
            }
          };
          rec.onerror = () => {};
          rec.onend = () => setInterim('');
          rec.start();
          speechRecRef.current = rec;
        }
      } catch {
        // Live transcript is best-effort; recording continues unaffected
      }
    } catch {
      setError('Microphone access was denied. You can still type spoken outline notes below.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    setInterim('');
    if (timerRef.current) window.clearInterval(timerRef.current);
    setRecording(false);
  };

  const handleSave = async () => {
    stopAllDictation();
    if (!blob && !notes.trim()) return;
    await upsertPortfolio({
      id: existing?.id ?? `speaking:${promptId}`,
      kind: 'speaking',
      promptId,
      promptText: prompt,
      topicId,
      unitId,
      text: notes.trim(),
      wordCount: notes.trim().split(/\s+/).filter(Boolean).length,
      audioBlob: blob ?? undefined,
      audioMime: blob?.type,
      durationSec: elapsed || existing?.durationSec || 0,
    });
    playCorrect();
    showToast('Speaking response saved to Portfolio');
    onSaved?.();
  };

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="exercise-box">
      <div className="row-between">
        <span className="eyebrow">{eyebrow || 'Speaking prompt'}</span>
        {(recording || elapsed > 0) && (
          <span className={`pill ${recording ? 'pill-rose' : ''}`}>{formatTimer(elapsed)}</span>
        )}
      </div>

      <p style={{ fontSize: 16, fontWeight: 700, lineHeight: 1.45 }}>{prompt}</p>

      {error && (
        <div className="card-flat" style={{ background: 'var(--gold)', fontSize: 13 }}>
          {error}
        </div>
      )}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        {!recording ? (
          <button type="button" className="primary" onClick={startRecording}>
            <Mic size={14} />
            {blob ? 'Record again' : 'Start recording'}
          </button>
        ) : (
          <button type="button" className="primary" onClick={stopRecording}>
            <Square size={14} />
            Stop ({formatTimer(elapsed)})
          </button>
        )}

        {!recording && (
          <DictateButton
            label="Dictate transcript"
            onInterimChange={setInterim}
            onTranscriptCommit={(chunk) =>
              setNotes((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk))
            }
          />
        )}

        {blob && !recording && (
          <button type="button" className="ghost" onClick={() => setBlob(null)}>
            <Trash2 size={14} />
            Discard audio
          </button>
        )}
      </div>

      {audioUrl && (
        <audio controls src={audioUrl} style={{ width: '100%', height: 40 }} />
      )}

      {interim && (
        <div className="muted" style={{ fontSize: 12.5, fontStyle: 'italic' }}>
          Transcribing: {interim}...
        </div>
      )}

      <textarea
        rows={4}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Live transcript appears here as you speak, or you can type your outline and self-feedback..."
        style={{ width: '100%', resize: 'vertical', fontSize: 14 }}
      />

      <div className="row-between">
        <span className="muted" style={{ fontSize: 12 }}>
          {existing ? `Saved ${new Date(existing.updatedAt).toLocaleString()}` : 'Stored locally in your browser'}
        </span>
        <button type="button" onClick={handleSave} disabled={!blob && !notes.trim()}>
          <Save size={14} />
          Save to Portfolio
        </button>
      </div>
    </div>
  );
}
