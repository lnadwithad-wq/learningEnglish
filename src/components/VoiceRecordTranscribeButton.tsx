/**
 * VoiceRecordTranscribeButton.tsx
 *
 * Solves the "Record audio vs. Live transcribe" logistical friction with ONE single button:
 *  - One click simultaneously starts `MediaRecorder` (recording Mandy's actual voice for
 *    playback & Portfolio saving) AND Web Speech API (`en-US`, continuous + interim with
 *    auto-resume on thinking pauses) for live editable transcription.
 *  - One click on "Stop" cleanly stops both, releases the microphone tracks, and delivers
 *    the playable audio Blob + duration immediately.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { stopAllDictation } from './DictateButton';

interface SpeechRecLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((ev: {
        resultIndex: number;
        results: {
          length: number;
          [i: number]: { isFinal: boolean; [j: number]: { transcript: string } };
        };
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const activeStopHandlers = new Set<() => void>();

export function stopAllVoiceRecorders(): void {
  for (const fn of Array.from(activeStopHandlers)) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  activeStopHandlers.clear();
}

function formatSec(sec: number): string {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

interface VoiceRecordTranscribeButtonProps {
  label?: string;
  compact?: boolean;
  onTranscriptCommit: (finalChunk: string) => void;
  onInterimChange?: (interim: string) => void;
  onAudioReady?: (blob: Blob, durationSec: number) => void;
  onError?: (msg: string) => void;
}

export function VoiceRecordTranscribeButton({
  label = 'Record',
  compact = false,
  onTranscriptCommit,
  onInterimChange,
  onAudioReady,
  onError,
}: VoiceRecordTranscribeButtonProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const recordingRef = useRef(false);
  const elapsedRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<SpeechRecLike | null>(null);
  const timerRef = useRef<number | null>(null);

  const commitRef = useRef(onTranscriptCommit);
  const interimRef = useRef(onInterimChange);
  const audioReadyRef = useRef(onAudioReady);
  const errorRef = useRef(onError);
  commitRef.current = onTranscriptCommit;
  interimRef.current = onInterimChange;
  audioReadyRef.current = onAudioReady;
  errorRef.current = onError;

  const stopEverything = () => {
    recordingRef.current = false;
    setRecording(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // ignore
    }
    speechRecRef.current = null;
    interimRef.current?.('');

    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (mr && mr.state !== 'inactive') {
      try {
        mr.stop();
      } catch {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    } else if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    activeStopHandlers.add(stopEverything);
    return () => {
      activeStopHandlers.delete(stopEverything);
      if (recordingRef.current) stopEverything();
    };
  }, []);

  const startSpeechRecognition = () => {
    try {
      const w = window as unknown as {
        SpeechRecognition?: new () => SpeechRecLike;
        webkitSpeechRecognition?: new () => SpeechRecLike;
      };
      const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (!Ctor) return;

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
        interimRef.current?.(interimText.trim());
        if (finalText.trim()) {
          commitRef.current(finalText.trim());
        }
      };

      rec.onerror = (ev) => {
        // Ignore harmless no-speech pauses; audio recording keeps running uninterrupted
        if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          speechRecRef.current = null;
        }
      };

      rec.onend = () => {
        interimRef.current?.('');
        // Auto-resume transcription during thinking pauses as long as Mandy is still recording!
        if (recordingRef.current && speechRecRef.current === rec) {
          try {
            rec.start();
          } catch {
            // ignore
          }
        }
      };

      rec.start();
      speechRecRef.current = rec;
    } catch {
      // Audio recording still continues cleanly even if Web Speech is unavailable
    }
  };

  const handleToggle = async () => {
    if (recordingRef.current) {
      stopEverything();
      return;
    }

    stopAllDictation();
    stopAllVoiceRecorders();

    elapsedRef.current = 0;
    setElapsed(0);
    recordingRef.current = true;
    setRecording(true);

    timerRef.current = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsed(elapsedRef.current);
    }, 1000);

    // 1. Start real audio MediaRecorder (for voice playback & Portfolio saving)
    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!recordingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const mr = new MediaRecorder(stream);
        chunksRef.current = [];
        mr.ondataavailable = (e) => {
          if (e.data.size > 0) chunksRef.current.push(e.data);
        };
        mr.onstop = () => {
          const finalDur = elapsedRef.current;
          const mime = mr.mimeType || 'audio/webm';
          if (chunksRef.current.length > 0) {
            const blob = new Blob(chunksRef.current, { type: mime });
            audioReadyRef.current?.(blob, finalDur);
          }
          stream.getTracks().forEach((t) => t.stop());
          if (streamRef.current === stream) streamRef.current = null;
        };
        mr.start();
        mediaRecorderRef.current = mr;
      } catch {
        errorRef.current?.(
          'Microphone permission was denied for audio recording. You can still type your response below.'
        );
        stopEverything();
        return;
      }
    }

    // 2. Simultaneously launch live SpeechRecognition on the exact same click
    startSpeechRecognition();
  };

  return (
    <button
      type="button"
      className={recording ? 'primary' : ''}
      style={compact ? { padding: '6px 11px', fontSize: 12.5 } : undefined}
      onClick={handleToggle}
      title={
        recording
          ? 'Stop recording and transcription'
          : 'Record your voice and live-transcribe at the same time'
      }
    >
      {recording ? <Square size={compact ? 13 : 14} /> : <Mic size={compact ? 13 : 14} />}
      {recording ? `Stop (${formatSec(elapsed)})` : label}
    </button>
  );
}
