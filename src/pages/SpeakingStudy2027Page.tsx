/**
 * SpeakingStudy2027Page.tsx
 *
 * Streamlined Speaking Self-Study Package (Parts 1, 2, 3) in Version 5 Design:
 *  - Minimal copy, zero bloat (built for daily use)
 *  - 2-Button Workflow:
 *      1. `Prepare` -> Conservative cleanup + structure/vocab validation + Part 2 divider (3-5 parts, ~60-80w each; P1 & P3 undivided)
 *      2. `Generate Exercises` -> 1 token-saving call returning Language Cards (with Best Contexts + Answer & Context examples),
 *         Meaning Matching, Mic Drill, Per-Part Drag & Drop, Missing Word, Grammar Cloze, and Context Transfer.
 */
import React, { useMemo, useState } from 'react';
import { Check, Layers, Mic, Plus, Sparkles, X } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  runSpeakingPrepare,
  runSpeakingStudyGenerator,
  type SpeakingPartMode,
  type SpeakingPrepareResult,
  type SpeakingStudyPackage,
} from '../utils/speakingStudyPipeline';
import {
  LabVocabCarousel,
  type LabVocabCardItem,
} from '../components/lab2027/LabVocabCarousel';
import { LabMatchingCard } from '../components/lab2027/LabMatchingCard';
import { LabMicDrillCard, type LabMicDrillItem } from '../components/lab2027/LabMicDrillCard';
import { LabDragDropCard } from '../components/lab2027/LabDragDropCard';
import {
  buildDragDropFromPack,
  LabContextTransferCard,
  LabGrammarClozeCard,
  LabMissingWordCard,
} from '../components/lab2027/LabMissingAndClozeCards';
import { DictateButton } from '../components/DictateButton';
import { BearProgressBar } from '../components/BearProgressBar';
import { playCorrect } from '../utils/soundEngine';

const SAMPLES: Record<
  SpeakingPartMode,
  { prompt: string; answer: string; targets: string[] }
> = {
  part1: {
    prompt: 'Do you like having art on your walls?',
    answer:
      "Honestly, I'd love to hang some framed prints in my room, but good original art can be prohibitively expensive. So for now I'm taking my time to settle on an aesthetic I won't get tired of before spending money on it.",
    targets: ['prohibitively expensive', 'settle on', 'take my time to'],
  },
  part2: {
    prompt: 'Describe a famous person in your country you admire',
    answer:
      "When I first saw this prompt, I immediately thought of Tang Duy Tan, a Vietnamese singer-songwriter who has consistently topped the charts over the past few years. I actually first came across his music by chance on TikTok, and what hooked me straight away was how effortlessly he blends traditional melodies with modern electronic beats. Unlike a lot of overnight sensations, he really worked his way up from small indie gigs and spent years refining his craft behind the scenes. What stands out most to me, though, is how remarkably grounded he stays even after managing to make it big. In interviews he always talks openly about his family and never seems to lose sight of where he came from. Whenever I feel burned out with my own studies, putting on his songs gives me a quiet boost of motivation to stay patient and keep showing up.",
    targets: ['came across', 'worked his way up', 'grounded', 'make it big', 'lose sight of'],
  },
  part3: {
    prompt: 'Why do some people become famous even without special talent?',
    answer:
      "I think a huge part of it comes down to how social media algorithms reward shock value over real skill. If someone posts something controversial or wildly entertaining, it can go viral overnight and put them in the public eye within hours. On top of that, people often follow influencers just to unwind after a long day, so relatability ends up mattering far more than traditional talent.",
    targets: ['comes down to', 'go viral overnight', 'in the public eye', 'ends up mattering'],
  },
};

type StudyViewTab = 'cards' | 'match' | 'speak' | 'practice' | 'transfer';

export function SpeakingStudy2027Page() {
  const { snapshot, upsertCustomVocab, activeGradingJobs, runGradingJob, showToast } =
    useLearner();

  const [part, setPart] = useState<SpeakingPartMode>('part2');
  const [promptTitle, setPromptTitle] = useState(SAMPLES.part2.prompt);
  const [rawAnswer, setRawAnswer] = useState(SAMPLES.part2.answer);
  const [targets, setTargets] = useState<string[]>(SAMPLES.part2.targets);
  const [targetInput, setTargetInput] = useState('');

  const [prepared, setPrepared] = useState<SpeakingPrepareResult | null>(null);
  const [studyPkg, setStudyPkg] = useState<SpeakingStudyPackage | null>(null);
  const [activeView, setActiveView] = useState<StudyViewTab>('cards');
  const [activePartIdx, setActivePartIdx] = useState(0);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const prepJob = activeGradingJobs.find((j) => j.id === 'spstudy:prepare');
  const genJob = activeGradingJobs.find((j) => j.id === 'spstudy:generate');

  const switchPart = (nextPart: SpeakingPartMode) => {
    setPart(nextPart);
    setPrepared(null);
    setStudyPkg(null);
    setActivePartIdx(0);
    setErrMsg(null);
  };

  const loadSample = (p: SpeakingPartMode) => {
    setPart(p);
    setPromptTitle(SAMPLES[p].prompt);
    setRawAnswer(SAMPLES[p].answer);
    setTargets(SAMPLES[p].targets);
    setPrepared(null);
    setStudyPkg(null);
    setActivePartIdx(0);
    setErrMsg(null);
  };

  const addTarget = (raw?: string) => {
    const source = raw ?? targetInput;
    const pieces = source
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    setTargets((prev) => {
      const seen = new Set(prev.map((x) => x.toLowerCase()));
      const next = [...prev];
      for (const p of pieces) {
        if (!seen.has(p.toLowerCase())) {
          next.push(p);
          seen.add(p.toLowerCase());
        }
      }
      return next;
    });
    if (!raw) setTargetInput('');
  };

  const removeTarget = (item: string) => {
    setTargets((prev) => prev.filter((x) => x !== item));
  };

  const handlePrepare = async () => {
    if (!rawAnswer.trim()) return;
    setErrMsg(null);
    setStudyPkg(null);
    try {
      await runGradingJob(
        'spstudy:prepare',
        'speaking',
        part === 'part2' ? 'Cleaning & dividing Part 2...' : 'Checking answer & structures...',
        async () => {
          const res = await runSpeakingPrepare({
            part,
            promptTitle: promptTitle.trim() || `Speaking ${part.toUpperCase()}`,
            rawAnswer: rawAnswer.trim(),
            selectedTargets: targets,
          });
          setPrepared(res);
          setRawAnswer(res.cleaned_text);
          // Apply any fixed structures back into target bubbles automatically
          if (res.had_target_fixes && res.target_reviews.length > 0) {
            const fixMap = new Map(
              res.target_reviews
                .filter((r) => r.changed && r.fixed.trim())
                .map((r) => [r.original.toLowerCase(), r.fixed.trim()])
            );
            setTargets((prev) => prev.map((t) => fixMap.get(t.toLowerCase()) || t));
          }
          playCorrect();
        }
      );
    } catch (e) {
      setErrMsg(String(e instanceof Error ? e.message : e));
    }
  };

  const handleGenerate = async () => {
    if (!rawAnswer.trim()) return;
    setErrMsg(null);
    try {
      await runGradingJob(
        'spstudy:generate',
        'speaking',
        'Generating cards & exercises...',
        async () => {
          let activePrepared = prepared;
          let activeTargets = targets;

          // If student clicked Generate directly without Prepare, run Prepare first automatically
          if (!activePrepared) {
            activePrepared = await runSpeakingPrepare({
              part,
              promptTitle: promptTitle.trim() || `Speaking ${part.toUpperCase()}`,
              rawAnswer: rawAnswer.trim(),
              selectedTargets: targets,
            });
            setPrepared(activePrepared);
            setRawAnswer(activePrepared.cleaned_text);
            if (activePrepared.had_target_fixes) {
              const fixMap = new Map(
                activePrepared.target_reviews
                  .filter((r) => r.changed && r.fixed.trim())
                  .map((r) => [r.original.toLowerCase(), r.fixed.trim()])
              );
              activeTargets = activeTargets.map((t) => fixMap.get(t.toLowerCase()) || t);
              setTargets(activeTargets);
            }
          }

          if (activeTargets.length === 0 && activePrepared.suggested_targets.length > 0) {
            activeTargets = activePrepared.suggested_targets.slice(0, 5);
            setTargets(activeTargets);
          }

          const pkg = await runSpeakingStudyGenerator({
            part,
            promptTitle: promptTitle.trim() || `Speaking ${part.toUpperCase()}`,
            parts: activePrepared.parts,
            selectedTargets: activeTargets,
          });
          setStudyPkg(pkg);
          setActiveView('cards');
          setActivePartIdx(0);
          playCorrect();
        }
      );
    } catch (e) {
      setErrMsg(String(e instanceof Error ? e.message : e));
    }
  };

  const carouselItems: LabVocabCardItem[] = useMemo(() => {
    if (!studyPkg) return [];
    return studyPkg.language_cards.map((c, i) => ({
      id: c.id || `sp-card-${i}`,
      term: c.term,
      cefr: c.cefr,
      pos: c.pos,
      register: c.register,
      ipaUk: c.ipa_uk,
      ipaUs: c.ipa_us,
      meaning: c.meaning,
      collocations: c.collocations,
      bestContexts: c.best_contexts,
      examples: [c.example_from_answer, ...(c.context_examples || [])].filter(Boolean),
      topicLabel: studyPkg.topic_label || promptTitle,
      usageNote: c.usage_note,
    }));
  }, [studyPkg, promptTitle]);

  const micItems: LabMicDrillItem[] = useMemo(
    () =>
      carouselItems.map((c) => ({
        id: c.id,
        term: c.term,
        ipaUs: c.ipaUs,
        meaning: c.meaning,
        example: c.examples[0] || '',
      })),
    [carouselItems]
  );

  const savedCardIds = useMemo(() => {
    const terms = new Set(
      (snapshot.customVocab || [])
        .filter((cv) => cv.skill === 'speaking')
        .map((cv) => cv.term.toLowerCase().trim())
    );
    return new Set(
      carouselItems.filter((c) => terms.has(c.term.toLowerCase().trim())).map((c) => c.id)
    );
  }, [snapshot.customVocab, carouselItems]);

  const handleSaveCard = async (item: LabVocabCardItem) => {
    const slug = item.term.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
    await upsertCustomVocab({
      id: `cv:spstudy:${slug}`,
      term: item.term,
      phonetic: item.ipaUs,
      senses: [
        {
          part_of_speech: item.pos,
          register: item.register,
          meaning: item.meaning,
          example: item.examples[0] || '',
          collocations: item.collocations,
        },
      ],
      personalNote: item.bestContexts?.length
        ? `Best contexts: ${item.bestContexts.join(', ')}`
        : `${item.cefr} · ${item.topicLabel}`,
      skill: 'speaking',
      contextLabel: `Speaking ${part.toUpperCase()}`,
    });
    playCorrect();
    showToast(`Saved "${item.term}" to Speaking vocabulary & Review`);
  };

  const activePartExercises = studyPkg?.per_part_exercises[activePartIdx] || null;
  const activeDndData = useMemo(() => {
    if (!activePartExercises) return null;
    const built = buildDragDropFromPack({
      unit_id: `part-${activePartExercises.part_id}`,
      drag_and_drop: activePartExercises.drag_and_drop,
      missing_word: [],
      grammar_cloze: [],
      context_transfer: [],
    });
    if (!built) return null;
    return {
      ...built,
      title:
        part === 'part2'
          ? `Part ${activePartExercises.part_id}: ${activePartExercises.cue_title}`
          : 'Fill in the blanks',
      subtitle: '',
    };
  }, [activePartExercises, part]);

  const isBusy = Boolean((prepJob && !prepJob.done) || (genJob && !genJob.done));

  return (
    <div className="page-content wide stack-lg lab-mode-speaking">
      {/* Compact Header */}
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <h1>Speaking Study</h1>
          <div className="segmented" aria-label="Speaking part">
            <button
              type="button"
              className={part === 'part1' ? 'active' : ''}
              onClick={() => switchPart('part1')}
            >
              Part 1
            </button>
            <button
              type="button"
              className={part === 'part2' ? 'active' : ''}
              onClick={() => switchPart('part2')}
            >
              Part 2
            </button>
            <button
              type="button"
              className={part === 'part3' ? 'active' : ''}
              onClick={() => switchPart('part3')}
            >
              Part 3
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="lab-text-action" onClick={() => loadSample('part1')}>
            Sample P1
          </button>
          <button type="button" className="lab-text-action" onClick={() => loadSample('part2')}>
            Sample P2
          </button>
          <button type="button" className="lab-text-action" onClick={() => loadSample('part3')}>
            Sample P3
          </button>
        </div>
      </div>

      {/* Input Glass Card (2 Buttons Only: Prepare + Generate Exercises) */}
      <section className="lab-dnd-card stack-md">
        <input
          type="text"
          value={promptTitle}
          onChange={(e) => setPromptTitle(e.target.value)}
          placeholder="Prompt..."
        />

        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <textarea
            rows={part === 'part2' ? 6 : 4}
            value={rawAnswer}
            onChange={(e) => {
              setRawAnswer(e.target.value);
              setPrepared(null);
            }}
            placeholder="Paste or dictate your polished answer..."
            style={{ flex: 1 }}
          />
          <DictateButton
            onTranscriptCommit={(chunk) => {
              setRawAnswer((p) => (p.trim() ? `${p.trim()} ${chunk}` : chunk));
              setPrepared(null);
            }}
          />
        </div>

        {/* Target Vocab & Structures */}
        <div className="stack-xs">
          {targets.length > 0 && (
            <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
              {targets.map((t) => (
                <span key={t} className="lab-tag-pink">
                  <span>{t}</span>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: 0, minHeight: 'auto', color: 'inherit' }}
                    onClick={() => removeTarget(t)}
                    aria-label={`Remove ${t}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addTarget();
                }
              }}
              placeholder="Add vocab or structure..."
              style={{ flex: 1, minWidth: 220 }}
            />
            <button type="button" className="lab-btn-quiet" onClick={() => addTarget()}>
              <Plus size={14} />
              Add
            </button>
          </div>
        </div>

        {/* 2-Button Action Row */}
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', paddingTop: 4 }}>
          <button
            type="button"
            className="lab-btn pinks"
            disabled={!rawAnswer.trim() || isBusy}
            onClick={handlePrepare}
          >
            <Sparkles size={15} />
            {part === 'part2' ? 'Prepare & Divide' : 'Prepare'}
          </button>

          <button
            type="button"
            className="lab-btn brown"
            disabled={!rawAnswer.trim() || isBusy}
            onClick={handleGenerate}
          >
            <Layers size={15} />
            Generate Exercises
          </button>
        </div>

        {prepJob && (
          <BearProgressBar
            kind="speaking"
            progress={prepJob.progress}
            label={prepJob.label}
            done={prepJob.done}
          />
        )}
        {genJob && (
          <BearProgressBar
            kind="speaking"
            progress={genJob.progress}
            label={genJob.label}
            done={genJob.done}
          />
        )}
        {errMsg && (
          <div className="pill pill-rose" style={{ fontSize: 13 }}>
            {errMsg}
          </div>
        )}
      </section>

      {/* Cleanup, Structure Review & Part 2 Divider Preview */}
      {prepared && (
        <section className="lab-dnd-card stack-md">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {!prepared.had_text_fixes && !prepared.had_target_fixes ? (
              <span className="lab-tag-jade">
                <Check size={13} />
                No fixes needed
              </span>
            ) : (
              <>
                {prepared.had_text_fixes && (
                  <span className="lab-tag-pink">
                    {prepared.text_edits.length} cleanup fix{prepared.text_edits.length > 1 ? 'es' : ''}
                  </span>
                )}
                {prepared.had_target_fixes && (
                  <span className="lab-tag-pink">
                    Structure fixed
                  </span>
                )}
              </>
            )}

            {part === 'part2' && (
              <span className="lab-tag-neutral">{prepared.parts.length} parts</span>
            )}
          </div>

          {/* Structure / Vocab Fixes Alert */}
          {prepared.target_reviews.some((r) => r.changed) && (
            <div className="stack-xs">
              {prepared.target_reviews
                .filter((r) => r.changed)
                .map((r, i) => (
                  <div key={i} className="lab-notes-box">
                    <div style={{ fontSize: 13.5, color: '#3f2a26' }}>
                      <span style={{ textDecoration: 'line-through', opacity: 0.6 }}>{r.original}</span>{' '}
                      → <strong>{r.fixed}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {r.reason}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {/* Text Cleanup Diffs */}
          {prepared.text_edits.length > 0 && (
            <div className="stack-xs">
              {prepared.text_edits.map((ed, i) => (
                <div key={i} className="lab-dnd-row" style={{ padding: '10px 14px', fontSize: 13.5 }}>
                  <span style={{ textDecoration: 'line-through', opacity: 0.6 }}>{ed.original}</span>{' '}
                  → <strong>{ed.corrected}</strong>{' '}
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    ({ed.reason})
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Part 2 Divided Blocks */}
          {part === 'part2' && prepared.parts.length > 1 && (
            <div className="grid-2" style={{ gap: 12 }}>
              {prepared.parts.map((p) => (
                <div key={p.part_id} className="lab-dnd-row stack-xs">
                  <div className="row-between">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="lab-tag-pill">Part {p.part_id}</span>
                      <strong style={{ fontSize: 13.5 }}>{p.cue_title}</strong>
                    </div>
                    <span className="lab-tag-neutral">{p.word_count}w</span>
                  </div>
                  <p style={{ fontSize: 14, lineHeight: 1.6 }}>{p.text}</p>
                </div>
              ))}
            </div>
          )}

          {/* 1-Tap Suggested Vocab & Structures */}
          {prepared.suggested_targets.length > 0 && (
            <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>
                Tap to add:
              </span>
              {prepared.suggested_targets
                .filter((s) => !targets.some((t) => t.toLowerCase() === s.toLowerCase()))
                .map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="lab-btn-quiet"
                    style={{ padding: '5px 12px', fontSize: 12.5 }}
                    onClick={() => addTarget(s)}
                  >
                    <Plus size={12} />
                    {s}
                  </button>
                ))}
            </div>
          )}
        </section>
      )}

      {/* Generated Self-Study Package */}
      {studyPkg && (
        <section className="stack-lg">
          <div className="segmented" style={{ width: 'fit-content' }}>
            <button
              type="button"
              className={activeView === 'cards' ? 'active' : ''}
              onClick={() => setActiveView('cards')}
            >
              Cards ({carouselItems.length})
            </button>
            <button
              type="button"
              className={activeView === 'match' ? 'active' : ''}
              onClick={() => setActiveView('match')}
            >
              Match
            </button>
            <button
              type="button"
              className={activeView === 'speak' ? 'active' : ''}
              onClick={() => setActiveView('speak')}
            >
              <Mic size={13} />
              Speak
            </button>
            <button
              type="button"
              className={activeView === 'practice' ? 'active' : ''}
              onClick={() => setActiveView('practice')}
            >
              Practice
            </button>
            <button
              type="button"
              className={activeView === 'transfer' ? 'active' : ''}
              onClick={() => setActiveView('transfer')}
            >
              Transfer
            </button>
          </div>

          {activeView === 'cards' && (
            <LabVocabCarousel
              listName={`Speaking ${part.toUpperCase()}`}
              items={carouselItems}
              savedIds={savedCardIds}
              onSaveToDeck={handleSaveCard}
            />
          )}

          {activeView === 'match' && <LabMatchingCard pairs={studyPkg.meaning_matching} />}

          {activeView === 'speak' && <LabMicDrillCard items={micItems} />}

          {activeView === 'practice' && (
            <div className="stack-lg">
              {studyPkg.per_part_exercises.length > 1 && (
                <div className="segmented" style={{ width: 'fit-content' }}>
                  {studyPkg.per_part_exercises.map((pe, idx) => (
                    <button
                      key={pe.part_id}
                      type="button"
                      className={activePartIdx === idx ? 'active' : ''}
                      onClick={() => setActivePartIdx(idx)}
                    >
                      Part {pe.part_id}
                    </button>
                  ))}
                </div>
              )}

              {activeDndData && (
                <LabDragDropCard key={`dnd-${activePartIdx}`} data={activeDndData} />
              )}

              {activePartExercises && activePartExercises.missing_word.length > 0 && (
                <LabMissingWordCard
                  key={`mw-${activePartIdx}`}
                  items={activePartExercises.missing_word}
                />
              )}

              {activePartExercises && activePartExercises.grammar_cloze.length > 0 && (
                <LabGrammarClozeCard
                  key={`gc-${activePartIdx}`}
                  items={activePartExercises.grammar_cloze}
                />
              )}
            </div>
          )}

          {activeView === 'transfer' && (
            <LabContextTransferCard items={studyPkg.context_transfer} />
          )}
        </section>
      )}
    </div>
  );
}
