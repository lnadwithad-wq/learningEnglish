/**
 * DictateButton.tsx
 *
 * Free Chrome speech-to-text powered by Google's cloud speech engine via
 * Web Speech Recognition (webkitSpeechRecognition / SpeechRecognition).
 *
 * Key UX improvements:
 *  - Global `stopAllDictation()` automatically stops any active microphone when
 *    clicking Check, Compare with model, Save to Portfolio, Check All, or starting
 *    another mic button (so dictation never stays stuck on!).
 *  - Continuous + interimResults + gentle silence timeout (auto-stops cleanly
 *    after a long pause or immediately on submit).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const activeStopHandlers = new Set<() => void>();

/** Immediately stop every active dictation session on the page */
export function stopAllDictation(): void {
  for (const fn of Array.from(activeStopHandlers)) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isDictationSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

interface DictateButtonProps {
  onTranscriptCommit: (finalChunk: string) => void;
  onInterimChange?: (interim: string) => void;
  label?: string;
  compact?: boolean;
}

export function DictateButton({
  onTranscriptCommit,
  onInterimChange,
  label = 'Dictate',
  compact = false,
}: DictateButtonProps) {
  const [listening, setListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const commitRef = useRef(onTranscriptCommit);
  const interimRef = useRef(onInterimChange);

  commitRef.current = onTranscriptCommit;
  interimRef.current = onInterimChange;

  const stopListening = () => {
    activeRef.current = false;
    setListening(false);
    interimRef.current?.('');
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
  };

  useEffect(() => {
    const stopper = () => {
      if (activeRef.current) stopListening();
    };
    activeStopHandlers.add(stopper);
    return () => {
      activeStopHandlers.delete(stopper);
      if (activeRef.current) stopListening();
    };
  }, []);

  const startListening = () => {
    setErrorMsg(null);
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorMsg('Voice dictation works best in Google Chrome or Edge.');
      return;
    }

    // Stop any other mic button currently listening so two inputs never collide
    stopAllDictation();

    const startInstance = () => {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        let finalText = '';
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalText += text;
          } else {
            interimText += text;
          }
        }
        interimRef.current?.(interimText.trim());
        if (finalText.trim()) {
          commitRef.current(finalText.trim());
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setErrorMsg('Microphone permission was blocked.');
          stopListening();
        } else if (ev.error === 'no-speech') {
          // Quiet pause — stop gracefully so the mic doesn't hang forever
          stopListening();
        } else if (ev.error !== 'aborted') {
          setErrorMsg('Speech recognition paused — click Dictate to resume.');
          stopListening();
        }
      };

      rec.onend = () => {
        interimRef.current?.('');
        if (activeRef.current) {
          try {
            rec.start();
          } catch {
            stopListening();
          }
        }
      };

      recRef.current = rec;
      try {
        rec.start();
      } catch {
        stopListening();
      }
    };

    activeRef.current = true;
    setListening(true);
    startInstance();
  };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button
        type="button"
        className={listening ? 'primary' : 'ghost'}
        onClick={() => (listening ? stopListening() : startListening())}
        title={listening ? 'Stop voice dictation' : 'Speak instead of typing (Chrome speech-to-text)'}
        style={{
          padding: compact ? '5px 10px' : '7px 12px',
          fontSize: compact ? 12.5 : 13,
          background: listening ? '#c96f86' : undefined,
          borderColor: listening ? '#c96f86' : undefined,
          color: listening ? '#fff' : undefined,
        }}
      >
        {listening ? <MicOff size={14} /> : <Mic size={14} />}
        <span>{listening ? 'Stop' : label}</span>
      </button>
      {errorMsg && <span style={{ fontSize: 12, color: '#9c4545' }}>{errorMsg}</span>}
    </span>
  );
}
