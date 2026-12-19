/**
 * speakingLocalGrader.ts
 *
 * Free client-side JS grading for voice/typed Speaking exercises:
 *  - gap_fill (accepts EITHER just missing blanks OR reading the full sentence aloud!)
 *  - error_correction (>= 90% word overlap AND corrected diff words present)
 *  - reconstruction (>= 90% normalized word overlap)
 *  - preCheckTranscript (catches empty / < 3 words / filler-only before calling Gemini)
 */

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bdon't\b/g, 'do not'],
  [/\bdoesn't\b/g, 'does not'],
  [/\bdidn't\b/g, 'did not'],
  [/\bcan't\b/g, 'cannot'],
  [/\bcannot\b/g, 'cannot'],
  [/\bwon't\b/g, 'will not'],
  [/\bwouldn't\b/g, 'would not'],
  [/\bshouldn't\b/g, 'should not'],
  [/\bcouldn't\b/g, 'could not'],
  [/\bisn't\b/g, 'is not'],
  [/\baren't\b/g, 'are not'],
  [/\bwasn't\b/g, 'was not'],
  [/\bweren't\b/g, 'were not'],
  [/\bhaven't\b/g, 'have not'],
  [/\bhasn't\b/g, 'has not'],
  [/\bhadn't\b/g, 'had not'],
  [/\bit's\b/g, 'it is'],
  [/\bthat's\b/g, 'that is'],
  [/\bthere's\b/g, 'there is'],
  [/\bhere's\b/g, 'here is'],
  [/\bwhat's\b/g, 'what is'],
  [/\bi'm\b/g, 'i am'],
  [/\bi've\b/g, 'i have'],
  [/\bi'd\b/g, 'i would'],
  [/\bi'll\b/g, 'i will'],
  [/\byou're\b/g, 'you are'],
  [/\byou've\b/g, 'you have'],
  [/\byou'd\b/g, 'you would'],
  [/\bwe're\b/g, 'we are'],
  [/\bwe've\b/g, 'we have'],
  [/\bthey're\b/g, 'they are'],
  [/\bthey've\b/g, 'they have'],
  [/\bshe's\b/g, 'she is'],
  [/\bhe's\b/g, 'he is'],
];

const SPOKEN_NUMBERS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
};

const FILLER_WORDS = new Set(['um', 'uh', 'ah', 'er', 'erm', 'like', 'test', 'testing', 'hmm']);

export function normalizeSpokenText(raw: string): string {
  let s = raw
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .trim();

  for (const [re, rep] of CONTRACTIONS) {
    s = s.replace(re, rep);
  }

  s = s
    .replace(/[.,?!;:"()\-—–/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';

  return s
    .split(' ')
    .map((tok) => SPOKEN_NUMBERS[tok] ?? tok)
    .join(' ');
}

function tokenizeNormalized(raw: string): string[] {
  const norm = normalizeSpokenText(raw);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

/** Word-level overlap ratio (F1-like recall/precision balance resilient to minor STT quirks) */
export function wordOverlapScore(userRaw: string, targetRaw: string): number {
  const uToks = tokenizeNormalized(userRaw);
  const tToks = tokenizeNormalized(targetRaw);
  if (tToks.length === 0) return uToks.length === 0 ? 1 : 0;
  if (uToks.length === 0) return 0;

  const uCounts = new Map<string, number>();
  for (const w of uToks) uCounts.set(w, (uCounts.get(w) ?? 0) + 1);

  let matched = 0;
  for (const w of tToks) {
    const c = uCounts.get(w) ?? 0;
    if (c > 0) {
      matched += 1;
      uCounts.set(w, c - 1);
    }
  }
  const recall = matched / tToks.length;
  const precision = matched / uToks.length;
  if (recall + precision === 0) return 0;
  return (2 * recall * precision) / (recall + precision);
}

/**
 * Gap-fill grader:
 *  Mode A: User spoke/typed just the missing words (joined in order)
 *  Mode B: User read the full sentence aloud (>= 90% overlap AND every answer slot present)
 */
export function gradeGapFill(
  userInput: string,
  answers: string[],
  fullSentence: string
): { passed: boolean; score: number; mode: 'blanks' | 'sentence' } {
  const normUser = normalizeSpokenText(userInput);
  if (!normUser) return { passed: false, score: 0, mode: 'blanks' };

  const joinedAnswers = normalizeSpokenText(answers.join(' '));
  if (normUser === joinedAnswers) {
    return { passed: true, score: 1, mode: 'blanks' };
  }

  // Check if user only typed/spoke the blanks with minor punctuation/spacing
  const blanksOverlap = wordOverlapScore(userInput, answers.join(' '));
  if (blanksOverlap >= 0.92 && tokenizeNormalized(userInput).length <= tokenizeNormalized(answers.join(' ')).length + 2) {
    return { passed: true, score: blanksOverlap, mode: 'blanks' };
  }

  // Mode B: Full sentence read aloud
  const sentScore = wordOverlapScore(userInput, fullSentence);
  const allSlotsPresent = answers.every((ans) => {
    const normAns = normalizeSpokenText(ans);
    return !normAns || normUser.includes(normAns);
  });

  return {
    passed: sentScore >= 0.9 && allSlotsPresent,
    score: sentScore,
    mode: 'sentence',
  };
}

/**
 * Error-correction grader:
 *  Passes if normalized word overlap with `corrected` >= 90%
 *  AND the specific fixed words (words in `corrected` that were missing/changed from `flawed`) appear.
 */
export function gradeErrorCorrection(
  userInput: string,
  flawed: string,
  corrected: string
): { passed: boolean; score: number } {
  const normUser = normalizeSpokenText(userInput);
  if (!normUser) return { passed: false, score: 0 };

  const score = wordOverlapScore(userInput, corrected);
  if (score < 0.9) return { passed: false, score };

  // Compute words added/fixed in `corrected` compared to `flawed`
  const flawedSet = new Set(tokenizeNormalized(flawed));
  const correctedToks = tokenizeNormalized(corrected);
  const fixedSpanWords = correctedToks.filter((w) => !flawedSet.has(w));

  const userToks = new Set(tokenizeNormalized(userInput));
  const fixedPresent =
    fixedSpanWords.length === 0 || fixedSpanWords.every((w) => userToks.has(w));

  return { passed: fixedPresent, score };
}

/**
 * Reconstruction grader:
 *  Passes if normalized word overlap with `answer` >= 90%.
 */
export function gradeReconstruction(
  userInput: string,
  answer: string
): { passed: boolean; score: number } {
  const score = wordOverlapScore(userInput, answer);
  return { passed: score >= 0.9, score };
}

/**
 * Pre-check before spending a Gemini API call on context_transfer or speaking_prompt:
 * Returns true if the transcript should be marked `missing` locally.
 */
export function isTranscriptMissing(raw: string): boolean {
  const toks = tokenizeNormalized(raw).filter((w) => !FILLER_WORDS.has(w));
  return toks.length < 3;
}
