/**
 * soundEngine.ts
 *
 * Gentle, tactile Web Audio API sound effects:
 *  - Soft "pop" on UI button/tab clicks
 *  - Bright chime on correct answers
 *  - Smooth 3-octave ascending C-major scale (C3 -> C6, 22 notes) for Matching
 *    so long sets always climb higher and finish high (never wrapping back low!)
 *  - Enthusiastic celebration chord + realistic applause bursts on completion
 *  - Soft muted thud on wrong match
 */

let sharedCtx: AudioContext | null = null;
let globalSoundEnabled = true;

// 22-note continuous ascending C-major scale across 3 full octaves (C3 -> C6)
const ASCENDING_SCALE_HZ = [
  130.81, // C3
  146.83, // D3
  164.81, // E3
  174.61, // F3
  196.0,  // G3
  220.0,  // A3
  246.94, // B3
  261.63, // C4
  293.66, // D4
  329.63, // E4
  349.23, // F4
  392.0,  // G4
  440.0,  // A4
  493.88, // B4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  698.46, // F5
  783.99, // G5
  880.0,  // A5
  987.77, // B5
  1046.5, // C6
];

export function setGlobalSoundEnabled(enabled: boolean): void {
  globalSoundEnabled = enabled;
}

export function isGlobalSoundEnabled(): boolean {
  return globalSoundEnabled;
}

function getCtx(): AudioContext | null {
  if (!globalSoundEnabled) return null;
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedCtx) sharedCtx = new Ctx();
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

/** Gentle tactile bubble "pop" for clicks */
export function playPop(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(390, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.036);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);
  } catch {
    // Ignore audio errors
  }
}

/** Warm ascending 2-note chime for correct answers (Recall, Precision, Choice, Correct rating) */
export function playCorrect(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5
    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.34);
    });
  } catch {
    // Ignore
  }
}

/** Soft low nudge for incorrect match/answer */
export function playWrong(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(145, now + 0.15);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  } catch {
    // Ignore
  }
}

/**
 * Ascending scale note for Matching pairs:
 * Starts lower for larger sets so every single pair strictly climbs toward C6 (high & bright)
 * without ever wrapping back down to a lower octave.
 */
export function playScaleNote(stepIndex: number, totalSteps: number, localOverride = true): void {
  if (!localOverride) return;
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const maxIdx = ASCENDING_SCALE_HZ.length - 1;
    // Choose a starting index so the final step lands near the top of the scale (C6)
    const count = Math.max(1, totalSteps);
    const startIdx = Math.max(0, maxIdx - count);
    const noteIdx =
      count <= ASCENDING_SCALE_HZ.length
        ? Math.min(maxIdx, startIdx + stepIndex)
        : Math.min(maxIdx, Math.round((stepIndex / Math.max(1, count - 1)) * maxIdx));

    const freq = ASCENDING_SCALE_HZ[noteIdx];
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.17, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  } catch {
    // Ignore
  }
}

/** Enthusiastic applause + sparkling high victory fanfare when completing a set or step */
export function playCelebration(localOverride = true): void {
  if (!localOverride) return;
  const ctx = getCtx();
  if (!ctx) return;
  try {
    // 1. Bright soaring victory arpeggio peaking at C6
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.15, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.52);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.54);
    });

    // 2. Warm staggered hand-clap applause burst (synthesized filtered noise claps)
    const bufferSize = Math.floor(ctx.sampleRate * 0.09);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.022));
    }

    const clapTimes = [0.12, 0.19, 0.24, 0.31, 0.36, 0.43, 0.49, 0.57, 0.65, 0.74];
    clapTimes.forEach((offset, idx) => {
      const start = ctx.currentTime + offset;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100 + (idx % 4) * 280, start);
      filter.Q.setValueAtTime(1.4, start);

      const gain = ctx.createGain();
      const vol = idx < 6 ? 0.14 : 0.14 * (1 - (idx - 5) * 0.18);
      gain.gain.setValueAtTime(Math.max(0.03, vol), start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.085);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(start);
      src.stop(start + 0.09);
    });
  } catch {
    // Ignore
  }
}
