# 2027 IELTS Examiner — Master Feature Map & Band 4–9 Calibration Workflow

> **Live Editable Rubric Files (in this repo):**
> - Speaking Examiner: `src/prompts/speaking_examiner_rubric_2027.md`
> - Writing Examiner: `src/prompts/writing_examiner_rubric_2027.md`
> - Family A (Vibe & Recall): `src/prompts/family_a_vibe_rubric_2027.md`
> - Longitudinal Performance Bank Coach: `src/prompts/longitudinal_coach_rubric_2027.md`
>
> Editing any of those `.md` files immediately updates the live prompts sent to Gemini when you run or build the site.

---

## 1. Architecture Split: What Lives in Code vs. What Lives in the `.md` Rubrics

- **Layer 1 (Deterministic Acoustic & Text Telemetry)**: `gpu-speech-service/modal_speech_engine.py` (Faster-Whisper + Praat + Dual US/UK `wav2vec2` GOP), `src/utils/azureSpeechAdapter.ts`, and `extractWritingTelemetry()` in `src/utils/ieltsMvpEngine.ts`.
- **Layer 2 (Live `.md` Examiner Rubrics → Gemini Prompt)**: `src/prompts/*.md` imported directly via Vite `?raw`. Interprets telemetry + transcript/essay using official May 2023 descriptors + calibrated Band 4–9 anchors.
- **Layer 3 (Hard Band Gates & Rounding)**: `applySpeakingBandGates()` and `applyWritingBandGates()` in `src/utils/ieltsMvpEngine.ts` enforce official IELTS Note (i) conjunctive rules and `.25 / .75` round-down mathematically.

---

## 2. Master Feature & Metric Map

### Legend — Empirical Status Tags
- `GROUNDED` — Strong peer-reviewed empirical correlation with IELTS bands; safe to use in scoring.
- `DISPUTED_THRESHOLD` — Empirically valid signal, but exact band cutoffs vary by task/L1; **calibrate on your Band 4–9 dataset**.
- `NO_BAND_CUTOFF` — Informative diagnostic metric with **no universal band threshold** (e.g., B2–C1 speed plateau); context only.
- `MACHINE_UNRELIABLE` — Known blind spot for automated engines; flagged for **teacher human-in-the-loop review**.

### 2A. Speaking — Fluency & Coherence (FC)

| Feature / Metric | Measured By | Empirical Status | Implemented? | Notes & Calibration Target |
| :--- | :--- | :--- | :--- | :--- |
| **Speech Rate (SR)** (syll/min, incl. pauses) | Praat / Azure + JS | `NO_BAND_CUTOFF` | ✅ Live | Plateaus between B2 (Band 6.5) and C1 (Band 7.5+); context only. |
| **Articulation Rate (AR)** (syll/min, excl. pauses) | Praat / Azure + JS | `NO_BAND_CUTOFF` | ✅ Live | Separates motor speed from hesitation; context only. |
| **Mean Length of Run (MLR)** (syll/run) | Praat / Azure + JS | `DISPUTED_THRESHOLD` | ✅ Live | Strong B5→B7 separator; calibrate Part 1 vs. Part 2 norms. |
| **Phonation Time Ratio (PTR %)** | Praat / Azure + JS | `GROUNDED` | ✅ Live | `speaking_time / total_time`. Low PTR (<65%) signals breakdown. |
| **Mid-Clause Silent Pauses** (≥250 ms; 200 ms opt.) | Praat + Whisper / Azure | `GROUNDED` (`r = -.745`) | ✅ Live | **#1 empirical fluency predictor.** Differentiates language-related hesitation from content-planning. |
| **End-Clause Silent Pauses** | Praat + Whisper / Azure | `GROUNDED` | ✅ Live | Normal at Band 8–9 when planning ideas; must NOT be penalized like mid-clause pauses. |
| **Filled Pauses & Discourse Markers** (`um/uh` vs. `well/actually`) | Whisper (verbatim) + Gemini | `GROUNDED` | ✅ Live | Whisper runs verbatim so `um/uh` survive for Gemini to separate hesitation from discourse markers. |
| **Self-Correction & Repetition Rate** | Whisper + Gemini | `GROUNDED` | ✅ Live | Band 7 allows occasional self-correction; Band 8+ is rare and content-related only. |
| **Cohesive Device Flexibility & Topic Development** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Evaluates natural linking vs. mechanical (`firstly, secondly`). |
| **Content-Related vs. Language-Related Hesitation Intent** | Gemini + Teacher Flag | `MACHINE_UNRELIABLE` | 🟡 Partial | Sharpen Band 7 vs. 8 via calibrated examiner anchors in `speaking_examiner_rubric_2027.md`. |

### 2B. Speaking — Lexical Resource (LR)

| Feature / Metric | Measured By | Empirical Status | Implemented? | Notes & Calibration Target |
| :--- | :--- | :--- | :--- | :--- |
| **Lexical Sophistication (K1 / K2 / AWL / Off-List)** | Gemini (planned JS word-list) | `GROUNDED` | 🟡 Planned JS | Read & Nation: Off-List jumps **15.5% → 20.9%** at Band 6→7. |
| **Idiomaticity & Collocation Naturalness** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Distinguishes genuine spoken idioms from forced IELTS clichés. |
| **Paraphrase & Circumlocution Skill** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Required from Band 6 upward. |
| **Precision & Register Fit (Spoken vs. Stiff Academic)** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Penalizes awkward essay-style vocabulary in casual Part 1/2 answers. |
| **Memorized Idiom / Scripted Template Detection** | Gemini + Teacher Flag | `MACHINE_UNRELIABLE` | 🟡 Partial | Add official Band 5–6 over-rehearsed examples to `speaking_examiner_rubric_2027.md`. |

### 2C. Speaking — Grammatical Range & Accuracy (GRA)

| Feature / Metric | Measured By | Empirical Status | Implemented? | Notes & Calibration Target |
| :--- | :--- | :--- | :--- | :--- |
| **Error-Free Clause Ratio (EFC)** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Core separator across Band 6 → Band 7 → Band 8. |
| **Complex Structure Range & Flexibility** | Gemini (`speaking_examiner_rubric_2027.md`) | `DISPUTED_THRESHOLD` | ✅ Live | Rewards natural subordination/clefts/conditionals, not bloated sentences (Kang et al.). |
| **Carter & McCarthy Spoken-Grammar Whitelist** | Gemini (`speaking_examiner_rubric_2027.md`) | `GROUNDED` | ✅ Live | Never penalizes ellipsis, tails, heads, historic present, or natural discourse markers. |
| **Band 9 Gate: "Full Range + Rare Non-Systematic Slips Only"** | JS `applySpeakingBandGates()` | `GROUNDED` | ✅ Live | Deterministic cap at Band 8 if `hasNonNativeGraError` is true. |
| **L1-Specific Systematic Error Tracking** | Performance Bank + Past Mistakes | `GROUNDED` | ✅ Live | Feeds top 10 recurring past errors into Gemini. |

### 2D. Speaking — Pronunciation (P)

| Feature / Metric | Measured By | Empirical Status | Implemented? | Notes & Calibration Target |
| :--- | :--- | :--- | :--- | :--- |
| **High Functional Load (HFL) vs. Low Functional Load (LFL)** | Dual US/UK `wav2vec2` GOP / Azure + JS | `GROUNDED` | ✅ Live | HFL impacts intelligibility; LFL accent features (`/θ, ð/`) do NOT cap Band 7–8. |
| **Accent Neutrality (US + UK Dual Alignment)** | Modal GPU (`auto` / `en-US` / `en-GB`) | `GROUNDED` | ✅ Live | Picks higher GOP between American & British models per word. |
| **Pitch Span (P05–P95 Semitones) & Monotone Flag** | Praat `parselmouth` / Pure-JS YIN | `GROUNDED` | ✅ Live | `span < 4.5 ST` flags flat/monotone delivery. |
| **Brazil Discourse Intonation (Falling / Rising / Level)** | Praat / Pure-JS YIN | `DISPUTED_THRESHOLD` | ✅ Live | High flat/level share (>50%) signals non-communicative tone. |
| **Stress-Timing Ratio** | Praat (`modal_speech_engine.py`) | `DISPUTED_THRESHOLD` | ✅ Live (GPU) | Captures stress-timed rhythm vs. syllable-timed L1 transfer. |
| **Audio Signal-to-Noise Ratio (SNR dB)** | Praat (`modal_speech_engine.py`) | `GROUNDED` | ✅ Live (GPU) | Guards against grading noisy recordings as poor pronunciation. |
| **Intelligibility vs. Accentedness (`r = .32`)** | Gemini + JS Band Gate | `GROUNDED` | ✅ Live | Strong L1 accent with high comprehensibility can still score Band 8. |
| **Official Note (i) Band 7 Gate (`Band 6 + Some Band 8`)** | JS `applySpeakingBandGates()` | `GROUNDED` | ✅ Live | Deterministic IELTS rule. |
| **Pragmatic Contrastive Stress / Subtle Nuance** | Teacher Flag | `MACHINE_UNRELIABLE` | 🟡 Review Flag | Flagged for human check at Band 8.5–9. |

### 2E. Writing — TA/TR, CC, LR, GRA (May 2023 Rubric)

| Feature / Metric | Measured By | Empirical Status | Implemented? | Notes & Calibration Target |
| :--- | :--- | :--- | :--- | :--- |
| **Word Count Gate** (150w T1 / 250w T2) | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Under-length warning + Task audit. |
| **Task 1 Overview & Mechanical Cell-Listing Gate** | Gemini + JS `applyWritingBandGates()` | `GROUNDED` | ✅ Live | Missing overview / mechanical listing caps TA at 5. |
| **Task 2 Prompt Coverage & Position Gate** | Gemini + JS `applyWritingBandGates()` | `GROUNDED` | ✅ Live | Unanswered part caps TR at 5; partial coverage caps TR at 6. |
| **Bolton Front-Loaded Linker Overuse** | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Flags mechanical cohesion (Band 6 ceiling). |
| **MTLD Lexical Diversity** | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Length-independent lexical variety. |
| **Spoken-Register Drift Counter** | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Catches informal spoken habits in Academic Writing. |
| **Biber & Gray Phrasal Compression (Nominalization / 100w)** | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Rewards Band 8–9 academic noun-phrase compression. |
| **Comma Splice Risk Detector** | JS `extractWritingTelemetry()` | `GROUNDED` | ✅ Live | Flags punctuation/clause-boundary errors. |
| **Memorized Template / Boilerplate Detector** | JS + Gemini | `DISPUTED_THRESHOLD` | ✅ Live | Caps LR/TR when relying on memorized templates. |
| **Argument Depth & Real-World Plausibility** | Gemini + Teacher Flag | `MACHINE_UNRELIABLE` | 🟡 Partial | Sharpen via official Band 5–8 anchors in `writing_examiner_rubric_2027.md`. |

---

## 3. Band 4–9 Calibration & `.md` Rubric-Tuning Workflow

1. **Split Official Dataset (70% Calibration / 30% Blind Hold-Out)** so you never overfit.
2. **Upload Official Audios** in **2027 Lab → Examiner & Azure Lab → Speaking Examiner → Upload Audio** (run on Azure F0 and/or Custom GPU).
3. **Tag Official Band** inside each expanded **Performance Bank** session card and click **Export All JSON**.
4. **Audit QWK, MAE & Per-Band Bias** (Target: `QWK >= 0.80`, `MAE <= 0.45`, `±0.5 Agreement >= 88%`).
5. **Tune 3 Levers in Order:**
   - Lever 1: Acoustic calibration (`modal_speech_engine.py` GOP slope `k`, 200ms vs. 250ms pause cutoff, HFL/LFL weights).
   - Lever 2: Deterministic Band Gates (`applySpeakingBandGates` / `applyWritingBandGates` in `src/utils/ieltsMvpEngine.ts`).
   - Lever 3: Edit `src/prompts/speaking_examiner_rubric_2027.md` & `src/prompts/writing_examiner_rubric_2027.md` (add 1–2 concise official examiner anchors per band boundary).
6. **Verify on 30% Blind Hold-Out Set** before launching to students.
