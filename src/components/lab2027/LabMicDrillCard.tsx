/**
 * LabMicDrillCard.tsx
 *
 * 2027 Lab Minimalist Continuous Mic Drill Card (Stage 2):
 *  - Clean centered white card with pink (Speaking) or sage-green (Writing) dashed border
 *  - Top row: `1 / 5` counter | Listen audio button + Skip
 *  - Big centered target expression + soft pill `Speak into mic` button + `See meaning` toggle
 *  - Uses native Web Speech API (`maxAlternatives = 3`) + Track A's LCS & confidence formula
 *    (Green >= 85%, Amber 65-84%, Rose < 65% — 0 Azure quota used!).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, MicOff, RotateCcw } from 'lucide-react';
import { SpeakButton } from '../SpeakButton';
import { playCorrect, playPop } from '../../utils/soundEngine';

export interface LabMicDrillItem {
  id: string;
  term: string;
  ipaUs: string;
  meaning: string;
  example: string;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function normalizePhrase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeSpeechMatchScore(
  target: string,
  alternatives: Array<{ transcript: string; confidence?: number }>
): { scorePct: number; heard: string } {
  const targetNorm = normalizePhrase(target);
  const targetWords = targetNorm.split(' ').filter(Boolean);
  let bestScore = 0;
  let bestHeard = alternatives[0]?.transcript || '';

  for (const alt of alternatives) {
    const spkNorm = normalizePhrase(alt.transcript || '');
    if (!spkNorm) continue;
    const conf = typeof alt.confidence === 'number' && alt.confidence > 0 ? alt.confidence : 0.88;

    if (spkNorm === targetNorm || spkNorm.includes(targetNorm)) {
      const exactScore = Math.round(Math.min(100, 95 + conf * 5));
      if (exactScore > bestScore) {
        bestScore = exactScore;
        bestHeard = alt.transcript;
      }
      continue;
    }

    const spkWords = spkNorm.split(' ').filter(Boolean);
    const m = targetWords.length;
    const n = spkWords.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] =
          targetWords[i - 1] === spkWords[j - 1]
            ? dp[i - 1][j - 1] + 1
            : Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
    const simPct = m > 0 ? (dp[m][n] / m) * 100 : 0;
    const finalPct = Math.round(0.75 * simPct + 0.25 * (conf * 100));
    if (finalPct > bestScore) {
      bestScore = finalPct;
      bestHeard = alt.transcript;
    }
  }

  return { scorePct: bestScore, heard: bestHeard };
}

export function LabMicDrillCard({ items }: { items: LabMicDrillItem[] }) {
  const [idx, setIdx] = useState(0);
  const [showMeaning, setShowMeaning] = useState(false);
  const [listening, setListening] = useState(false);
  const [result, setResult] = useState<{ scorePct: number; heard: string } | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const recRef = useRef<SpeechRecLike | null>(null);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  if (items.length === 0) return null;

  const current = items[Math.min(idx, items.length - 1)];

  const stopListening = () => {
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
    setListening(false);
  };

  const goNext = () => {
    stopListening();
    setResult(null);
    setErrMsg(null);
    setShowMeaning(false);
    setIdx((prev) => (prev + 1) % items.length);
  };

  const toggleMic = () => {
    if (listening) {
      stopListening();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrMsg('Web Speech API is not supported in this browser (try Chrome or Edge).');
      return;
    }

    setErrMsg(null);
    setResult(null);
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.continuous = false;

    rec.onresult = (ev) => {
      const first = ev.results?.[0];
      if (!first) return;
      const alts: Array<{ transcript: string; confidence?: number }> = [];
      for (let i = 0; i < first.length; i++) {
        alts.push({ transcript: first[i].transcript, confidence: first[i].confidence });
      }
      const scored = computeSpeechMatchScore(current.term, alts);
      setResult(scored);
      if (scored.scorePct >= 85) playCorrect();
      else playPop();
    };

    rec.onerror = (ev) => {
      setErrMsg(ev.error === 'not-allowed' ? 'Microphone permission denied.' : `Mic error: ${ev.error || 'unknown'}`);
      setListening(false);
    };

    rec.onend = () => {
      setListening(false);
      recRef.current = null;
    };

    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const tier =
    result === null
      ? null
      : result.scorePct >= 85
      ? 'pass'
      : result.scorePct >= 65
      ? 'near'
      : 'retry';

  return (
    <div className="lab-mic-card">
      {/* Top Row: Counter | Listen + Skip */}
      <div className="row-between" style={{ width: '100%' }}>
        <span className="muted" style={{ fontSize: 13.5, fontWeight: 600 }}>
          {idx + 1} / {items.length}
        </span>
        <div className="row" style={{ gap: 8 }}>
          <SpeakButton text={current.term} title="Listen to pronunciation" />
          <button
            type="button"
            className="ghost"
            style={{ padding: '4px 10px', fontSize: 13 }}
            onClick={goNext}
          >
            Skip
          </button>
        </div>
      </div>

      {/* Big Centered Target Phrase */}
      <div className="stack-xs" style={{ alignItems: 'center', margin: '10px 0 4px' }}>
        <div
          style={{
            fontSize: current.term.length > 18 ? 28 : 34,
            fontWeight: 800,
            letterSpacing: '-0.02em',
            lineHeight: 1.2,
          }}
        >
          {current.term}
        </div>
        {showMeaning && (
          <div className="stack-xs" style={{ marginTop: 6, maxWidth: 420 }}>
            <span className="muted" style={{ fontSize: 13 }}>
              {current.ipaUs}
            </span>
            <p style={{ fontSize: 14, lineHeight: 1.5 }}>{current.meaning}</p>
            <p className="muted" style={{ fontSize: 13, fontStyle: 'italic' }}>
              "{current.example}"
            </p>
          </div>
        )}
      </div>

      {/* Center Action Row: Speak into mic + See meaning */}
      <div className="row" style={{ gap: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button
          type="button"
          className={`lab-mic-btn ${listening ? 'listening' : ''}`}
          onClick={toggleMic}
        >
          {listening ? <MicOff size={17} /> : <Mic size={17} />}
          {listening ? 'Listening...' : 'Speak into mic'}
        </button>

        <button
          type="button"
          className="ghost"
          style={{ fontSize: 13.5, fontWeight: 600 }}
          onClick={() => setShowMeaning((v) => !v)}
        >
          {showMeaning ? 'Hide meaning' : 'See meaning'}
        </button>
      </div>

      {errMsg && (
        <div className="pill pill-rose" style={{ fontSize: 12.5 }}>
          {errMsg}
        </div>
      )}

      {result && (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
          <span
            className={`pill ${
              tier === 'pass' ? 'pill-green' : tier === 'near' ? 'pill-gold' : 'pill-rose'
            }`}
            style={{ fontSize: 13, fontWeight: 700 }}
          >
            {tier === 'pass' && <Check size={13} />}
            {result.scorePct === 100
              ? `100% Correct! I heard "${result.heard}".`
              : tier === 'pass'
              ? `${result.scorePct}% Great! I heard "${result.heard}".`
              : tier === 'near'
              ? `${result.scorePct}% Almost there! I heard "${result.heard}".`
              : `${result.scorePct}% Try again! I heard "${result.heard}".`}
          </span>
          {tier === 'pass' ? (
            <button type="button" className="ghost" style={{ fontSize: 12.5 }} onClick={goNext}>
              Next word →
            </button>
          ) : (
            <button type="button" className="ghost" style={{ fontSize: 12.5 }} onClick={toggleMic}>
              <RotateCcw size={13} />
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
