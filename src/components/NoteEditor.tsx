/**
 * NoteEditor.tsx
 *
 * Clean personal note editor with centered aesthetic emoji quick-insert pills.
 */
import React, { useRef } from 'react';

const NOTE_EMOJIS = [
  '✨',
  '💡',
  '📌',
  '🗣️',
  '✍️',
  '🎧',
  '🌱',
  '💭',
  '🎯',
  '⭐',
  '🪷',
  '📝',
  '🐣',
  '🥕',
  '☕️',
  '🌷',
  '⁉️',
  '✅',
  '❎',
  '🧠',
  '🐻',
  '🌻',
  '🌚',
];

interface NoteEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
}

export function NoteEditor({
  value,
  onChange,
  placeholder = 'Write your note...',
  rows = 3,
  autoFocus = false,
}: NoteEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(value ? `${value} ${emoji}` : emoji);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + emoji + value.slice(end);
    onChange(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="stack-xs">
      <div className="emoji-toolbar" aria-label="Insert emoji">
        {NOTE_EMOJIS.map((em) => (
          <button
            key={em}
            type="button"
            className="emoji-chip"
            onClick={() => insertEmoji(em)}
            title={`Insert ${em}`}
          >
            {em}
          </button>
        ))}
      </div>
      <textarea
        ref={textareaRef}
        rows={rows}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}
