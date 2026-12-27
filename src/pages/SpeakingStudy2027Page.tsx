/**
 * SpeakingStudy2027Page.tsx
 *
 * Streamlined Speaking Self-Study Package (Parts 1, 2, 3) in Version 5 Design:
 *  - Persistent Speaking Study Bank + auto-saved vocabulary cards & audio clips
 *  - Whole-answer & per-part Gemini Neural TTS audio (Listen + Download .wav + Save to Inventory)
 *  - Two learner modes:
 *      a) "Help me find good language" (i & i+1 upgrade advisor based on level, goal & recent weaknesses)
 *      b) "I'll type my own language" (reviews & fixes chosen vocab & structures + optional upgrades)
 *    Waits for learner to accept each/all changes & pick phrases before generating exercises!
 *  - Reuses existing side-by-side MatchingExercise (click + drag-and-drop + musical scale)
 *  - Full exercise suite: Cards, Match, Speak, Practice (Whole-Part Drag & Drop, Missing Word,
 *    Weakness-Driven Grammar Cloze), Whole Part, Whole Prompt, and Full-Coverage Context Transfer.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  FolderOpen,
  Layers,
  Mic,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import { loadPastMistakes, loadPerformanceBank } from '../data/performanceBank2027';
import {
  runSpeakingPrepare,
  runSpeakingStudyGenerator,
  type LanguageUpgradeSuggestion,
  type LearnerSelectionMode,
  type PreparedSpeakingPart,
  type SpeakingPartMode,
  type SpeakingPrepareResult,
  type SpeakingStudyPackage,
} from '../utils/speakingStudyPipeline';
import {
  deleteSpeakingStudyPack,
  exportSpeakingStudyBankJson,
  loadSpeakingStudyBank,
  togglePackSectionDone,
  upsertSpeakingStudyPack,
  type SavedAudioClipMeta,
  type SavedSpeakingStudyPack,
  type StudySectionKey,
} from '../data/speakingStudyBank2027';
import { downloadTtsAudio } from '../utils/speechService';
import { SpeakButton } from '../components/SpeakButton';
import { MatchingExercise } from '../components/exercises/MatchingExercise';
import {
  LabVocabCarousel,
  type LabVocabCardItem,
} from '../components/lab2027/LabVocabCarousel';
import { LabMicDrillCard, type LabMicDrillItem } from '../components/lab2027/LabMicDrillCard';
import { LabDragDropCard } from '../components/lab2027/LabDragDropCard';
import {
  buildDragDropFromPack,
  LabContextTransferCard,
  LabGrammarClozeCard,
  LabMissingWordCard,
} from '../components/lab2027/LabMissingAndClozeCards';
import { DictateButton } from '../components/DictateButton';
import { VoiceRecordTranscribeButton } from '../components/VoiceRecordTranscribeButton';
import { BearProgressBar } from '../components/BearProgressBar';
import { playCorrect } from '../utils/soundEngine';
import type { LanguageItem, MatchingOption } from '../types/curriculum';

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

const LEVEL_OPTIONS = ['Band 5.0', 'Band 5.5', 'Band 6.0', 'Band 6.5', 'Band 7.0', 'Band 7.5+'];
const GOAL_OPTIONS = ['Band 6.5', 'Band 7.0', 'Band 7.5', 'Band 8.0', 'Band 8.5+'];

function applyTextReplacement(text: string, from: string, to: string): string {
  if (!from || !to) return text;
  const idx = text.toLowerCase().indexOf(from.toLowerCase());
  if (idx === -1) return text;
  return text.slice(0, idx) + to + text.slice(idx + from.length);
}

export function SpeakingStudy2027Page() {
  const { snapshot, upsertCustomVocab, activeGradingJobs, runGradingJob, showToast } =
    useLearner();

  // Pull learner's latest Speaking band + recurring weaknesses automatically from Performance Bank & Error Log
  const learnerProfile = useMemo(() => {
    const sessions = loadPerformanceBank();
    const pastMistakes = loadPastMistakes();
    const latestSp = sessions.find((s) => s.module.startsWith('SP'));
    const band = latestSp?.overall_band;
    const detectedLevel =
      band !== undefined
        ? band >= 7.5
          ? 'Band 7.5+'
          : `Band ${(Math.round(band * 2) / 2).toFixed(1)}`
        : 'Band 6.0';
    const weaknessList: string[] = [];
    for (const m of pastMistakes.filter((x) => x.module.startsWith('SP')).slice(0, 6)) {
      const label = m.why || m.quote;
      if (label) weaknessList.push(`${m.error_type}: ${label.slice(0, 70)}`);
    }
    for (const e of (snapshot.errorLogs || []).filter((x) => x.skill === 'speaking').slice(0, 4)) {
      const label = e.takeaway || e.fix || e.problem;
      if (label) weaknessList.push(`${e.category}: ${label.slice(0, 70)}`);
    }
    return {
      detectedLevel,
      recentWeaknesses: weaknessList.slice(0, 8),
    };
  }, [snapshot.errorLogs]);

  // Persistent Bank State
  const [bank, setBank] = useState<SavedSpeakingStudyPack[]>(() => loadSpeakingStudyBank());
  const [activePackId, setActivePackId] = useState<string | null>(() => {
    const initial = loadSpeakingStudyBank();
    return initial[0]?.id ?? null;
  });
  const [showBank, setShowBank] = useState(false);
  const [bankFilter, setBankFilter] = useState<'all' | SpeakingPartMode>('all');

  const initialPack = bank.find((p) => p.id === activePackId) || null;

  const [part, setPart] = useState<SpeakingPartMode>(initialPack?.part ?? 'part2');
  const [selectionMode, setSelectionMode] = useState<LearnerSelectionMode>('guided');
  const [currentLevel, setCurrentLevel] = useState<string>(learnerProfile.detectedLevel);
  const [targetGoal, setTargetGoal] = useState<string>('Band 7.5');

  const [promptTitle, setPromptTitle] = useState(initialPack?.promptTitle ?? SAMPLES.part2.prompt);
  const [rawAnswer, setRawAnswer] = useState(initialPack?.rawAnswer ?? SAMPLES.part2.answer);
  const [targets, setTargets] = useState<string[]>(initialPack?.targets ?? SAMPLES.part2.targets);
  const [targetInput, setTargetInput] = useState('');

  const [prepared, setPrepared] = useState<SpeakingPrepareResult | null>(
    initialPack?.prepared ?? null
  );
  const [acceptedUpgradeIds, setAcceptedUpgradeIds] = useState<Record<string, boolean>>({});
  const [studyPkg, setStudyPkg] = useState<SpeakingStudyPackage | null>(
    initialPack?.studyPkg ?? null
  );
  const [activeView, setActiveView] = useState<StudySectionKey>('cards');
  const [activePartIdx, setActivePartIdx] = useState(0);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [wholePartDrafts, setWholePartDrafts] = useState<Record<number, string>>({});
  const [wholePromptDraft, setWholePromptDraft] = useState('');
  const [showWholeModel, setShowWholeModel] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const prepJob = activeGradingJobs.find((j) => j.id === 'spstudy:prepare');
  const genJob = activeGradingJobs.find((j) => j.id === 'spstudy:generate');

  const activePack = useMemo(
    () => bank.find((p) => p.id === activePackId) || null,
    [bank, activePackId]
  );

  useEffect(() => {
    const onStorage = () => setBank(loadSpeakingStudyBank());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const openSavedPack = (pack: SavedSpeakingStudyPack) => {
    setActivePackId(pack.id);
    setPart(pack.part);
    setPromptTitle(pack.promptTitle);
    setRawAnswer(pack.rawAnswer);
    setTargets(pack.targets);
    setPrepared(pack.prepared);
    setAcceptedUpgradeIds({});
    setStudyPkg(pack.studyPkg);
    setActiveView('cards');
    setActivePartIdx(0);
    setErrMsg(null);
    setShowBank(false);
  };

  const startNewPrompt = (nextPart: SpeakingPartMode = part) => {
    setActivePackId(null);
    setPart(nextPart);
    setPromptTitle('');
    setRawAnswer('');
    setTargets([]);
    setTargetInput('');
    setPrepared(null);
    setAcceptedUpgradeIds({});
    setStudyPkg(null);
    setActivePartIdx(0);
    setWholePartDrafts({});
    setWholePromptDraft('');
    setErrMsg(null);
    setShowBank(false);
  };

  const switchPart = (nextPart: SpeakingPartMode) => {
    setPart(nextPart);
    setPrepared(null);
    setAcceptedUpgradeIds({});
    setStudyPkg(null);
    setActivePackId(null);
    setActivePartIdx(0);
    setErrMsg(null);
  };

  const loadSample = (p: SpeakingPartMode) => {
    setActivePackId(null);
    setPart(p);
    setPromptTitle(SAMPLES[p].prompt);
    setRawAnswer(SAMPLES[p].answer);
    setTargets(selectionMode === 'manual' ? SAMPLES[p].targets : []);
    setPrepared(null);
    setAcceptedUpgradeIds({});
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

  /** Compute live answer text + parts after applying any accepted i+1 upgrades */
  const effectivePreparedParts: PreparedSpeakingPart[] = useMemo(() => {
    if (!prepared) return [];
    const accepted = (prepared.recommended_upgrades || []).filter(
      (u) => acceptedUpgradeIds[u.id]
    );
    if (accepted.length === 0) return prepared.parts;
    return prepared.parts.map((p) => {
      let txt = p.text;
      for (const u of accepted) {
        txt = applyTextReplacement(txt, u.original_span, u.upgraded_span);
      }
      return {
        ...p,
        text: txt,
        word_count: txt.trim().split(/\s+/).filter(Boolean).length,
      };
    });
  }, [prepared, acceptedUpgradeIds]);

  const effectiveFullText = useMemo(() => {
    if (effectivePreparedParts.length > 0) {
      return effectivePreparedParts.map((p) => p.text).join(' ');
    }
    return rawAnswer.trim();
  }, [effectivePreparedParts, rawAnswer]);

  const toggleUpgrade = (u: LanguageUpgradeSuggestion) => {
    const nextOn = !acceptedUpgradeIds[u.id];
    setAcceptedUpgradeIds((prev) => ({ ...prev, [u.id]: nextOn }));
    if (nextOn) {
      addTarget(u.target_phrase);
    } else {
      removeTarget(u.target_phrase);
    }
  };

  const acceptAllUpgrades = () => {
    if (!prepared) return;
    const nextMap: Record<string, boolean> = { ...acceptedUpgradeIds };
    for (const u of prepared.recommended_upgrades || []) {
      nextMap[u.id] = true;
      addTarget(u.target_phrase);
    }
    setAcceptedUpgradeIds(nextMap);
    playCorrect();
  };

  const selectAllSuggestedTargets = () => {
    if (!prepared) return;
    for (const s of prepared.suggested_targets || []) {
      addTarget(s);
    }
    playCorrect();
  };

  const handleDownloadAudio = async (text: string, label: string, key: string) => {
    setDownloadingKey(key);
    try {
      const ok = await downloadTtsAudio(text, label);
      if (ok) showToast(`Downloaded ${label}.wav`);
      else showToast('Could not generate audio. Check Gemini API key.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleSaveAudioToInventory = (label: string, text: string) => {
    if (!activePack) {
      showToast('Generate exercises first so this audio saves inside your Study Bank.');
      return;
    }
    const existing = activePack.savedAudios || [];
    if (existing.some((a) => a.label === label && a.text === text)) {
      showToast('Already saved in your Audio Inventory');
      return;
    }
    const clip: SavedAudioClipMeta = {
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      text,
      savedAt: new Date().toISOString(),
    };
    const updatedPack: SavedSpeakingStudyPack = {
      ...activePack,
      updatedAt: new Date().toISOString(),
      savedAudios: [...existing, clip],
    };
    const nextBank = upsertSpeakingStudyPack(updatedPack);
    setBank(nextBank);
    playCorrect();
    showToast(`Saved "${label}" to Audio Inventory`);
  };

  const handlePrepare = async () => {
    if (!rawAnswer.trim()) return;
    setErrMsg(null);
    setStudyPkg(null);
    setAcceptedUpgradeIds({});
    try {
      await runGradingJob(
        'spstudy:prepare',
        'speaking',
        part === 'part2' ? 'Cleaning, dividing & advising...' : 'Checking answer & advising...',
        async () => {
          const res = await runSpeakingPrepare({
            part,
            selectionMode,
            currentLevel,
            targetGoal,
            recentWeaknesses: learnerProfile.recentWeaknesses,
            promptTitle: promptTitle.trim() || `Speaking ${part.toUpperCase()}`,
            rawAnswer: rawAnswer.trim(),
            selectedTargets: selectionMode === 'manual' ? targets : [],
          });
          setPrepared(res);
          setRawAnswer(res.cleaned_text);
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
        'Generating cards & full exercise suite...',
        async () => {
          let activePrepared = prepared;
          let activeParts = effectivePreparedParts;
          let activeTargets = [...targets];
          const cleanPrompt = promptTitle.trim() || `Speaking ${part.toUpperCase()}`;

          if (!activePrepared) {
            activePrepared = await runSpeakingPrepare({
              part,
              selectionMode,
              currentLevel,
              targetGoal,
              recentWeaknesses: learnerProfile.recentWeaknesses,
              promptTitle: cleanPrompt,
              rawAnswer: rawAnswer.trim(),
              selectedTargets: selectionMode === 'manual' ? targets : [],
            });
            setPrepared(activePrepared);
            setRawAnswer(activePrepared.cleaned_text);
            activeParts = activePrepared.parts;
            if (activePrepared.had_target_fixes) {
              const fixMap = new Map(
                activePrepared.target_reviews
                  .filter((r) => r.changed && r.fixed.trim())
                  .map((r) => [r.original.toLowerCase(), r.fixed.trim()])
              );
              activeTargets = activeTargets.map((t) => fixMap.get(t.toLowerCase()) || t);
            }
          }

          if (activeTargets.length === 0 && activePrepared.suggested_targets.length > 0) {
            activeTargets = activePrepared.suggested_targets.slice(0, 6);
            setTargets(activeTargets);
          }

          const finalParts =
            activeParts.length > 0 ? activeParts : activePrepared.parts;
          const finalFullText = finalParts.map((p) => p.text).join(' ');

          const pkg = await runSpeakingStudyGenerator({
            part,
            currentLevel,
            targetGoal,
            recentWeaknesses: learnerProfile.recentWeaknesses,
            promptTitle: cleanPrompt,
            parts: finalParts,
            selectedTargets: activeTargets,
          });

          // Auto-save ALL generated vocabulary cards straight into Speaking New Vocabulary + SR!
          for (const c of pkg.language_cards) {
            const slug = c.term.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
            await upsertCustomVocab({
              id: `cv:spstudy:${slug}`,
              term: c.term,
              phonetic: c.ipa_us,
              senses: [
                {
                  part_of_speech: c.pos,
                  register: c.register,
                  meaning: c.meaning,
                  example: c.example_from_answer || c.context_examples[0] || '',
                  collocations: c.collocations,
                },
              ],
              personalNote: c.best_contexts?.length
                ? `Best contexts: ${c.best_contexts.join(', ')}`
                : `${c.cefr} · ${pkg.topic_label || cleanPrompt}`,
              skill: 'speaking',
              contextLabel: `Speaking ${part.toUpperCase()}`,
            });
          }

          // Auto-save whole answer + per-part audio clips into the Study Bank pack
          const now = new Date().toISOString();
          const autoAudios: SavedAudioClipMeta[] = [
            {
              id: `aud_full_${Date.now()}`,
              label: `Whole ${part.toUpperCase()} Answer`,
              text: finalFullText,
              savedAt: now,
            },
            ...(finalParts.length > 1
              ? finalParts.map((fp) => ({
                  id: `aud_p${fp.part_id}_${Date.now()}`,
                  label: `Part ${fp.part_id}: ${fp.cue_title}`,
                  text: fp.text,
                  savedAt: now,
                }))
              : []),
          ];

          const packId = activePackId || `sppack_${Date.now()}`;
          const savedPack: SavedSpeakingStudyPack = {
            id: packId,
            createdAt: activePack?.createdAt || now,
            updatedAt: now,
            part,
            promptTitle: cleanPrompt,
            rawAnswer: finalFullText,
            targets: activeTargets,
            prepared: {
              ...activePrepared,
              cleaned_text: finalFullText,
              parts: finalParts,
            },
            studyPkg: pkg,
            completedSections: activePack?.completedSections || {},
            savedAudios: autoAudios,
          };

          const updatedBank = upsertSpeakingStudyPack(savedPack);
          setBank(updatedBank);
          setActivePackId(packId);
          setRawAnswer(finalFullText);
          setStudyPkg(pkg);
          setActiveView('cards');
          setActivePartIdx(0);
          playCorrect();
          showToast(
            `Saved pack & ${pkg.language_cards.length} vocab cards to Bank & Review`
          );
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

  // Adapt ALL meaning_matching pairs directly into our existing side-by-side MatchingExercise!
  const matchingProps = useMemo(() => {
    if (!studyPkg || studyPkg.meaning_matching.length === 0) return null;
    const unitKey = activePackId || `spstudy_${part}`;
    const language: LanguageItem[] = studyPkg.meaning_matching.map((p, idx) => ({
      id: `${unitKey}_m_${idx}`,
      target: p.term,
      surface_answer: p.term,
      recall_prompt: p.meaning,
      meaning: p.meaning,
      example: '',
      register: '',
    }));
    const options: MatchingOption[] = studyPkg.meaning_matching.map((p, idx) => ({
      label: String.fromCharCode(65 + (idx % 26)) + (idx >= 26 ? String(idx) : ''),
      meaning: p.meaning,
      target_id: `${unitKey}_m_${idx}`,
    }));
    const matchingKey: Record<string, string> = {};
    language.forEach((l, idx) => {
      matchingKey[l.id] = options[idx].label;
    });
    return { unitKey, language, options, matchingKey };
  }, [studyPkg, activePackId, part]);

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

  const handleToggleSectionDone = (section: StudySectionKey) => {
    if (!activePackId) return;
    const updated = togglePackSectionDone(activePackId, section);
    setBank(updated);
    playCorrect();
  };

  const handleDeletePack = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = deleteSpeakingStudyPack(id);
    setBank(updated);
    if (activePackId === id) {
      if (updated[0]) openSavedPack(updated[0]);
      else startNewPrompt(part);
    }
  };

  const filteredBank = useMemo(
    () => (bankFilter === 'all' ? bank : bank.filter((p) => p.part === bankFilter)),
    [bank, bankFilter]
  );

  const activePartExercises = studyPkg?.per_part_exercises[activePartIdx] || null;
  const activePartModel = effectivePreparedParts[activePartIdx] || null;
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

  const studyTabs: StudySectionKey[] =
    part === 'part2' && (studyPkg?.per_part_exercises.length || 0) > 1
      ? ['cards', 'match', 'speak', 'practice', 'whole_part', 'whole_prompt', 'transfer']
      : ['cards', 'match', 'speak', 'practice', 'whole_prompt', 'transfer'];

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

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="lab-btn-quiet"
            onClick={() => setShowBank((v) => !v)}
          >
            <FolderOpen size={14} />
            Study Bank ({bank.length})
          </button>

          <button
            type="button"
            className="lab-btn-quiet"
            onClick={() => startNewPrompt(part)}
          >
            <Plus size={14} />
            New Prompt
          </button>

          <button type="button" className="lab-text-action" onClick={() => loadSample('part1')}>
            P1
          </button>
          <button type="button" className="lab-text-action" onClick={() => loadSample('part2')}>
            P2
          </button>
          <button type="button" className="lab-text-action" onClick={() => loadSample('part3')}>
            P3
          </button>
        </div>
      </div>

      {/* Saved Speaking Study Bank + Audio Inventory Drawer */}
      {showBank && (
        <section className="lab-dnd-card stack-md">
          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 16 }}>Saved Study Bank ({bank.length})</strong>
              <div className="segmented">
                {(['all', 'part1', 'part2', 'part3'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={bankFilter === f ? 'active' : ''}
                    onClick={() => setBankFilter(f)}
                  >
                    {f === 'all' ? 'All' : f.replace('part', 'P')}
                  </button>
                ))}
              </div>
            </div>

            {bank.length > 0 && (
              <button
                type="button"
                className="lab-btn-quiet"
                onClick={() => exportSpeakingStudyBankJson(bank)}
              >
                <Download size={14} />
                Export JSON
              </button>
            )}
          </div>

          {filteredBank.length === 0 ? (
            <p className="muted" style={{ fontSize: 13.5 }}>
              No saved prompts yet.
            </p>
          ) : (
            <div className="stack-xs">
              {filteredBank.map((pack) => {
                const doneCount = Object.values(pack.completedSections || {}).filter(Boolean).length;
                const isSelected = pack.id === activePackId;
                return (
                  <div
                    key={pack.id}
                    className="lab-dnd-row stack-xs"
                    style={{
                      cursor: 'pointer',
                      borderColor: isSelected ? '#c32d5b' : '#f1eaed',
                      background: isSelected ? '#fffafa' : '#ffffff',
                    }}
                    onClick={() => openSavedPack(pack)}
                  >
                    <div className="row-between" style={{ gap: 8 }}>
                      <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                        <span className="lab-tag-pill">{pack.part.toUpperCase()}</span>
                        <strong style={{ fontSize: 14.5 }}>{pack.promptTitle}</strong>
                        <span className="lab-tag-neutral">
                          {pack.studyPkg.language_cards.length} cards
                        </span>
                        <span className="lab-tag-neutral">{doneCount} done</span>
                      </div>

                      <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
                        <SpeakButton text={pack.rawAnswer} title="Listen to whole answer" />
                        <button
                          type="button"
                          className="ghost"
                          style={{ padding: 6 }}
                          onClick={() =>
                            handleDownloadAudio(pack.rawAnswer, pack.promptTitle, `dl_${pack.id}`)
                          }
                          disabled={downloadingKey === `dl_${pack.id}`}
                          title="Download whole answer audio (.wav)"
                        >
                          <Download size={14} />
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          style={{ padding: 6 }}
                          onClick={(e) => handleDeletePack(pack.id, e)}
                          title="Delete saved prompt"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {pack.savedAudios && pack.savedAudios.length > 0 && (
                      <div
                        className="row"
                        style={{ gap: 6, flexWrap: 'wrap' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {pack.savedAudios.map((aud) => (
                          <span key={aud.id} className="lab-ipa-pill" style={{ padding: '2px 8px 2px 10px' }}>
                            <span style={{ fontSize: 11.5 }}>{aud.label}</span>
                            <SpeakButton text={aud.text} size={12} title={`Listen: ${aud.label}`} />
                            <button
                              type="button"
                              className="ghost"
                              style={{ padding: 3 }}
                              onClick={() => handleDownloadAudio(aud.text, aud.label, aud.id)}
                              disabled={downloadingKey === aud.id}
                              title={`Download ${aud.label}.wav`}
                            >
                              <Download size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Input Glass Card (2 Modes + 2 Buttons) */}
      <section className="lab-dnd-card stack-md">
        {/* Two Learner Options + Level / Goal */}
        <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented" aria-label="Language selection mode">
            <button
              type="button"
              className={selectionMode === 'guided' ? 'active' : ''}
              onClick={() => {
                setSelectionMode('guided');
                setPrepared(null);
              }}
            >
              Help me find good language
            </button>
            <button
              type="button"
              className={selectionMode === 'manual' ? 'active' : ''}
              onClick={() => {
                setSelectionMode('manual');
                setPrepared(null);
              }}
            >
              I'll type my own language
            </button>
          </div>

          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <select
              value={currentLevel}
              onChange={(e) => setCurrentLevel(e.target.value)}
              aria-label="Current level"
              style={{ padding: '6px 32px 6px 12px', fontSize: 12.5 }}
            >
              {LEVEL_OPTIONS.map((lv) => (
                <option key={lv} value={lv}>
                  Now: {lv}
                </option>
              ))}
            </select>
            <select
              value={targetGoal}
              onChange={(e) => setTargetGoal(e.target.value)}
              aria-label="Target goal"
              style={{ padding: '6px 32px 6px 12px', fontSize: 12.5 }}
            >
              {GOAL_OPTIONS.map((gl) => (
                <option key={gl} value={gl}>
                  Goal: {gl}
                </option>
              ))}
            </select>
          </div>
        </div>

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
            placeholder="Paste or dictate your answer..."
            style={{ flex: 1 }}
          />
          <DictateButton
            onTranscriptCommit={(chunk) => {
              setRawAnswer((p) => (p.trim() ? `${p.trim()} ${chunk}` : chunk));
              setPrepared(null);
            }}
          />
        </div>

        {/* Manual Target Language Picker (always visible in Manual mode, or once targets exist) */}
        {(selectionMode === 'manual' || targets.length > 0) && (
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
        )}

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

      {/* Step 1.5: Review Fixes, i+1 Upgrades, Whole + Per-Part Audio & Pick Language */}
      {prepared && (
        <section className="lab-dnd-card stack-md">
          {/* Status + Whole Answer Audio Controls */}
          <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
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
                      {prepared.text_edits.length} cleanup fix
                      {prepared.text_edits.length > 1 ? 'es' : ''}
                    </span>
                  )}
                  {prepared.had_target_fixes && (
                    <span className="lab-tag-pink">Structure fixed</span>
                  )}
                </>
              )}

              {part === 'part2' && (
                <span className="lab-tag-neutral">{effectivePreparedParts.length} parts</span>
              )}
            </div>

            {/* Whole Answer Audio Bar */}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <SpeakButton text={effectiveFullText} label="Listen all" title="Listen to whole answer" />
              <button
                type="button"
                className="lab-btn-quiet"
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                disabled={downloadingKey === 'whole_answer'}
                onClick={() =>
                  handleDownloadAudio(
                    effectiveFullText,
                    `${part}_${promptTitle || 'answer'}`,
                    'whole_answer'
                  )
                }
              >
                <Download size={13} />
                {downloadingKey === 'whole_answer' ? 'Preparing...' : 'Download .wav'}
              </button>
              {activePack && (
                <button
                  type="button"
                  className="lab-btn-quiet"
                  style={{ padding: '6px 12px', fontSize: 12.5 }}
                  onClick={() =>
                    handleSaveAudioToInventory(`Whole ${part.toUpperCase()} Answer`, effectiveFullText)
                  }
                >
                  <Bookmark size={13} />
                  Save audio
                </button>
              )}
            </div>
          </div>

          {/* Structure Fixes */}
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

          {/* Cleanup Diffs */}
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

          {/* i & i+1 Recommended Upgrades (Learner agrees to each or all!) */}
          {prepared.recommended_upgrades && prepared.recommended_upgrades.length > 0 && (
            <div className="stack-xs">
              <div className="row-between" style={{ gap: 8 }}>
                <span className="eyebrow" style={{ color: '#9c2d50' }}>
                  Recommended upgrades ({currentLevel} → {targetGoal})
                </span>
                <button
                  type="button"
                  className="lab-btn-quiet"
                  style={{ padding: '5px 12px', fontSize: 12 }}
                  onClick={acceptAllUpgrades}
                >
                  <Check size={12} />
                  Accept all
                </button>
              </div>

              {prepared.recommended_upgrades.map((u) => {
                const isOn = Boolean(acceptedUpgradeIds[u.id]);
                return (
                  <div
                    key={u.id}
                    className="lab-dnd-row row-between"
                    style={{
                      padding: '10px 14px',
                      cursor: 'pointer',
                      borderColor: isOn ? '#8cc5c0' : '#f1eaed',
                      background: isOn ? '#f4fbf9' : '#ffffff',
                    }}
                    onClick={() => toggleUpgrade(u)}
                  >
                    <div className="stack-xs" style={{ flex: 1 }}>
                      <div className="row" style={{ gap: 7, flexWrap: 'wrap', fontSize: 13.5 }}>
                        <span className="lab-tag-jade">{u.level_tag}</span>
                        <span style={{ textDecoration: 'line-through', opacity: 0.6 }}>
                          {u.original_span}
                        </span>
                        <span>→</span>
                        <strong style={{ color: '#d93668' }}>{u.upgraded_span}</strong>
                      </div>
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        {u.reason}
                      </span>
                    </div>

                    <span className={isOn ? 'lab-tag-jade' : 'lab-tag-neutral'}>
                      {isOn ? 'Accepted' : 'Tap to accept'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Part 2 Divided Blocks (each with its own Listen + Download .wav + Save Audio!) */}
          {part === 'part2' && effectivePreparedParts.length > 1 && (
            <div className="grid-2" style={{ gap: 12 }}>
              {effectivePreparedParts.map((p) => (
                <div key={p.part_id} className="lab-dnd-row stack-xs">
                  <div className="row-between" style={{ gap: 6 }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="lab-tag-pill">Part {p.part_id}</span>
                      <strong style={{ fontSize: 13.5 }}>{p.cue_title}</strong>
                      <span className="lab-tag-neutral">{p.word_count}w</span>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <SpeakButton text={p.text} size={13} title={`Listen to Part ${p.part_id}`} />
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: 4 }}
                        disabled={downloadingKey === `part_${p.part_id}`}
                        onClick={() =>
                          handleDownloadAudio(
                            p.text,
                            `part_${p.part_id}_${p.cue_title}`,
                            `part_${p.part_id}`
                          )
                        }
                        title={`Download Part ${p.part_id} audio (.wav)`}
                      >
                        <Download size={13} />
                      </button>
                      {activePack && (
                        <button
                          type="button"
                          className="ghost"
                          style={{ padding: 4 }}
                          onClick={() =>
                            handleSaveAudioToInventory(`Part ${p.part_id}: ${p.cue_title}`, p.text)
                          }
                          title="Save part audio to inventory"
                        >
                          <Bookmark size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                  <p style={{ fontSize: 14, lineHeight: 1.6 }}>{p.text}</p>
                </div>
              ))}
            </div>
          )}

          {/* Extracted Language Bubbles (Pick Each or Pick All!) */}
          {prepared.suggested_targets.length > 0 && (
            <div className="stack-xs">
              <div className="row-between" style={{ gap: 8 }}>
                <span className="muted" style={{ fontSize: 12.5, fontWeight: 700 }}>
                  Pick language to study ({targets.length} selected):
                </span>
                <button
                  type="button"
                  className="lab-btn-quiet"
                  style={{ padding: '5px 12px', fontSize: 12 }}
                  onClick={selectAllSuggestedTargets}
                >
                  <Plus size={12} />
                  Pick all
                </button>
              </div>
              <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                {prepared.suggested_targets.map((s) => {
                  const chosen = targets.some((t) => t.toLowerCase() === s.toLowerCase());
                  return (
                    <button
                      key={s}
                      type="button"
                      className="lab-btn-quiet"
                      style={{
                        padding: '5px 13px',
                        fontSize: 12.5,
                        background: chosen ? '#fcf0f3' : '#ffffff',
                        borderColor: chosen ? '#c32d5b' : '#ebe2e6',
                        color: chosen ? '#9c2d50' : '#432f2e',
                      }}
                      onClick={() => (chosen ? removeTarget(s) : addTarget(s))}
                    >
                      {chosen ? <Check size={12} /> : <Plus size={12} />}
                      {s}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Generated Self-Study Package */}
      {studyPkg && (
        <section className="stack-lg">
          <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div className="segmented" style={{ width: 'fit-content' }}>
              {studyTabs.map((sec) => {
                const isDone = Boolean(activePack?.completedSections?.[sec]);
                const label =
                  sec === 'cards'
                    ? `Cards (${carouselItems.length})`
                    : sec === 'match'
                    ? 'Match'
                    : sec === 'speak'
                    ? 'Speak'
                    : sec === 'practice'
                    ? 'Practice'
                    : sec === 'whole_part'
                    ? 'Whole Part'
                    : sec === 'whole_prompt'
                    ? 'Whole Prompt'
                    : 'Transfer';
                return (
                  <button
                    key={sec}
                    type="button"
                    className={activeView === sec ? 'active' : ''}
                    onClick={() => setActiveView(sec)}
                  >
                    {sec === 'speak' && <Mic size={13} />}
                    {label}
                    {isDone && <Check size={12} style={{ color: '#2f6b55' }} />}
                  </button>
                );
              })}
            </div>

            {activePackId && (
              <button
                type="button"
                className={
                  activePack?.completedSections?.[activeView]
                    ? 'lab-btn jades sm'
                    : 'lab-btn-quiet'
                }
                onClick={() => handleToggleSectionDone(activeView)}
              >
                <Check size={14} />
                {activePack?.completedSections?.[activeView] ? 'Done' : 'Mark done'}
              </button>
            )}
          </div>

          {/* 1. LANGUAGE CARDS */}
          {activeView === 'cards' && (
            <LabVocabCarousel
              key={`car-${activePackId || 'new'}`}
              listName={`Speaking ${part.toUpperCase()}`}
              items={carouselItems}
              savedIds={savedCardIds}
              onSaveToDeck={handleSaveCard}
            />
          )}

          {/* 2. SIDE-BY-SIDE MATCHING (Reuses existing MatchingExercise for ALL words & phrases!) */}
          {activeView === 'match' && matchingProps && (
            <div className="lab-dnd-card">
              <MatchingExercise
                topicId={`spstudy_${part}`}
                unitId={matchingProps.unitKey}
                language={matchingProps.language}
                options={matchingProps.options}
                matchingKey={matchingProps.matchingKey}
                onComplete={() => {
                  if (activePackId && !activePack?.completedSections?.match) {
                    handleToggleSectionDone('match');
                  }
                }}
              />
            </div>
          )}

          {/* 3. MIC PRONUNCIATION DRILL */}
          {activeView === 'speak' && (
            <LabMicDrillCard key={`mic-${activePackId || 'new'}`} items={micItems} />
          )}

          {/* 4. PER-PART PRACTICE (Whole-Part Drag & Drop, Missing Word, Weakness-Driven Grammar Cloze) */}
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
                <LabDragDropCard
                  key={`dnd-${activePackId || 'new'}-${activePartIdx}`}
                  data={activeDndData}
                />
              )}

              {activePartExercises && activePartExercises.missing_word.length > 0 && (
                <LabMissingWordCard
                  key={`mw-${activePackId || 'new'}-${activePartIdx}`}
                  items={activePartExercises.missing_word}
                />
              )}

              {activePartExercises && activePartExercises.grammar_cloze.length > 0 && (
                <LabGrammarClozeCard
                  key={`gc-${activePackId || 'new'}-${activePartIdx}`}
                  items={activePartExercises.grammar_cloze}
                />
              )}
            </div>
          )}

          {/* 5. WHOLE PART SPEAKING PRACTICE (Part 2 Divided Parts) */}
          {activeView === 'whole_part' && activePartExercises && activePartModel && (
            <div className="stack-md">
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

              <div className="lab-dnd-card stack-md">
                <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="lab-tag-pill">Part {activePartExercises.part_id}</span>
                    <h3 className="lab-dnd-title" style={{ fontSize: 19 }}>
                      {activePartExercises.cue_title}
                    </h3>
                  </div>

                  <div className="row" style={{ gap: 6 }}>
                    <SpeakButton text={activePartModel.text} label="Listen model" />
                    <button
                      type="button"
                      className="lab-btn-quiet"
                      style={{ padding: '6px 12px', fontSize: 12.5 }}
                      onClick={() =>
                        handleDownloadAudio(
                          activePartModel.text,
                          `part_${activePartExercises.part_id}_${activePartExercises.cue_title}`,
                          `wp_${activePartExercises.part_id}`
                        )
                      }
                    >
                      <Download size={13} />
                      .wav
                    </button>
                  </div>
                </div>

                {/* Memory Cue Bullets */}
                <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                  {(activePartExercises.key_cues || []).map((cue, ci) => (
                    <span key={ci} className="lab-tag-pink">
                      {cue}
                    </span>
                  ))}
                </div>

                <VoiceRecordTranscribeButton
                  onTranscriptCommit={(chunk) =>
                    setWholePartDrafts((prev) => ({
                      ...prev,
                      [activePartIdx]: prev[activePartIdx]
                        ? `${prev[activePartIdx]} ${chunk}`
                        : chunk,
                    }))
                  }
                />

                <textarea
                  rows={4}
                  value={wholePartDrafts[activePartIdx] || ''}
                  onChange={(e) =>
                    setWholePartDrafts((prev) => ({
                      ...prev,
                      [activePartIdx]: e.target.value,
                    }))
                  }
                  placeholder="Speak this whole part from cues (live transcript appears here)..."
                />

                <details>
                  <summary className="lab-text-action" style={{ cursor: 'pointer', display: 'inline-block' }}>
                    Compare with model part
                  </summary>
                  <div className="lab-dnd-row" style={{ marginTop: 8 }}>
                    {activePartModel.text}
                  </div>
                </details>
              </div>
            </div>
          )}

          {/* 6. WHOLE PROMPT SPEAKING PRACTICE */}
          {activeView === 'whole_prompt' && (
            <div className="lab-dnd-card stack-md">
              <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: 8 }}>
                  <span className="lab-tag-pill">{part.toUpperCase()}</span>
                  <h3 className="lab-dnd-title" style={{ fontSize: 19 }}>
                    {promptTitle}
                  </h3>
                </div>

                <div className="row" style={{ gap: 6 }}>
                  <SpeakButton text={effectiveFullText} label="Listen whole answer" />
                  <button
                    type="button"
                    className="lab-btn-quiet"
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() =>
                      handleDownloadAudio(
                        effectiveFullText,
                        `${part}_${promptTitle || 'full'}`,
                        'whole_prompt_dl'
                      )
                    }
                  >
                    <Download size={13} />
                    .wav
                  </button>
                </div>
              </div>

              {/* Whole Prompt Cues + Target Checklist */}
              {studyPkg.whole_prompt_cues && studyPkg.whole_prompt_cues.length > 0 && (
                <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                  {studyPkg.whole_prompt_cues.map((cue, ci) => (
                    <span key={ci} className="lab-tag-neutral">
                      {ci + 1}. {cue}
                    </span>
                  ))}
                </div>
              )}

              <div className="row" style={{ gap: 7, flexWrap: 'wrap' }}>
                {targets.map((t) => {
                  const used = wholePromptDraft.toLowerCase().includes(t.toLowerCase());
                  return (
                    <span key={t} className={used ? 'lab-tag-jade' : 'lab-tag-pink'}>
                      {used && <Check size={12} />}
                      {t}
                    </span>
                  );
                })}
              </div>

              <VoiceRecordTranscribeButton
                onTranscriptCommit={(chunk) =>
                  setWholePromptDraft((prev) => (prev ? `${prev} ${chunk}` : chunk))
                }
              />

              <textarea
                rows={part === 'part2' ? 6 : 4}
                value={wholePromptDraft}
                onChange={(e) => setWholePromptDraft(e.target.value)}
                placeholder="Deliver the whole answer from start to finish..."
              />

              <div>
                <button
                  type="button"
                  className="lab-text-action"
                  onClick={() => setShowWholeModel((v) => !v)}
                >
                  {showWholeModel ? 'Hide model answer' : 'Show model answer'}
                </button>
                {showWholeModel && (
                  <div className="lab-dnd-row" style={{ marginTop: 8 }}>
                    {effectiveFullText}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. CONTEXT TRANSFER (Covers ALL target phrases!) */}
          {activeView === 'transfer' && (
            <LabContextTransferCard
              key={`tr-${activePackId || 'new'}`}
              items={studyPkg.context_transfer}
            />
          )}
        </section>
      )}
    </div>
  );
}
