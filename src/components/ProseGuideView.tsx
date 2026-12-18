/**
 * ProseGuideView.tsx
 *
 * Transforms each topic's cleaned Section B prose commentary into a calm,
 * editorial literary study companion:
 *  - Essay selector pills (one focused essay at a time — no walls of text)
 *  - Warm silk Essay Hero card with author, title, publication, and direct "Read original essay" link
 *  - 2x2 Four Scales of Study grid (Word & Phrase, Sentence, Paragraph, Essay Architecture)
 *  - Pinkish-beige Craft / Imitation exercise card (with optional inline quick-draft box)
 *  - Comparative synthesis / further reading notes tucked cleanly below
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BookOpen, ExternalLink, PenLine, Save } from 'lucide-react';
import { cleanProseGuideMarkdown } from '../data/curriculumLoader';
import { useLearner } from '../context/LearnerContext';
import { playCorrect } from '../utils/soundEngine';
import { LongTextEditor } from './exercises/LongTextEditor';
import { MarkdownRenderer } from './MarkdownRenderer';
import { NoteEditor } from './NoteEditor';

interface EssaySection {
  id: string;
  title: string;
  shortName: string;
  publication?: string;
  url?: string;
  introParagraphs: string[];
  scales: {
    word?: string;
    sentence?: string;
    paragraph?: string;
    essay?: string;
  };
  imitation?: string;
  otherParagraphs: string[];
}

interface ParsedGuide {
  essays: EssaySection[];
  extras: Array<{ title: string; body: string }>;
}

function renderInlineRich(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2] && m[3]) {
      nodes.push(
        <a key={k++} href={m[3]} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
          {m[2]}
        </a>
      );
    } else if (m[4]) {
      nodes.push(<strong key={k++}>{m[4]}</strong>);
    } else if (m[5]) {
      nodes.push(<em key={k++}>{m[5]}</em>);
    }
    last = regex.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * Strips internal archive/file-path noise like "Supplied text: `02_Sports/sources/...`"
 * while keeping all literary commentary intact.
 */
function sanitizeProseLine(text: string): string {
  return text
    .replace(/\*\*Read:\*\*\s*/gi, '')
    .replace(/\[(?:Read the (?:original )?(?:essay|article)|Original (?:essay|article)[^\]]*)\]\(https?:\/\/[^\s)]+\)\s*\.?/gi, '')
    .replace(/Supplied (?:source )?text:\s*`[^`]+`[^.]*\./gi, '')
    .replace(/Supplied source lines\s*\d+[–-]\d+\.?/gi, '')
    .replace(/Read the original essays in the preserved\s*`[^`]+`[^.]*\./gi, '')
    .replace(/Line locators below refer to its original physical lines[^.]*\./gi, '')
    .replace(/The small source fragments are from the supplied text[^.]*\./gi, '')
    .replace(/Read the original rather than a paraphrase\./gi, '')
    .replace(/The discussion below is an editorial interpretation[^.]*\./gi, '')
    .replace(/^\s*\([^)]+\)\.\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractShortName(rawTitle: string): string {
  const clean = rawTitle
    .replace(/^\d+\.\s*/, '')
    .replace(/^Reading\s+\d+\.\s*/i, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*/g, '')
    .trim();
  const split = clean.split(/[:—–,]/)[0].trim();
  return split.length > 34 ? `${split.slice(0, 32)}...` : split;
}

function isExtraHeading(title: string): boolean {
  return /^(How to (read|study)|Reading route|Contrasting|Comparative|Further |More exceptional|Additional reading)/i.test(
    title.trim()
  );
}

function isSubHeading(title: string): boolean {
  return /^(Four scales of study|Writing technique exercise)/i.test(title.trim());
}

export function parseProseGuide(rawMd: string): ParsedGuide {
  const cleaned = cleanProseGuideMarkdown(rawMd);
  if (!cleaned) return { essays: [], extras: [] };

  const lines = cleaned.split('\n');
  const essays: EssaySection[] = [];
  const extras: Array<{ title: string; body: string }> = [];

  let currentEssay: EssaySection | null = null;
  let currentExtra: { title: string; lines: string[] } | null = null;
  let inWritingExercise = false;

  const flushExtra = () => {
    if (currentExtra) {
      const body = currentExtra.lines.join('\n').trim();
      if (body) extras.push({ title: currentExtra.title, body });
      currentExtra = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Skip top H1 "# Reading Exceptional Prose"
    if (/^#\s+/.test(line)) continue;

    const hMatch = line.match(/^(#{2,4})\s+(.*)$/);
    if (hMatch) {
      const headingText = hMatch[2].trim();

      if (isSubHeading(headingText)) {
        if (/writing technique/i.test(headingText)) inWritingExercise = true;
        else inWritingExercise = false;
        continue;
      }

      inWritingExercise = false;
      flushExtra();

      if (isExtraHeading(headingText)) {
        currentEssay = null;
        currentExtra = { title: headingText.replace(/^\d+\.\s*/, ''), lines: [] };
        continue;
      }

      // Extract optional markdown link in heading (e.g. Science: "### 01. [Science is broken](https://...)")
      const linkInHead = headingText.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/);
      const plainTitle = headingText
        .replace(/^\d+\.\s*/, '')
        .replace(/^Reading\s+\d+\.\s*/i, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\*/g, '')
        .trim();

      // Extract trailing publication parenthetical e.g. "(Aeon, 24 October 2023)"
      const pubMatch = plainTitle.match(/\(([^()]{4,60})\)\s*$/);
      const publication = pubMatch ? pubMatch[1].trim() : undefined;
      const displayTitle = pubMatch ? plainTitle.slice(0, pubMatch.index).trim() : plainTitle;

      currentEssay = {
        id: `essay-${essays.length + 1}`,
        title: displayTitle,
        shortName: extractShortName(displayTitle),
        publication,
        url: linkInHead?.[2],
        introParagraphs: [],
        scales: {},
        otherParagraphs: [],
      };
      essays.push(currentEssay);
      continue;
    }

    if (currentExtra) {
      currentExtra.lines.push(line);
      continue;
    }

    if (!currentEssay) {
      // Pre-essay intro text — skip boilerplate file instructions
      const cleanLine = sanitizeProseLine(line);
      if (cleanLine && !/^(Read the three original essays|All were already catalogued)/i.test(cleanLine)) {
        extras.push({ title: 'Reading Note', body: cleanLine });
      }
      continue;
    }

    // Inside an essay: grab any essay URL if not already found
    if (!currentEssay.url) {
      const urlMatch = line.match(/\((https?:\/\/[^\s)]+)\)/);
      if (urlMatch && /essay|aeon|newyorker|theatlantic|aft\.org|nextgov/i.test(line)) {
        currentEssay.url = urlMatch[1];
      }
    }
    if (!currentEssay.publication) {
      const pubInLine = line.match(/\(((?:Aeon|The New Yorker|The Atlantic|American Educator)[^)]*)\)/i);
      if (pubInLine) currentEssay.publication = pubInLine[1].trim();
    }

    // Detect the 4 Scales of Study
    const wordMatch = line.match(/^\*\*Word and phrase\.?\*\*\s*(.*)$/i);
    if (wordMatch) {
      currentEssay.scales.word = wordMatch[1].trim();
      continue;
    }
    const sentMatch = line.match(/^\*\*Sentence\.?\*\*\s*(.*)$/i);
    if (sentMatch) {
      currentEssay.scales.sentence = sentMatch[1].trim();
      continue;
    }
    const paraMatch = line.match(/^\*\*Paragraph\.?\*\*\s*(.*)$/i);
    if (paraMatch) {
      currentEssay.scales.paragraph = paraMatch[1].trim();
      continue;
    }
    const essayMatch = line.match(/^\*\*Essay\.?\*\*\s*(.*)$/i);
    if (essayMatch) {
      currentEssay.scales.essay = essayMatch[1].trim();
      continue;
    }

    // Detect Imitation / Writing technique exercise
    const imitMatch = line.match(/^\*\*(?:Imitation without copying|Writing technique[^*]*)\.?\*\*\s*(.*)$/i);
    if (imitMatch) {
      currentEssay.imitation = imitMatch[1].trim();
      continue;
    }
    if (inWritingExercise) {
      currentEssay.imitation = currentEssay.imitation
        ? `${currentEssay.imitation} ${line}`
        : line;
      continue;
    }

    const cleanBody = sanitizeProseLine(line);
    if (!cleanBody) continue;

    const hasScales = Object.keys(currentEssay.scales).length > 0;
    if (!hasScales) {
      currentEssay.introParagraphs.push(cleanBody);
    } else {
      currentEssay.otherParagraphs.push(cleanBody);
    }
  }

  flushExtra();
  return { essays, extras };
}

interface ProseGuideViewProps {
  topicId: string;
  topicTitle: string;
  sectionBMd: string;
  onJumpToConstructs: () => void;
}

export function ProseGuideView({
  topicId,
  topicTitle,
  sectionBMd,
  onJumpToConstructs,
}: ProseGuideViewProps) {
  const { snapshot, upsertNote, showToast } = useLearner();
  const parsed = useMemo(() => parseProseGuide(sectionBMd), [sectionBMd]);

  const [activeEssayIdx, setActiveEssayIdx] = useState(0);
  const [showImitationEditor, setShowImitationEditor] = useState(false);
  const [showPersonalSlot, setShowPersonalSlot] = useState(false);
  const [personalPassage, setPersonalPassage] = useState('');
  const [readingNote, setReadingNote] = useState('');

  const activeEssay = parsed.essays[activeEssayIdx] ?? parsed.essays[0] ?? null;
  const activeEssayNoteId = activeEssay ? `prose:${topicId}:${activeEssay.id}` : `reading:${topicId}`;

  useEffect(() => {
    setActiveEssayIdx(0);
    setShowImitationEditor(false);
  }, [topicId]);

  useEffect(() => {
    const existing = snapshot.notes.find((n) => n.id === activeEssayNoteId);
    setReadingNote(existing?.content ?? '');
  }, [activeEssayNoteId, snapshot.notes]);

  const handleSaveReadingNote = async () => {
    const trimmed = readingNote.trim();
    if (!trimmed) return;
    await upsertNote({
      id: activeEssayNoteId,
      scope: 'reading',
      refId: activeEssay?.id ?? topicId,
      title: activeEssay ? `Prose: ${activeEssay.shortName}` : `Reading notes: ${topicTitle}`,
      topicId,
      content: trimmed,
    });
    playCorrect();
    showToast('Essay note saved');
  };

  if (parsed.essays.length === 0) {
    return (
      <div className="reader-paper">
        <MarkdownRenderer content={cleanProseGuideMarkdown(sectionBMd)} />
      </div>
    );
  }

  const scaleCards = activeEssay
    ? [
        {
          key: 'word',
          num: '01',
          title: 'Word & Phrase',
          cls: 'scale-word',
          text: activeEssay.scales.word,
        },
        {
          key: 'sentence',
          num: '02',
          title: 'Sentence',
          cls: 'scale-sentence',
          text: activeEssay.scales.sentence,
        },
        {
          key: 'paragraph',
          num: '03',
          title: 'Paragraph',
          cls: 'scale-paragraph',
          text: activeEssay.scales.paragraph,
        },
        {
          key: 'essay',
          num: '04',
          title: 'Essay Architecture',
          cls: 'scale-essay',
          text: activeEssay.scales.essay,
        },
      ].filter((s): s is typeof s & { text: string } => Boolean(s.text))
    : [];

  return (
    <div className="stack-lg">
      {/* Essay Switcher Bar */}
      {parsed.essays.length > 1 && (
        <div className="prose-essay-tabs" role="tablist" aria-label="Topic essays">
          {parsed.essays.map((essay, idx) => {
            const hasNote = snapshot.notes.some(
              (n) => n.id === `prose:${topicId}:${essay.id}` && n.content.trim().length > 0
            );
            return (
              <button
                key={essay.id}
                type="button"
                role="tab"
                aria-selected={idx === activeEssayIdx}
                className={`prose-essay-tab ${idx === activeEssayIdx ? 'active' : ''}`}
                onClick={() => {
                  setActiveEssayIdx(idx);
                  setShowImitationEditor(false);
                }}
              >
                <span>{essay.shortName}</span>
                {hasNote && (
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: idx === activeEssayIdx ? '#B3D6B6' : '#67996C',
                      display: 'inline-block',
                    }}
                    title="Notes saved"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Active Essay Editorial View */}
      {activeEssay && (
        <div className="stack-md">
          {/* Editorial Hero Card */}
          <section className="prose-hero">
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <div className="stack-sm" style={{ gap: 6 }}>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <span className="pill">
                    <BookOpen size={12} />
                    Essay {activeEssayIdx + 1} of {parsed.essays.length}
                  </span>
                  {activeEssay.publication && (
                    <span className="pill pill-peach">{activeEssay.publication}</span>
                  )}
                </div>
                <h2 className="prose-hero-title">{activeEssay.title}</h2>
              </div>

              <div className="row" style={{ flexWrap: 'wrap' }}>
                {activeEssay.url && (
                  <a
                    href={activeEssay.url}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    <button type="button">
                      Read original
                      <ExternalLink size={14} />
                    </button>
                  </a>
                )}
                <button type="button" className="primary" onClick={onJumpToConstructs}>
                  Study Constructs
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>

            {activeEssay.introParagraphs.length > 0 && (
              <div className="stack-sm">
                {activeEssay.introParagraphs.map((p, idx) => (
                  <p key={idx} className="prose-hero-intro">
                    {renderInlineRich(p)}
                  </p>
                ))}
              </div>
            )}
          </section>

          {/* 2x2 Four Scales of Study Grid */}
          {scaleCards.length > 0 && (
            <section className="stack-sm">
              <div className="eyebrow">Four scales of study</div>
              <div className="scale-grid">
                {scaleCards.map((sc) => (
                  <article key={sc.key} className={`scale-card ${sc.cls}`}>
                    <div className="scale-card-head">
                      <span className="scale-num">{sc.num}</span>
                      <span className="scale-title">{sc.title}</span>
                    </div>
                    <div>{renderInlineRich(sc.text)}</div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* Any additional essay commentary paragraphs */}
          {activeEssay.otherParagraphs.length > 0 && (
            <section className="prose-extra-card">
              {activeEssay.otherParagraphs.map((p, idx) => (
                <p key={idx}>{renderInlineRich(p)}</p>
              ))}
            </section>
          )}

          {/* Craft / Imitation Exercise Card (Pinkish-Beige Studio Box) */}
          {activeEssay.imitation && (
            <section className="imitation-card">
              <div className="row-between">
                <div className="notes-box-title">Craft & Imitation Exercise</div>
                <button
                  type="button"
                  style={{ padding: '5px 12px', fontSize: 12.5 }}
                  onClick={() => setShowImitationEditor((v) => !v)}
                >
                  <PenLine size={13} />
                  {showImitationEditor ? 'Hide workspace' : 'Try it now'}
                </button>
              </div>
              <p style={{ fontSize: 15 }}>{renderInlineRich(activeEssay.imitation)}</p>
              {showImitationEditor && (
                <div style={{ marginTop: 6 }}>
                  <LongTextEditor
                    promptId={`${topicId}-PROSE-${activeEssay.id}`}
                    topicId={topicId}
                    eyebrow={activeEssay.shortName}
                    prompt={activeEssay.imitation}
                  />
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Comparative Synthesis / Further Reading Extras */}
      {parsed.extras.length > 0 && (
        <div className="stack-sm">
          {parsed.extras.map((ex, idx) => (
            <details key={idx} className="prose-extra-card">
              <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14.5 }}>
                {ex.title}
              </summary>
              <div style={{ marginTop: 10 }}>
                <MarkdownRenderer content={ex.body} />
              </div>
            </details>
          ))}
        </div>
      )}

      {/* Personal Reading Text Slot (Collapsible) */}
      <div className="card-flat stack-sm">
        <div className="row-between">
          <span className="eyebrow">Personal reading text</span>
          <button
            type="button"
            className="ghost"
            onClick={() => setShowPersonalSlot((v) => !v)}
          >
            {showPersonalSlot ? 'Hide' : 'Open text slot'}
          </button>
        </div>
        {showPersonalSlot && (
          <textarea
            rows={10}
            value={personalPassage}
            onChange={(e) => setPersonalPassage(e.target.value)}
            placeholder="Paste any essay excerpt here to read beside your notes..."
            style={{ width: '100%', lineHeight: 1.8, fontSize: 15.5, background: '#FFFDF9' }}
          />
        )}
      </div>

      {/* Per-Essay Reading Notes (saves to Notebook & fills Prose Guide battery) */}
      <section className="card stack-sm">
        <div className="row-between">
          <div className="eyebrow">
            {activeEssay ? `Notes for ${activeEssay.shortName}` : 'Reading notes'}
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            Take notes to mark this essay complete
          </span>
        </div>
        <NoteEditor
          rows={4}
          value={readingNote}
          onChange={setReadingNote}
          placeholder="What stands out about this essay's phrasing, structure, or ideas?"
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="primary"
            onClick={handleSaveReadingNote}
            disabled={!readingNote.trim()}
          >
            <Save size={14} />
            Save essay note
          </button>
        </div>
      </section>
    </div>
  );
}
