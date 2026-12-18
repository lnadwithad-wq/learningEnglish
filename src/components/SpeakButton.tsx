/**
 * SpeakButton.tsx
 *
 * Compact, calm speaker button for listening to vocabulary pronunciation,
 * example sentences, and model answers using natural US English speech.
 */
import React, { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { speakText, stopSpeaking } from '../utils/speechService';

interface SpeakButtonProps {
  text: string;
  label?: string;
  rate?: number;
  size?: number;
  title?: string;
}

export function SpeakButton({
  text,
  label,
  rate = 0.96,
  size = 14,
  title = 'Listen (US English)',
}: SpeakButtonProps) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    return () => {
      if (playing) stopSpeaking();
    };
  }, [playing]);

  if (!text || !text.trim()) return null;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (playing) {
      stopSpeaking();
      setPlaying(false);
      return;
    }
    speakText(text, {
      rate,
      onStart: () => setPlaying(true),
      onEnd: () => setPlaying(false),
      onError: () => setPlaying(false),
    });
  };

  return (
    <button
      type="button"
      className="ghost speak-btn"
      onClick={handleClick}
      title={playing ? 'Stop audio' : title}
      aria-label={playing ? 'Stop audio' : title}
      style={{
        padding: label ? '4px 10px' : '5px 7px',
        fontSize: 12.5,
        color: playing ? 'var(--espresso)' : 'var(--espresso-muted)',
        background: playing ? 'var(--petal)' : undefined,
        borderColor: playing ? 'rgba(228, 137, 168, 0.45)' : undefined,
      }}
    >
      {playing ? <Square size={size - 1} /> : <Volume2 size={size} />}
      {label && <span>{playing ? 'Stop' : label}</span>}
    </button>
  );
}
