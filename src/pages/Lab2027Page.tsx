/**
 * Lab2027Page.tsx
 *
 * Dedicated side-by-side "2027 Lab" sandbox for designing, testing, and refining
 * the 2027 templates & engines without disturbing any existing study pages:
 *  - Phase 1: Clean White Cards + Blush-Pink (Speaking) / Sage-Green (Writing) dashed accents
 *    1) Vocabulary Flip-Card Carousel (with live + Add to Deck -> New Vocabulary + SR)
 *    2) Phrase-Safe Dashed Drag-and-Drop Card
 *    3) Minimalist Continuous Mic Drill Card (Web Speech API % scorer)
 */
import React, { useMemo, useState } from 'react';
import { FlaskConical, Layers, Mic, Sparkles } from 'lucide-react';
import { useLearner } from '../context/LearnerContext';
import {
  LabVocabCarousel,
  type LabVocabCardItem,
} from '../components/lab2027/LabVocabCarousel';
import {
  LabDragDropCard,
  type LabDragDropExerciseData,
} from '../components/lab2027/LabDragDropCard';
import {
  LabMicDrillCard,
  type LabMicDrillItem,
} from '../components/lab2027/LabMicDrillCard';
import { playCorrect } from '../utils/soundEngine';

const SPEAKING_CARDS: LabVocabCardItem[] = [
  {
    id: 'lab-sp-1',
    term: 'prohibitively expensive',
    cefr: 'C1',
    pos: 'collocation',
    register: 'Neutral to semi-formal',
    ipaUk: '/prəˈhɪb.ɪ.tɪv.li ɪkˈspen.sɪv/',
    ipaUs: '/proʊˈhɪb.ə.t̬ɪv.li ɪkˈspen.sɪv/',
    meaning: 'So high in price that most people cannot realistically afford to buy or do it.',
    collocations: ['remain prohibitively expensive', 'become prohibitively expensive', 'prohibitively expensive to maintain'],
    examples: [
      'Good original art can be prohibitively expensive, though, so I want to settle on an aesthetic first.',
      'Renting a studio downtown has become prohibitively expensive for young graduates.',
      'Without public subsidies, clean energy upgrades remain prohibitively expensive for small businesses.',
    ],
    topicLabel: 'Art, lifestyle & economics',
    usageNote: 'Usually paired with "be", "become", or "remain" when explaining why something is out of reach.',
  },
  {
    id: 'lab-sp-2',
    term: 'settle on',
    cefr: 'C1',
    pos: 'phrasal verb',
    register: 'Spoken conversational',
    ipaUk: '/ˈset.əl ɒn/',
    ipaUs: '/ˈset̬.əl ɑːn/',
    meaning: 'To finally choose or decide on one option after considering several possibilities.',
    collocations: ['settle on an aesthetic', 'settle on a date', 'settle on a career path'],
    examples: [
      'We looked at five different neighborhoods before we finally settled on this quiet street.',
      'I want to settle on an aesthetic before spending money on wall art.',
      'After weeks of debate, the committee settled on a phased rollout plan.',
    ],
    topicLabel: 'Decisions & everyday speech',
  },
  {
    id: 'lab-sp-3',
    term: 'grounded',
    cefr: 'C1',
    pos: 'adjective',
    register: 'Spoken to neutral',
    ipaUk: '/ˈɡraʊn.dɪd/',
    ipaUs: '/ˈɡraʊn.dɪd/',
    meaning: 'Sensible, humble, and balanced, even after achieving fame or major success.',
    collocations: ['stay grounded', 'remarkably grounded', 'keep someone grounded'],
    examples: [
      'What really stands out about him is how grounded he stays despite topping the charts.',
      'Having close friends from home keeps you grounded when everything changes quickly.',
      'She is remarkably grounded for someone who made it big in her early twenties.',
    ],
    topicLabel: 'People & role models',
  },
  {
    id: 'lab-sp-4',
    term: 'make it big',
    cefr: 'B2',
    pos: 'idiom',
    register: 'Spoken conversational',
    ipaUk: '/meɪk ɪt bɪɡ/',
    ipaUs: '/meɪk ɪt bɪɡ/',
    meaning: 'To achieve major fame, recognition, or commercial success in a competitive field.',
    collocations: ['make it big in music', 'manage to make it big', 'dream of making it big'],
    examples: [
      'Even after he managed to make it big, he never lost sight of where he came from.',
      'Thousands of indie creators post online hoping to make it big overnight.',
      'It took her nearly a decade of small gigs before she finally made it big.',
    ],
    topicLabel: 'Fame, work & ambition',
  },
];

const WRITING_CARDS: LabVocabCardItem[] = [
  {
    id: 'lab-wr-1',
    term: 'Coalition',
    cefr: 'C2',
    pos: 'noun [C]',
    register: 'Neutral to formal',
    ipaUk: '/ˌkəʊ.əˈlɪʃ.ən/',
    ipaUs: '/ˌkoʊ.əˈlɪʃ.ən/',
    meaning: 'A group formed by different organisations, political parties, or individuals who agree to work together, usually temporarily, to achieve a shared objective.',
    collocations: ['form a coalition', 'governing coalition', 'coalition government', 'coalition partner'],
    examples: [
      'Several smaller political parties formed a coalition to challenge the ruling government.',
      'The country is currently governed by a coalition of three political parties.',
      'A coalition of environmental organisations has called for stricter regulations on industrial pollution.',
    ],
    topicLabel: 'Politics, government, organisations',
    usageNote: 'Often used with "form a", "build a", or "governing" in IELTS Task 2 policy arguments.',
  },
  {
    id: 'lab-wr-2',
    term: 'Moratorium',
    cefr: 'C2',
    pos: 'noun [C]',
    register: 'Formal / academic',
    ipaUk: '/ˌmɒr.əˈtɔː.ri.əm/',
    ipaUs: '/ˌmɔːr.əˈtɔːr.i.əm/',
    meaning: 'An official temporary pause or prohibition on a particular activity until further review or agreement is reached.',
    collocations: ['impose a moratorium', 'call for a moratorium', 'lift a moratorium'],
    examples: [
      'Policymakers imposed a five-year moratorium on deep-sea mining to assess ecological risks.',
      'Several researchers called for a temporary moratorium on unverified commercial deployments.',
      'Lifting the moratorium without independent oversight could erode public trust.',
    ],
    topicLabel: 'Policy, law & public governance',
  },
  {
    id: 'lab-wr-3',
    term: 'Mugging',
    cefr: 'C1',
    pos: 'noun [C or U]',
    register: 'Neutral',
    ipaUk: '/ˈmʌɡ.ɪŋ/',
    ipaUs: '/ˈmʌɡ.ɪŋ/',
    meaning: 'An act of attacking someone in a public place in order to steal their money or possessions.',
    collocations: ['street mugging', 'victim of a mugging', 'crack down on mugging'],
    examples: [
      'Improved street lighting significantly reduced the incidence of mugging near transit hubs.',
      'Urban planners argue that active storefronts deter mugging more effectively than surveillance alone.',
      'Local residents reported a sharp rise in mugging following budget cuts to community policing.',
    ],
    topicLabel: 'Crime, law enforcement',
  },
  {
    id: 'lab-wr-4',
    term: 'Public expenditure',
    cefr: 'C1',
    pos: 'noun [U]',
    register: 'Formal / academic',
    ipaUk: '/ˌpʌb.lɪk ɪkˈspen.dɪ.tʃər/',
    ipaUs: '/ˌpʌb.lɪk ɪkˈspen.dɪ.tʃɚ/',
    meaning: 'Money spent by national or local governments on public services, infrastructure, and long-term programs.',
    collocations: ['justify public expenditure', 'allocate public expenditure', 'curb public expenditure'],
    examples: [
      'Critics question whether deep-space missions justify substantial public expenditure when hospitals face shortages.',
      'Transparent auditing helps governments allocate public expenditure toward high-impact infrastructure.',
      'Curbing public expenditure during a downturn can inadvertently slow economic recovery.',
    ],
    topicLabel: 'Government budgets & economics',
  },
];

const SPEAKING_DND: LabDragDropExerciseData = {
  title: 'Fill in the blanks (Phrase-Safe)',
  subtitle: 'Drag a locked phrase tile into a dashed slot, or click a tile then click a slot. Click any filled slot to remove it.',
  tiles: ['prohibitively expensive', 'settle on', 'grounded', 'make it big', 'lost sight of'],
  sentences: [
    {
      id: 'sp-dnd-1',
      segments: ['Good art can be ', ', so I want to ', ' an aesthetic before buying anything.'],
      blanks: [
        { slotId: 'sp-s1-b1', answer: 'prohibitively expensive' },
        { slotId: 'sp-s1-b2', answer: 'settle on' },
      ],
    },
    {
      id: 'sp-dnd-2',
      segments: ['What stands out most about him is how ', ' he remains after fame.'],
      blanks: [{ slotId: 'sp-s2-b1', answer: 'grounded' }],
    },
    {
      id: 'sp-dnd-3',
      segments: ['Even after he managed to ', ', he never ', ' his humble roots.'],
      blanks: [
        { slotId: 'sp-s3-b1', answer: 'make it big' },
        { slotId: 'sp-s3-b2', answer: 'lost sight of' },
      ],
    },
  ],
};

const WRITING_DND: LabDragDropExerciseData = {
  title: 'Fill in the blanks (Academic Collocations)',
  subtitle: 'Drag a locked phrase tile into a dashed slot, or click a tile then click a slot. Click any filled slot to remove it.',
  tiles: ['form a coalition', 'impose a moratorium', 'public expenditure', 'erode public trust'],
  sentences: [
    {
      id: 'wr-dnd-1',
      segments: ['Several smaller parties agreed to ', ' to pass the climate bill.'],
      blanks: [{ slotId: 'wr-s1-b1', answer: 'form a coalition' }],
    },
    {
      id: 'wr-dnd-2',
      segments: ['Regulators decided to ', ' on offshore drilling until safety audits conclude.'],
      blanks: [{ slotId: 'wr-s2-b1', answer: 'impose a moratorium' }],
    },
    {
      id: 'wr-dnd-3',
      segments: ['Opaque ', ' without independent oversight can quickly ', '.'],
      blanks: [
        { slotId: 'wr-s3-b1', answer: 'public expenditure' },
        { slotId: 'wr-s3-b2', answer: 'erode public trust' },
      ],
    },
  ],
};

export function Lab2027Page() {
  const { snapshot, upsertCustomVocab, showToast } = useLearner();
  const [skillMode, setSkillMode] = useState<'speaking' | 'writing'>('speaking');
  const [activeCardTab, setActiveCardTab] = useState<'carousel' | 'dnd' | 'mic'>('carousel');

  const cards = skillMode === 'speaking' ? SPEAKING_CARDS : WRITING_CARDS;
  const dndData = skillMode === 'speaking' ? SPEAKING_DND : WRITING_DND;

  const micItems: LabMicDrillItem[] = useMemo(
    () =>
      cards.map((c) => ({
        id: c.id,
        term: c.term,
        ipaUs: c.ipaUs,
        meaning: c.meaning,
        example: c.examples[0] || '',
      })),
    [cards]
  );

  const savedCardIds = useMemo(() => {
    const terms = new Set(
      (snapshot.customVocab || [])
        .filter((cv) => cv.skill === skillMode)
        .map((cv) => cv.term.toLowerCase().trim())
    );
    return new Set(cards.filter((c) => terms.has(c.term.toLowerCase().trim())).map((c) => c.id));
  }, [snapshot.customVocab, skillMode, cards]);

  const handleSaveCarouselCard = async (item: LabVocabCardItem) => {
    const slug = item.term.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
    await upsertCustomVocab({
      id: `cv:lab:${skillMode}:${slug}`,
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
      personalNote: `${item.cefr} · ${item.topicLabel}`,
      skill: skillMode,
      contextLabel: '2027 Lab',
    });
    playCorrect();
    showToast(
      `Saved "${item.term}" to ${skillMode === 'speaking' ? 'Speaking' : 'Writing'} vocabulary & Review`
    );
  };

  return (
    <div
      className={`page-content wide stack-lg ${
        skillMode === 'speaking' ? 'lab-mode-speaking' : 'lab-mode-writing'
      }`}
    >
      {/* Header + Speaking (Pink) / Writing (Sage Green) Live Accent Switcher */}
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div className="row" style={{ gap: 7 }}>
            <FlaskConical size={14} style={{ color: 'var(--lab-accent)' }} />
            <span className="eyebrow" style={{ color: 'var(--lab-accent-ink)' }}>
              2027 Sandbox
            </span>
          </div>
          <h1 style={{ marginTop: 4 }}>2027 Lab</h1>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>
            Cozy warm-brown cards with soft blush-pink (Speaking) and olive-green (Writing) accents.
          </p>
        </div>

        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented" aria-label="Skill accent mode">
            <button
              type="button"
              className={skillMode === 'speaking' ? 'active' : ''}
              onClick={() => setSkillMode('speaking')}
            >
              Speaking (Pink)
            </button>
            <button
              type="button"
              className={skillMode === 'writing' ? 'active' : ''}
              onClick={() => setSkillMode('writing')}
            >
              Writing (Green)
            </button>
          </div>
        </div>
      </div>

      {/* Phase 1 Component Tabs */}
      <div className="segmented" style={{ width: 'fit-content' }}>
        <button
          type="button"
          className={activeCardTab === 'carousel' ? 'active' : ''}
          onClick={() => setActiveCardTab('carousel')}
        >
          <Sparkles size={14} />
          Vocab Flip Carousel
        </button>
        <button
          type="button"
          className={activeCardTab === 'dnd' ? 'active' : ''}
          onClick={() => setActiveCardTab('dnd')}
        >
          <Layers size={14} />
          Dashed Drag & Drop
        </button>
        <button
          type="button"
          className={activeCardTab === 'mic' ? 'active' : ''}
          onClick={() => setActiveCardTab('mic')}
        >
          <Mic size={14} />
          Mic Drill
        </button>
      </div>

      {/* Active 2027 Template Preview */}
      {activeCardTab === 'carousel' && (
        <LabVocabCarousel
          key={`car-${skillMode}`}
          listName={skillMode === 'speaking' ? 'Speaking 2027 Deck' : 'Writing 2027 Deck'}
          items={cards}
          savedIds={savedCardIds}
          onSaveToDeck={handleSaveCarouselCard}
        />
      )}

      {activeCardTab === 'dnd' && <LabDragDropCard key={`dnd-${skillMode}`} data={dndData} />}

      {activeCardTab === 'mic' && <LabMicDrillCard key={`mic-${skillMode}`} items={micItems} />}
    </div>
  );
}
