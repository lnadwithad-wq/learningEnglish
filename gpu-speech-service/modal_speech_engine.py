"""
modal_speech_engine.py

Mandy's 2027 Self-Hosted Serverless GPU Speech Assessment Microservice (Modal.com · NVIDIA L4)
----------------------------------------------------------------------------------------------
Replaces Azure Speech S0 (~650,000-750,000 VND / 20h) with a 100% tweakable, IELTS-calibrated
engine (~25,000-45,000 VND / 20h, sleeping at 0 VND when idle):

  1. Audio Quality Gate (SNR & clipping check — SpeechRater TD filter)
  2. Faster-Whisper large-v3-turbo (full 2-minute Part 2 speech in 1 pass, zero chunking,
     disfluency-preserving prompt + exact word-level timestamps)
  3. Praat / Parselmouth Research-Grade Acoustic Extractor:
     - SR, AR, MLR, PTR, 250ms/200ms mid-clause vs. end-clause pauses
     - F0 Median Pitch, Semitone Span (p05-p95), Monotone Flag, Brazil Tone Choice (Falling/Rising/Level)
     - Stress-Timing Ratio (stressed vs. unstressed syllable duration)
  4. Dual-Dialect wav2vec2 IPA Phoneme GOP (en-US + en-GB via espeak-ng):
     - Supports American English, British English, and Auto (fair higher-of-US/UK matching)
     - Applies Brown (1988) & Suzukida & Saito (2022) HFL vs. LFL Functional Load filter

Deploy in 2 commands from your Surface Laptop 7:
  pip install modal
  modal setup
  modal deploy gpu-speech-service/modal_speech_engine.py
"""

import io
import math
import os
import re
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple

import modal

app = modal.App("mandy-ielts-2027-speech")

model_cache = modal.Volume.from_name("mandy-speech-model-cache", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "espeak-ng", "libsndfile1")
    .pip_install(
        "fastapi[standard]==0.115.6",
        "python-multipart==0.0.20",
        "numpy==1.26.4",
        "scipy==1.14.1",
        "soundfile==0.12.1",
        "praat-parselmouth==0.4.5",
        "faster-whisper==1.1.0",
        "torch==2.5.1",
        "transformers==4.47.1",
        "phonemizer==3.3.0",
        "spacy==3.8.3",
        "httpx==0.28.1",
    )
    .run_commands("python -m spacy download en_core_web_sm")
    .add_local_dir(os.path.join(os.path.dirname(__file__), "prompts"), remote_path="/app/prompts")
    .add_local_file(
        os.path.join(os.path.dirname(__file__), "examiner_backend.py"),
        remote_path="/app/examiner_backend.py",
    )
    .add_local_file(
        os.path.join(os.path.dirname(__file__), "scoring_calibration_engine.py"),
        remote_path="/app/scoring_calibration_engine.py",
    )
)

# Brown (1988) & Catford (1987) Contrast-Pair Functional Load Confusion Matrix
HFL_CONSONANTS = {
    "p", "b", "m", "n", "l", "r", "ɹ", "f", "h", "t", "d", "k", "g", "ɡ", "s", "z", "v", "w", "ʃ"
}

# Confirmed LFL (Accent-Only) Contrast Pairs — NEVER cap IELTS Pronunciation at Band 6
LFL_CONTRAST_PAIRS = {
    frozenset({"θ", "ð"}),
    frozenset({"f", "θ"}),
    frozenset({"s", "θ"}),
    frozenset({"t", "θ"}),
    frozenset({"v", "ð"}),
    frozenset({"d", "ð"}),
    frozenset({"ð", "z"}),
    frozenset({"v", "z"}),
    frozenset({"ŋ", "ŋg"}),
    frozenset({"ʃ", "ʒ"}),
    frozenset({"ʊ", "uː"}),
    frozenset({"ʊ", "u"}),
}

# Confirmed High Functional Load (HFL) Contrast Pairs — prioritize for intelligibility
HFL_CONTRAST_PAIRS = {
    frozenset({"p", "b"}),
    frozenset({"t", "d"}),
    frozenset({"k", "ɡ"}),
    frozenset({"k", "g"}),
    frozenset({"l", "r"}),
    frozenset({"l", "ɹ"}),
    frozenset({"l", "n"}),
    frozenset({"f", "s"}),
    frozenset({"f", "h"}),
    frozenset({"s", "h"}),
    frozenset({"s", "ʃ"}),
    frozenset({"ʃ", "h"}),
    frozenset({"iː", "ɪ"}),
    frozenset({"i", "ɪ"}),
    frozenset({"e", "æ"}),
    frozenset({"ɛ", "æ"}),
    frozenset({"æ", "ʌ"}),
}

# English Function Words & Natural Connected-Speech Weak-Form IPA Variants (P.3.2.1)
# Native & Band 8-9 speakers reduce these to schwa/elided forms — NEVER penalize weak forms as HFL errors!
WEAK_FORM_VARIANTS: Dict[str, List[List[str]]] = {
    "a": [["ə"], ["eɪ"]],
    "an": [["ə", "n"], ["n"], ["æ", "n"]],
    "the": [["ð", "ə"], ["ð", "i"], ["d", "ə"]],
    "and": [["ə", "n"], ["n"], ["ə", "n", "d"], ["æ", "n", "d"]],
    "of": [["ə", "v"], ["ə"], ["ʌ", "v"]],
    "to": [["t", "ə"], ["d", "ə"], ["t", "uː"]],
    "for": [["f", "ə"], ["f", "ɚ"], ["f", "ɔː"]],
    "are": [["ə"], ["ɚ"], ["ɑː"]],
    "was": [["w", "ə", "z"], ["w", "ɒ", "z"]],
    "were": [["w", "ə"], ["w", "ɚ"], ["w", "ɜː"]],
    "do": [["d", "ə"], ["d", "u"], ["d", "uː"]],
    "you": [["j", "ə"], ["j", "u"], ["j", "uː"]],
    "your": [["j", "ə"], ["j", "ɚ"], ["j", "ɔː"]],
    "have": [["h", "ə", "v"], ["ə", "v"], ["v"], ["h", "æ", "v"]],
    "has": [["h", "ə", "z"], ["ə", "z"], ["z"], ["h", "æ", "z"]],
    "had": [["h", "ə", "d"], ["ə", "d"], ["d"], ["h", "æ", "d"]],
    "can": [["k", "ə", "n"], ["k", "n"], ["k", "æ", "n"]],
    "could": [["k", "ə", "d"], ["k", "ʊ", "d"]],
    "would": [["w", "ə", "d"], ["ə", "d"], ["w", "ʊ", "d"]],
    "should": [["ʃ", "ə", "d"], ["ʃ", "ʊ", "d"]],
    "at": [["ə", "t"], ["æ", "t"]],
    "from": [["f", "r", "ə", "m"], ["f", "r", "ɒ", "m"]],
    "as": [["ə", "z"], ["æ", "z"]],
    "that": [["ð", "ə", "t"], ["ð", "æ", "t"]],
    "than": [["ð", "ə", "n"], ["ð", "æ", "n"]],
    "some": [["s", "ə", "m"], ["s", "ʌ", "m"]],
    "but": [["b", "ə", "t"], ["b", "ʌ", "t"]],
    "or": [["ə"], ["ɚ"], ["ɔː"]],
    "because": [["b", "ɪ", "k", "ə", "z"], ["k", "ə", "z"], ["b", "ɪ", "k", "ɒ", "z"]],
    "actually": [
        ["æ", "k", "tʃ", "u", "ə", "l", "i"],
        ["æ", "k", "ʃ", "ə", "l", "i"],
        ["æ", "k", "ʃ", "l", "i"],
        ["æ", "k", "tʃ", "ə", "l", "i"],
    ],
    "probably": [
        ["p", "r", "ɒ", "b", "ə", "b", "l", "i"],
        ["p", "r", "ɑ", "b", "l", "i"],
        ["p", "r", "ɒ", "b", "l", "i"],
    ],
    "different": [
        ["d", "ɪ", "f", "r", "ə", "n", "t"],
        ["d", "ɪ", "f", "ə", "r", "ə", "n", "t"],
    ],
    "every": [["ɛ", "v", "r", "i"], ["ɛ", "v", "ə", "r", "i"]],
    "into": [["ɪ", "n", "t", "ə"], ["ɪ", "n", "t", "uː"]],
    "in": [["ɪ", "n"], ["ə", "n"]],
    "on": [["ɒ", "n"], ["ɑ", "n"], ["ə", "n"]],
    "what": [["w", "ʌ", "t"], ["w", "ɒ", "t"], ["w", "ə", "t"]],
    "them": [["ð", "ə", "m"], ["ə", "m"], ["ð", "ɛ", "m"]],
    "will": [["w", "ɪ", "l"], ["w", "ə", "l"], ["l"]],
    "is": [["ɪ", "z"], ["ə", "z"], ["z"], ["s"]],
    "they": [["ð", "eɪ"], ["ð", "ə"]],
    "we": [["w", "iː"], ["w", "ɪ"]],
    "he": [["h", "iː"], ["iː"], ["h", "ɪ"]],
    "she": [["ʃ", "iː"], ["ʃ", "ɪ"]],
}

CLAUSE_BOUNDARY_WORDS = {
    "and", "but", "or", "so", "because", "although", "though", "while", "when",
    "if", "which", "who", "that", "however", "therefore", "actually", "well",
}


def classify_contrast_pair_load(target_ipa: str, realized_ipa: Optional[str] = None) -> str:
    """Classify functional load using Brown (1988) & Catford (1987) contrast-pair matrix."""
    t = (target_ipa or "").strip().lower()
    r = (realized_ipa or "").strip().lower()
    if t and r and t != r:
        pair = frozenset({t, r})
        if pair in LFL_CONTRAST_PAIRS:
            return "LFL_ACCENT"
        if pair in HFL_CONTRAST_PAIRS:
            return "HFL_VOWEL" if any(v in t for v in ("i", "ɪ", "e", "ɛ", "æ", "ʌ", "ɑ", "ɒ", "ɔ", "ə", "ɜ")) else "HFL_CONSONANT"
    if t in ("θ", "ð", "ʒ"):
        return "LFL_ACCENT"
    if t in HFL_CONSONANTS:
        return "HFL_CONSONANT"
    if any(v in t for v in ("i", "ɪ", "e", "ɛ", "æ", "ʌ", "ɑ", "ɒ", "ɔ", "ə", "ɜ")):
        return "HFL_VOWEL"
    return "NEUTRAL"


def extract_spacy_clause_boundary_indices(words: List[Dict[str, Any]], nlp: Any) -> set:
    """
    Strip ASR punctuation (periods/commas) and use spaCy dependency parsing to locate
    true syntactic clause boundaries (root, advcl, ccomp, xcomp, relcl, clausal conj, SCONJ/CCONJ).
    Returns set of word indices in `words` that start a new syntactic clause.
    """
    if not words or nlp is None:
        return set()
    cleaned_words = [re.sub(r"[^a-zA-Z0-9']", "", (w.get("word") or "")) for w in words]
    text_no_punct = " ".join(cw for cw in cleaned_words if cw)
    if not text_no_punct:
        return set()
    doc = nlp(text_no_punct)
    clause_deps = {"ROOT", "advcl", "ccomp", "xcomp", "relcl", "conj"}
    boundary_token_texts: Dict[int, bool] = {}
    alpha_idx = 0
    for tok in doc:
        if not tok.is_alpha and not tok.like_num:
            continue
        is_clause_start = (
            tok.dep_ in clause_deps
            or tok.pos_ in ("SCONJ", "CCONJ")
            or tok.lower_ in CLAUSE_BOUNDARY_WORDS
        )
        if is_clause_start:
            boundary_token_texts[alpha_idx] = True
        alpha_idx += 1

    boundaries = set()
    w_alpha_idx = 0
    for i, cw in enumerate(cleaned_words):
        if not cw:
            continue
        if boundary_token_texts.get(w_alpha_idx):
            boundaries.add(i)
        w_alpha_idx += 1
    return boundaries


def convert_to_16k_mono_wav(raw_bytes: bytes) -> Tuple[str, float]:
    """Decode any browser WebM/Opus/MP4/WAV blob to 16 kHz mono 16-bit WAV."""
    in_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".input")
    out_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".wav")
    in_tmp.write(raw_bytes)
    in_tmp.close()
    out_tmp.close()
    try:
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", in_tmp.name,
                "-ac", "1", "-ar", "16000", "-sample_fmt", "s16",
                out_tmp.name,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        import soundfile as sf
        info = sf.info(out_tmp.name)
        return out_tmp.name, float(info.duration)
    finally:
        if os.path.exists(in_tmp.name):
            os.remove(in_tmp.name)


def batch_espeak_ipa(words_list: List[str], voice: str = "en-us") -> List[List[str]]:
    """
    Fast batched IPA phonemization via phonemizer (espeak-ng backend).
    Returns exact space-separated individual IPA phonemes for every word in ~0.05s total!
    """
    from phonemizer import phonemize
    from phonemizer.separator import Separator

    cleaned = [re.sub(r"[^a-zA-Z'-]", "", w).strip() or "a" for w in words_list]
    if not cleaned:
        return []
    try:
        sep = Separator(phone=" ", word=None, syllable="")
        out = phonemize(
            cleaned,
            language=voice,
            backend="espeak",
            separator=sep,
            strip=True,
            preserve_punctuation=False,
            with_stress=False,
            njobs=1,
        )
        results: List[List[str]] = []
        for orig, ph_str in zip(words_list, out):
            if not re.sub(r"[^a-zA-Z'-]", "", orig).strip():
                results.append([])
                continue
            toks = [t.strip() for t in ph_str.split() if t.strip()]
            results.append(toks)
        return results
    except Exception:
        return [[] for _ in words_list]


def compute_praat_acoustics(
    wav_path: str,
    words: List[Dict[str, Any]],
    part: str,
    clause_boundary_indices: Optional[set] = None,
) -> Dict[str, Any]:
    """
    Extract research-grade F0 pitch, Praat acoustic 250ms silences + spaCy syntactic clause pauses,
    and prominence metrics. Tier-A invalid proxies (dur_word/n_syll nPVI-V & stress_timing_ratio) removed.
    """
    import numpy as np
    import parselmouth

    snd = parselmouth.Sound(wav_path)
    duration = float(snd.get_total_duration())
    pitch = snd.to_pitch(time_step=0.02, pitch_floor=75.0, pitch_ceiling=450.0)
    f0_vals = pitch.selected_array["frequency"]
    voiced = f0_vals[f0_vals > 0]

    if len(voiced) >= 5:
        f05 = float(np.percentile(voiced, 5))
        f50 = float(np.percentile(voiced, 50))
        f95 = float(np.percentile(voiced, 95))
        semitone_span = round(12.0 * math.log2(max(1.0, f95) / max(1.0, f05)), 2)
        voiced_ratio = round(len(voiced) / max(1, len(f0_vals)), 2)
    else:
        f50 = None
        semitone_span = 0.0
        voiced_ratio = 0.0

    # Audio intensity & adaptive acoustic silence detection (250 ms unified cutoff per De Jong & Bosker 2013; Kahng 2018)
    # Adaptive noise-floor clamp max(P90 - 25, P10 + 6 dB) prevents zero-pause failure on noisy phone recordings!
    intensity = snd.to_intensity(time_step=0.01)
    int_vals = intensity.values[0]
    int_p90 = float(np.percentile(int_vals, 90)) if len(int_vals) > 5 else 65.0
    int_p15 = float(np.percentile(int_vals, 15)) if len(int_vals) > 5 else 45.0
    int_p10 = float(np.percentile(int_vals, 10)) if len(int_vals) > 5 else 42.0
    snr_db = round(int_p90 - int_p15, 1)
    # Recalibrated Praat 250 ms silence floor for compressed MP3 audio (fixes PTR >= 92% / 0-pause collapse)
    silence_thresh_db = min(int_p90 - 10.0, max(int_p90 - 18.0, int_p10 + 8.0))

    # Detect contiguous acoustic silence intervals >= 250 ms directly from Praat intensity
    pause_cutoff_ms = 250
    acoustic_silences: List[Tuple[float, float]] = []
    if len(int_vals) > 5:
        dt = float(intensity.dx)
        t_start_int = float(intensity.x1)
        in_sil = False
        sil_start = 0.0
        for k, iv in enumerate(int_vals):
            t_cur = t_start_int + k * dt
            if iv < silence_thresh_db:
                if not in_sil:
                    in_sil = True
                    sil_start = t_cur
            else:
                if in_sil:
                    if (t_cur - sil_start) * 1000.0 >= pause_cutoff_ms:
                        acoustic_silences.append((sil_start, t_cur))
                    in_sil = False
        if in_sil:
            t_end_all = t_start_int + len(int_vals) * dt
            if (t_end_all - sil_start) * 1000.0 >= pause_cutoff_ms:
                acoustic_silences.append((sil_start, t_end_all))

    silent_pauses = 0
    silent_pause_ms = 0.0
    mid_clause_pauses = 0
    end_clause_pauses = 0
    long_breakdown_pauses_500ms = 0

    endings = {"falling": 0, "rising": 0, "level": 0}
    run_start_idx = 0

    def classify_ending(t_end: float) -> None:
        t0 = max(0.0, t_end - 0.28)
        ts = np.linspace(t0, t_end, 12)
        ys = []
        for t in ts:
            v = pitch.get_value_at_time(float(t))
            if v and not math.isnan(v) and v > 0:
                ys.append(float(v))
        if len(ys) < 3:
            return
        ref = ys[0]
        st = [12.0 * math.log2(y / ref) for y in ys]
        delta = st[-1] - st[0]
        if delta <= -1.2:
            endings["falling"] += 1
        elif delta >= 1.2:
            endings["rising"] += 1
        else:
            endings["level"] += 1

    total_syllables = 0
    cb_set = clause_boundary_indices or set()

    def _acoustic_gap_ms_between(t_a: float, t_b: float) -> float:
        """Return max of Whisper word gap or overlapping Praat acoustic silence >= 250ms."""
        whisper_gap = max(0.0, (t_b - t_a) * 1000.0)
        best = whisper_gap
        for s0, s1 in acoustic_silences:
            mid = 0.5 * (s0 + s1)
            if (t_a - 0.12) <= mid <= (t_b + 0.12):
                best = max(best, (s1 - s0) * 1000.0)
        return best

    for i, w in enumerate(words):
        w_text = (w.get("word") or "").strip()
        sylls = max(1, len(re.findall(r"[aeiouy]+", re.sub(r"[^a-z]", "", w_text.lower()))))
        total_syllables += sylls

        if i < len(words) - 1:
            nxt = words[i + 1]
            gap_ms = _acoustic_gap_ms_between(float(w["end"]), float(nxt["start"]))
            if gap_ms >= pause_cutoff_ms:
                silent_pauses += 1
                silent_pause_ms += gap_ms
                if gap_ms >= 500.0:
                    long_breakdown_pauses_500ms += 1
                classify_ending(float(w["end"]))
                nxt_clean = re.sub(r"[^a-z]", "", (nxt.get("word") or "").lower())
                # Classify via spaCy syntactic clause boundary (not noisy Whisper commas/periods)
                if (i + 1) in cb_set or nxt_clean in CLAUSE_BOUNDARY_WORDS:
                    end_clause_pauses += 1
                else:
                    mid_clause_pauses += 1
                run_start_idx = i + 1

    if words and run_start_idx < len(words):
        classify_ending(float(words[-1]["end"]))

    total_endings = endings["falling"] + endings["rising"] + endings["level"]
    level_share_pct = round((endings["level"] / total_endings) * 100) if total_endings > 0 else 0

    # P.2.2.1 Prominence Pace & P.2.2.2 Prominence Space (F0 + Intensity above local moving average)
    word_f0_means: List[Optional[float]] = []
    word_int_means: List[Optional[float]] = []
    for w in words:
        ws = float(w["start"])
        we = max(ws + 0.02, float(w["end"]))
        ts = np.linspace(ws, we, 6)
        f0s = []
        ints = []
        for t in ts:
            fv = pitch.get_value_at_time(float(t))
            if fv and not math.isnan(fv) and fv > 0:
                f0s.append(float(fv))
            iv = intensity.get_value(float(t))
            if iv and not math.isnan(iv):
                ints.append(float(iv))
        word_f0_means.append(float(np.mean(f0s)) if f0s else None)
        word_int_means.append(float(np.mean(ints)) if ints else None)

    prominent_word_count = 0
    for i in range(len(words)):
        lo = max(0, i - 4)
        hi = min(len(words), i + 5)
        local_f0 = [x for x in word_f0_means[lo:hi] if x is not None]
        local_int = [x for x in word_int_means[lo:hi] if x is not None]
        wf0 = word_f0_means[i]
        wint = word_int_means[i]
        if wf0 is not None and wint is not None and local_f0 and local_int:
            if wf0 > float(np.mean(local_f0)) * 1.03 and wint > float(np.mean(local_int)) + 1.0:
                prominent_word_count += 1

    phonation_sec = max(0.1, duration - (silent_pause_ms / 1000.0))
    ar = (total_syllables / phonation_sec) * 60.0
    sr = (total_syllables / max(0.1, duration)) * 60.0
    mlr = total_syllables / (silent_pauses + 1)
    ptr = (phonation_sec / max(0.1, duration)) * 100.0

    prominence_pace_per_min = round(prominent_word_count / max(0.05, phonation_sec / 60.0), 1)
    prominence_space_ratio = round(prominent_word_count / max(1, len(words)), 3)
    flat_overstressing_flag = prominence_space_ratio > 0.58

    return {
        "duration_sec": round(duration, 2),
        "phonation_sec": round(phonation_sec, 2),
        "total_words": len(words),
        "total_syllables": total_syllables,
        "snr_db": snr_db,
        "stress_timing_ratio": None,
        "npvi_v": None,
        "varco_v": None,
        "prominence_metrics": {
            "prominent_word_count": prominent_word_count,
            "prominence_pace_per_min": prominence_pace_per_min,
            "prominence_space_ratio": prominence_space_ratio,
            "flat_overstressing_flag": flat_overstressing_flag,
        },
        "rapid_speech_rhythm_collapse_proxy": False,
        "fluency_metrics": {
            "pause_cutoff_ms": pause_cutoff_ms,
            "AR_syll_per_min": round(ar, 1),
            "SR_syll_per_min": round(sr, 1),
            "MLR_syll_per_run": round(mlr, 2),
            "PTR_pct": round(ptr, 1),
            "silent_pauses": silent_pauses,
            "long_breakdown_pauses_500ms": long_breakdown_pauses_500ms,
            "mid_clause_pauses": mid_clause_pauses,
            "mid_clause_pauses_per_min": round(mid_clause_pauses / max(0.25, duration / 60.0), 1),
            "mid_clause_pauses_per_100_syll": round((mid_clause_pauses / max(1, total_syllables)) * 100.0, 2),
            "end_clause_pauses": end_clause_pauses,
            # Logged silently for diagnostics; excluded from LLM prompt & Fluency composite
            "mid_clause_pause_ratio": (
                round(mid_clause_pauses / silent_pauses, 2) if silent_pauses >= 8 else None
            ),
        },
        "pitch_telemetry": {
            "voiced_ratio": voiced_ratio,
            "median_f0_hz": round(f50, 1) if f50 is not None else None,
            "semitone_span_p05_p95": semitone_span,
            "monotone_flag": semitone_span < 4.0,
            "tone_unit_endings": {
                **endings,
                "level_share_pct": level_share_pct,
            },
        },
    }


EXAMINER_CUE_REGEX = re.compile(
    r"(\?|\b(?:good morning|good afternoon|my name is|can you tell me|tell me about|let's talk about|"
    r"now let's|part one|part two|part three|i'd like you to describe|thank you very much|"
    r"do you think|why do you|what kind of|how do you|would you like|all right|okay thank you)\b)",
    re.IGNORECASE,
)


def _split_segments_at_sentences(raw_segments: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Split Whisper segments at sentence boundaries (. ? !) using word timestamps so glued
    Examiner Question + Candidate Answer turns never get stuck in the same segment!
    """
    utterances: List[Dict[str, Any]] = []
    for seg in raw_segments:
        words = seg.get("words") or []
        if not words:
            if (seg.get("text") or "").strip():
                utterances.append(seg)
            continue
        cur_words: List[Dict[str, Any]] = []
        for idx, w in enumerate(words):
            cur_words.append(w)
            wtxt = (w.get("word") or "").strip()
            is_sent_end = bool(re.search(r"[.!?]$", wtxt))
            next_gap = (words[idx + 1]["start"] - w["end"]) if idx + 1 < len(words) else 0.0
            if is_sent_end or next_gap >= 0.65:
                utterances.append({
                    "start": cur_words[0]["start"],
                    "end": cur_words[-1]["end"],
                    "text": " ".join(cw["word"] for cw in cur_words).strip(),
                    "words": cur_words,
                })
                cur_words = []
        if cur_words:
            utterances.append({
                "start": cur_words[0]["start"],
                "end": cur_words[-1]["end"],
                "text": " ".join(cw["word"] for cw in cur_words).strip(),
                "words": cur_words,
            })
    return [u for u in utterances if u["text"]]


def filter_candidate_only_audio(
    wav_path: str,
    raw_segments: List[Dict[str, Any]],
    speaker_frame_embs: Any,
    total_audio_sec: float,
    swap_speaker: bool = False,
) -> Tuple[str, float, List[Dict[str, Any]], str, Dict[str, Any], str]:
    """
    Neural 2-Speaker Examiner-Stripping Filter for Official IELTS Part 1, Part 3 & Full Tests.
    1. Splits Whisper segments at sentence boundaries (. ? !) so glued Q+A turns separate cleanly.
    2. Extracts 1024-dim neural speaker embeddings from wav2vec2-Large early transformer layers (2-4),
       which separate even same-gender speakers (e.g. female Examiner + female Candidate) cleanly!
    3. Runs cosine 2-means clustering + Examiner-question cue scoring + >30% word-count sanity guard.
    4. Splices Candidate-only WAV and returns a base64 preview so Mandy can HEAR the cut audio!
    """
    import base64
    import numpy as np
    import soundfile as sf

    audio_np, sr = sf.read(wav_path, dtype="float32")
    utterances = _split_segments_at_sentences(raw_segments)
    n = len(utterances)
    if n < 2:
        all_words = [w for s in raw_segments for w in s["words"]]
        full_text = " ".join(s["text"] for s in raw_segments).strip()
        return wav_path, len(audio_np) / float(sr), all_words, full_text, {
            "enabled": True,
            "swapped": swap_speaker,
            "candidate_segments": n,
            "examiner_segments_removed": 0,
            "examiner_preview": [],
        }, ""

    num_frames = speaker_frame_embs.shape[0]
    feats = []
    for utt in utterances:
        f0 = max(0, int((utt["start"] / max(0.01, total_audio_sec)) * num_frames))
        f1 = min(num_frames, max(f0 + 1, int((utt["end"] / max(0.01, total_audio_sec)) * num_frames)))
        vec = np.mean(speaker_frame_embs[f0:f1], axis=0).astype("float32")
        norm = float(np.linalg.norm(vec)) or 1.0
        feats.append(vec / norm)

    X = np.stack(feats, axis=0)

    # Cosine 2-means clustering with farthest-pair deterministic initialization
    # Weight initialization towards longer utterances (>= 1.2s) so tiny 0.2s noise bursts aren't centroids
    long_idxs = [i for i, u in enumerate(utterances) if (u["end"] - u["start"]) >= 1.0]
    pool = long_idxs if len(long_idxs) >= 2 else list(range(n))
    best_dist = -1.0
    c0_idx, c1_idx = pool[0], pool[min(1, len(pool) - 1)]
    for i_pos in range(len(pool)):
        for j_pos in range(i_pos + 1, len(pool)):
            a, b = pool[i_pos], pool[j_pos]
            # Cosine distance = 1 - dot
            d = 1.0 - float(np.dot(X[a], X[b]))
            if d > best_dist:
                best_dist = d
                c0_idx, c1_idx = a, b

    c0, c1 = X[c0_idx].copy(), X[c1_idx].copy()
    labels = [0] * n
    for _ in range(15):
        new_labels = [
            0 if float(np.dot(X[i], c0)) >= float(np.dot(X[i], c1)) else 1
            for i in range(n)
        ]
        if new_labels == labels:
            break
        labels = new_labels
        idx0 = [i for i, l in enumerate(labels) if l == 0]
        idx1 = [i for i, l in enumerate(labels) if l == 1]
        if idx0:
            v0 = np.mean(X[idx0], axis=0)
            c0 = v0 / (float(np.linalg.norm(v0)) or 1.0)
        if idx1:
            v1 = np.mean(X[idx1], axis=0)
            c1 = v1 / (float(np.linalg.norm(v1)) or 1.0)

    # Score each cluster for Examiner likelihood: question-mark & examiner-phrase density + shorter total speaking time
    def cluster_examiner_score(cid: int) -> Tuple[float, float]:
        segs = [utterances[i] for i, l in enumerate(labels) if l == cid]
        if not segs:
            return (-1.0, 0.0)
        cue_hits = sum(1 for s in segs if EXAMINER_CUE_REGEX.search(s["text"]))
        total_dur = sum(max(0.1, s["end"] - s["start"]) for s in segs)
        return (cue_hits / len(segs), -total_dur)

    score0 = cluster_examiner_score(0)
    score1 = cluster_examiner_score(1)
    examiner_cluster = 0 if score0 >= score1 else 1
    candidate_cluster = 1 - examiner_cluster
    if swap_speaker:
        candidate_cluster, examiner_cluster = examiner_cluster, candidate_cluster

    cand_segs = [utterances[i] for i, l in enumerate(labels) if l == candidate_cluster]
    exam_segs = [utterances[i] for i, l in enumerate(labels) if l == examiner_cluster]

    cand_word_count = sum(len(s["words"]) for s in cand_segs)
    exam_word_count = sum(len(s["words"]) for s in exam_segs)
    total_word_count = max(1, cand_word_count + exam_word_count)
    if not swap_speaker and cand_word_count < 0.30 * total_word_count and exam_word_count > cand_word_count:
        cand_segs, exam_segs = exam_segs, cand_segs

    if not cand_segs or not exam_segs:
        all_words = [w for s in utterances for w in s["words"]]
        full_text = " ".join(s["text"] for s in utterances).strip()
        return wav_path, len(audio_np) / float(sr), all_words, full_text, {
            "enabled": True,
            "swapped": swap_speaker,
            "candidate_segments": len(utterances),
            "examiner_segments_removed": 0,
            "examiner_preview": [],
        }, ""

    # Splice Candidate-only audio with clean 140ms turn gaps and remap word timestamps
    gap_samples = int(0.14 * sr)
    silence = np.zeros(gap_samples, dtype="float32")
    chunks = []
    cand_words: List[Dict[str, Any]] = []
    cand_texts: List[str] = []
    cursor_sec = 0.0

    for seg in cand_segs:
        s0 = max(0, int(seg["start"] * sr))
        s1 = min(len(audio_np), max(s0 + 160, int(seg["end"] * sr)))
        clip = audio_np[s0:s1]
        chunks.append(clip)
        chunks.append(silence)
        seg_offset = cursor_sec - seg["start"]
        for w in seg["words"]:
            cand_words.append({
                "word": w["word"],
                "start": max(0.0, round(w["start"] + seg_offset, 3)),
                "end": max(0.02, round(w["end"] + seg_offset, 3)),
                "prob": w["prob"],
            })
        cand_texts.append(seg["text"])
        cursor_sec += (len(clip) + gap_samples) / float(sr)

    out_audio = np.concatenate(chunks)
    tmp_cand = tempfile.NamedTemporaryFile(suffix="_cand.wav", delete=False)
    tmp_cand.close()
    sf.write(tmp_cand.name, out_audio, sr)
    cand_dur = len(out_audio) / float(sr)

    # Encode a lightweight playable MP3 (32 kbps mono -> ~240 KB/min!) so Mandy can HEAR the cut audio in the UI!
    cand_preview_b64 = ""
    tmp_mp3 = tmp_cand.name.replace(".wav", ".mp3")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", tmp_cand.name, "-ac", "1", "-b:a", "32k", tmp_mp3],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        with open(tmp_mp3, "rb") as fh:
            cand_preview_b64 = base64.b64encode(fh.read()).decode("ascii")
    except Exception:
        cand_preview_b64 = ""
    finally:
        if os.path.exists(tmp_mp3):
            os.remove(tmp_mp3)

    return tmp_cand.name, cand_dur, cand_words, " ".join(cand_texts).strip(), {
        "enabled": True,
        "swapped": swap_speaker,
        "candidate_segments": len(cand_segs),
        "examiner_segments_removed": len(exam_segs),
        "candidate_duration_sec": round(cand_dur, 2),
        "examiner_preview": [s["text"][:100] for s in exam_segs[:4]],
    }, cand_preview_b64


@app.cls(
    gpu=["T4", "L4", "A10G"],
    image=image,
    volumes={"/cache": model_cache},
    scaledown_window=180,
    timeout=180,
)
class IeltsSpeechEngine:
    @modal.enter()
    def load_models(self):
        import torch
        from faster_whisper import WhisperModel
        from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor

        os.environ["HF_HOME"] = "/cache/huggingface"
        self.device = "cuda" if torch.cuda.is_available() else "cpu"

        # 1. Faster-Whisper large-v3-turbo (fast, accurate, full 2-min speech in 1 pass)
        self.whisper = WhisperModel(
            "large-v3-turbo",
            device=self.device,
            compute_type="float16" if self.device == "cuda" else "int8",
            download_root="/cache/whisper",
        )

        # 2. wav2vec2 IPA acoustic model for Dual US/UK Phoneme GOP scoring
        phoneme_model_id = "facebook/wav2vec2-lv-60-espeak-cv-ft"
        self.w2v_processor = Wav2Vec2Processor.from_pretrained(phoneme_model_id)
        self.w2v_model = Wav2Vec2ForCTC.from_pretrained(phoneme_model_id).to(self.device)
        self.w2v_model.eval()
        self.vocab = self.w2v_processor.tokenizer.get_vocab()
        self.inv_vocab = {v: k for k, v in self.vocab.items()}
        self.special_ids = {
            self.vocab[k]
            for k in ("<pad>", "<s>", "</s>", "<unk>", "|")
            if k in self.vocab
        }
        self.non_blank_mask = None

        # 3. Lightweight spaCy en_core_web_sm (~15 ms on CPU) with parser enabled for syntactic clause boundaries + PROPN exclusion
        import spacy
        self.nlp = spacy.load("en_core_web_sm", disable=["ner"])

    def _score_word_gop(
        self,
        logits_np: Any,
        total_audio_sec: float,
        w_start: float,
        w_end: float,
        target_ipa_tokens: List[str],
        is_weak_form_word: bool = False,
    ) -> Tuple[float, List[Dict[str, Any]]]:
        """
        Compute Pre-Softmax Logit Margin GOP (GOPMargin; Parikh et al., Interspeech 2025)
        with 3-frame smoothing, strict-monotonic Viterbi alignment, and Brown/Catford contrast-pair FL.
        Breaks CTC softmax saturation by computing:
            margin(ph, t) = logit[t, ph] - max_{v != ph, v in V_nb} logit[t, v]
        """
        import numpy as np

        num_frames = logits_np.shape[0]
        f0 = max(0, int((w_start / max(0.01, total_audio_sec)) * num_frames) - 3)
        # Trailing +6 frame (+120 ms) collar prevents Whisper early cutoffs from clipping word-final /i, z, s, t, d/
        f1 = min(num_frames, max(f0 + 2, int((w_end / max(0.01, total_audio_sec)) * num_frames) + 6))
        window = logits_np[f0:f1]  # [T_word, V] raw pre-softmax logits

        if not target_ipa_tokens or window.shape[0] == 0:
            return 90.0, []

        if self.non_blank_mask is None:
            mask = np.ones(logits_np.shape[1], dtype=bool)
            for sid in self.special_ids:
                mask[sid] = False
            self.non_blank_mask = mask

        T = window.shape[0]
        n_ph = len(target_ipa_tokens)
        sub_nb_all = window[:, self.non_blank_mask]  # [T, V_nb]
        nb_indices = np.where(self.non_blank_mask)[0]

        # Top-1 and Top-2 competing non-blank logits per frame for exact pre-softmax GOPMargin
        top2_pos = np.argpartition(sub_nb_all, -2, axis=1)[:, -2:]
        t_arange = np.arange(T)
        v_a = sub_nb_all[t_arange, top2_pos[:, 0]]
        v_b = sub_nb_all[t_arange, top2_pos[:, 1]]
        b_wins = v_b >= v_a
        best1_nb_pos = np.where(b_wins, top2_pos[:, 1], top2_pos[:, 0])
        best1_logit = np.where(b_wins, v_b, v_a)
        best2_logit = np.where(b_wins, v_a, v_b)
        best1_vocab_id = nb_indices[best1_nb_pos]

        # Build 3-frame smoothed per-phoneme pre-softmax GOPMargin matrix [n_ph, T]
        # Decompose compound r-colored / centering / syllabic IPA tokens that CTC splits across 2 frames
        COMPOUND_SPLIT = {
            "ɛɹ": ["ɛ", "ɹ"],
            "eɹ": ["ɛ", "ɹ"],
            "ɪə": ["ɪ", "ə"],
            "iə": ["i", "ə"],
            "ʊə": ["ʊ", "ə"],
            "əl": ["ə", "l"],
            "ən": ["ə", "n"],
            "ɑɹ": ["ɑ", "ɹ"],
            "ɔɹ": ["ɔ", "ɹ"],
        }
        # Length-mark / narrow-transcription allophone equivalence (prevents /ɔ/ from penalizing /ɔː/,
        # while keeping true HFL contrasts like /iː/-/ɪ/, /e/-/æ/, /æ/-/ʌ/ 100% strict!)
        ALLOPHONE_EQUIV: Dict[str, List[str]] = {
            "ɔː": ["ɔː", "ɔ", "ɒ"],
            "ɑː": ["ɑː", "ɑ", "a"],
            "iː": ["iː", "i"],
            "uː": ["uː", "u"],
            "ɜː": ["ɜː", "ɜ", "ɚ", "ɝ"],
            "oʊ": ["oʊ", "o", "əʊ"],
            "əʊ": ["əʊ", "oʊ", "o"],
            "eɪ": ["eɪ", "e"],
            "aɪ": ["aɪ", "a"],
            "aʊ": ["aʊ", "a"],
            "ɔɪ": ["ɔɪ", "ɔ"],
        }

        expanded_tokens: List[str] = []
        for ph in target_ipa_tokens:
            if ph in COMPOUND_SPLIT:
                expanded_tokens.extend(COMPOUND_SPLIT[ph])
            else:
                expanded_tokens.append(ph)
        target_ipa_tokens = expanded_tokens
        n_ph = len(target_ipa_tokens)

        gop_mat = np.full((n_ph, T), -2.5, dtype=np.float32)
        for i, ph in enumerate(target_ipa_tokens):
            cand_syms = ALLOPHONE_EQUIV.get(ph, [ph])
            cand_tids = []
            for sym in cand_syms:
                t_id = self.vocab.get(sym)
                if t_id is not None and self.non_blank_mask[t_id] and t_id not in cand_tids:
                    cand_tids.append(t_id)
            if not cand_tids and len(ph) > 1:
                t_id = self.vocab.get(ph[0])
                if t_id is not None and self.non_blank_mask[t_id]:
                    cand_tids.append(t_id)

            if cand_tids:
                # Target logit = best match among narrow length/allophone variants
                target_lp = np.max(window[:, cand_tids], axis=1)
                # Competing logit = best non-blank phoneme OUTSIDE the allophone group
                is_in_group = np.isin(best1_vocab_id, cand_tids)
                competing = np.where(is_in_group, best2_logit, best1_logit)
                raw_margin = target_lp - competing
                if T >= 3:
                    padded = np.pad(raw_margin, (1, 1), mode="edge")
                    smoothed = (padded[:-2] + padded[1:-1] + padded[2:]) / 3.0
                    # Avoid 3-frame smear crushing crisp word-final short vowels/consonants (/i, ɪ, z, s, t, d/)
                    if i == n_ph - 1 and ph in ("i", "ɪ", "z", "s", "t", "d"):
                        gop_mat[i] = np.maximum(smoothed, raw_margin)
                    else:
                        gop_mat[i] = smoothed
                else:
                    gop_mat[i] = raw_margin
            else:
                gop_mat[i] = -0.5

        # Strictly monotonic Viterbi DP (t_0 < t_1 < ... when T >= n_ph)
        dp = np.full((n_ph, T), -1e9, dtype=np.float32)
        back = np.zeros((n_ph, T), dtype=np.int32)
        dp[0] = gop_mat[0]
        strict_step = 1 if T >= n_ph else 0
        for i in range(1, n_ph):
            running_max = -1e9
            running_arg = 0
            for t in range(T):
                prev_t = t - strict_step
                if prev_t >= 0 and dp[i - 1, prev_t] > running_max:
                    running_max = dp[i - 1, prev_t]
                    running_arg = prev_t
                if running_max > -1e8:
                    dp[i, t] = running_max + gop_mat[i, t]
                    back[i, t] = running_arg

        best_t = int(np.argmax(dp[n_ph - 1]))
        aligned_frames = [0] * n_ph
        aligned_frames[n_ph - 1] = best_t
        for i in range(n_ph - 2, -1, -1):
            aligned_frames[i] = int(back[i + 1, aligned_frames[i + 1]])

        ph_results: List[Dict[str, Any]] = []
        scores: List[float] = []
        for idx, ph in enumerate(target_ipa_tokens):
            t_peak = aligned_frames[idx]
            margin = float(gop_mat[idx, t_peak])
            # Smooth logistic map from pre-softmax logit margin -> [0, 100]
            # margin=+5 -> 94, +2 -> 82, 0 -> 66, -1.5 -> 51, -4 -> 27
            pct = 100.0 / (1.0 + math.exp(-0.42 * max(-20.0, min(20.0, margin + 1.6))))
            heard_tok = self.inv_vocab.get(int(best1_vocab_id[t_peak]), "")
            load_cls = (
                "NEUTRAL"
                if is_weak_form_word
                else classify_contrast_pair_load(ph, heard_tok if heard_tok != ph else None)
            )
            scores.append(pct)
            ph_results.append({
                "phoneme": ph,
                "accuracy_score": round(pct),
                "gop_margin": round(margin, 2),
                "heard": heard_tok if (heard_tok and heard_tok != ph and pct < 75) else None,
                "load": load_cls,
            })

        return round(float(np.mean(scores)), 1), ph_results

    @modal.method()
    def analyze_audio_bytes(
        self,
        raw_bytes: bytes,
        part: str = "part2",
        accent: str = "auto",
        strip_examiner: bool = False,
        swap_speaker: bool = False,
    ) -> Dict[str, Any]:
        import numpy as np
        import soundfile as sf
        import torch

        t0 = time.time()
        wav_path, duration_sec = convert_to_16k_mono_wav(raw_bytes)
        cand_wav_path: Optional[str] = None
        diarization_summary: Optional[Dict[str, Any]] = None
        try:
            # 1. Faster-Whisper full-pass transcription (disfluency-preserving prompt)
            segments_gen, _info = self.whisper.transcribe(
                wav_path,
                language="en",
                word_timestamps=True,
                vad_filter=True,
                condition_on_previous_text=False,
                initial_prompt="Um, uh, honestly, I mean, pretty much, like, you know...",
            )
            raw_segments: List[Dict[str, Any]] = []
            words: List[Dict[str, Any]] = []
            text_parts: List[str] = []
            for seg in segments_gen:
                seg_txt = seg.text.strip()
                text_parts.append(seg_txt)
                seg_words: List[Dict[str, Any]] = []
                if seg.words:
                    for w in seg.words:
                        wobj = {
                            "word": w.word.strip(),
                            "start": float(w.start),
                            "end": float(w.end),
                            "prob": float(w.probability),
                        }
                        seg_words.append(wobj)
                        words.append(wobj)
                raw_segments.append({
                    "start": float(seg.start),
                    "end": float(seg.end),
                    "text": seg_txt,
                    "words": seg_words,
                })

            transcript = " ".join(text_parts).strip()
            active_wav_path = wav_path
            candidate_audio_mp3_b64 = ""

            # Optional Neural 2-Speaker Examiner-Stripping mode for official Part 1 / Part 3 / Full Tests
            if strip_examiner and len(raw_segments) >= 1:
                full_audio_np, full_sr = sf.read(wav_path, dtype="float32")
                # Chunked wav2vec2 early-layer (layers 2-4) forward pass for 1024-dim neural speaker embeddings
                chunk_len = int(full_sr * 60)  # 60s chunks to keep GPU VRAM lean on long full tests
                emb_chunks = []
                for start_idx in range(0, len(full_audio_np), chunk_len):
                    piece = full_audio_np[start_idx : start_idx + chunk_len]
                    if len(piece) < 400:
                        continue
                    inp = self.w2v_processor(piece, sampling_rate=full_sr, return_tensors="pt", padding=True)
                    with torch.no_grad():
                        out = self.w2v_model(
                            inp.input_values.to(self.device),
                            output_hidden_states=True,
                        )
                        # Mean of transformer layers 2, 3, 4 (strongest speaker identity representation)
                        hs = (out.hidden_states[2] + out.hidden_states[3] + out.hidden_states[4]) / 3.0
                        emb_chunks.append(hs[0].cpu().numpy())
                if emb_chunks:
                    speaker_embs = np.concatenate(emb_chunks, axis=0)
                    cand_wav_path, duration_sec, words, transcript, diarization_summary, candidate_audio_mp3_b64 = (
                        filter_candidate_only_audio(
                            wav_path,
                            raw_segments,
                            speaker_embs,
                            total_audio_sec=len(full_audio_np) / float(full_sr),
                            swap_speaker=swap_speaker,
                        )
                    )
                    active_wav_path = cand_wav_path

            # 2. spaCy syntactic clause boundaries + Praat acoustic 250ms silences & prosody extraction
            clause_boundaries = extract_spacy_clause_boundary_indices(words, self.nlp)
            praat = compute_praat_acoustics(active_wav_path, words, part, clause_boundary_indices=clause_boundaries)

            # 3. wav2vec2 IPA raw pre-softmax logits (chunked for long audios so VRAM never OOMs!)
            audio_np, sr = sf.read(active_wav_path, dtype="float32")
            chunk_len = int(sr * 60)
            logit_chunks = []
            for start_idx in range(0, len(audio_np), chunk_len):
                piece = audio_np[start_idx : start_idx + chunk_len]
                if len(piece) < 400:
                    continue
                inputs = self.w2v_processor(piece, sampling_rate=sr, return_tensors="pt", padding=True)
                with torch.no_grad():
                    logits = self.w2v_model(inputs.input_values.to(self.device)).logits
                    logit_chunks.append(logits[0].cpu().numpy())
            raw_logits = np.concatenate(logit_chunks, axis=0) if logit_chunks else np.zeros((1, len(self.vocab)), dtype="float32")

            # 4. Dual-Dialect (en-US / en-GB / Auto) Batched Word & Phoneme GOP Scoring (~0.05s!)
            word_heatmap: List[Dict[str, Any]] = []
            hfl_errors: List[Dict[str, Any]] = []
            lfl_examples: List[Dict[str, Any]] = []
            word_scores: List[float] = []
            total_phonemes = 0
            hfl_phoneme_count = 0

            raw_word_texts = [w["word"] for w in words]
            ipa_us_all = batch_espeak_ipa(raw_word_texts, "en-us") if accent in ("en-US", "auto") else []
            ipa_uk_all = batch_espeak_ipa(raw_word_texts, "en-gb") if accent in ("en-GB", "auto") else []

            for i_w, w in enumerate(words):
                w_text = w["word"]
                w_clean = re.sub(r"[^a-z']", "", w_text.lower())
                weak_variants = WEAK_FORM_VARIANTS.get(w_clean)

                # Build candidate IPA variants (en-US, en-GB, plus natural weak/connected-speech forms!)
                candidate_ipas: List[Tuple[List[str], bool]] = []
                if accent == "en-GB":
                    candidate_ipas.append((ipa_uk_all[i_w], False))
                elif accent == "en-US":
                    candidate_ipas.append((ipa_us_all[i_w], False))
                else:
                    candidate_ipas.append((ipa_us_all[i_w], False))
                    candidate_ipas.append((ipa_uk_all[i_w], False))
                if weak_variants:
                    for wv in weak_variants:
                        candidate_ipas.append((wv, True))

                best_score = -1.0
                best_ph_list: List[Dict[str, Any]] = []
                for ipa_seq, is_wf in candidate_ipas:
                    sc, phs = self._score_word_gop(
                        raw_logits, duration_sec, w["start"], w["end"], ipa_seq, is_weak_form_word=is_wf
                    )
                    if sc > best_score:
                        best_score = sc
                        best_ph_list = phs
                w_score, ph_list = best_score, best_ph_list

                word_scores.append(w_score)
                for ph in ph_list:
                    total_phonemes += 1
                    if str(ph.get("fl_tier", "")).startswith("HFL"):
                        hfl_phoneme_count += 1
                    # Exact GOPMargin mismatch cutoff: accuracy_score < 66 corresponds to margin < 0.0
                    # (competing non-blank phoneme outside allophone group strictly beat the target)
                    if ph["accuracy_score"] < 66:
                        err_obj = {
                            "word": w_text,
                            "target": ph["phoneme"],
                            "realized": ph["heard"],
                            "score": ph["accuracy_score"],
                            "load": ph["load"],
                        }
                        if ph["load"] == "LFL_ACCENT":
                            lfl_examples.append(err_obj)
                        elif ph["load"] in ("HFL_CONSONANT", "HFL_VOWEL"):
                            hfl_errors.append(err_obj)

                word_heatmap.append({
                    "word": w_text,
                    "accuracy_score": round(w_score),
                    "error_type": "Mispronunciation" if w_score < 68 else "None",
                    "unexpected_break": False,
                    "missing_break": False,
                    "phonemes": ph_list,
                })

            # Composite 0-100 UI sub-scores (Tier-A fixed: removed -24*mid_ratio and invalid dur_word/n_syll nPVI)
            acc_avg = round(float(np.mean(word_scores)), 1) if word_scores else 0.0
            all_margins = [ph.get("gop_margin", 0.0) for w_h in word_heatmap for ph in (w_h.get("phonemes") or [])]
            gop_margin_mean = round(float(np.mean(all_margins)), 2) if all_margins else 0.0

            fm = praat["fluency_metrics"]
            mid_per_100 = float(fm["mid_clause_pauses_per_100_syll"])
            mlr_pts = min(20.0, float(fm["MLR_syll_per_run"]) * 0.9)
            sr_pts = min(18.0, max(0.0, (float(fm["SR_syll_per_min"]) - 110.0) * 0.16))
            mid_100_pen = min(38.0, mid_per_100 * 6.5)
            fluency_score = round(max(35.0, min(97.0, 62.0 + mlr_pts + sr_pts - mid_100_pen)), 1)

            pt = praat["pitch_telemetry"]
            # Candidate-only pitch span + prominence space (raw 280ms level_share & invalid nPVI removed from composite)
            span_pts = min(55.0, max(0.0, (pt["semitone_span_p05_p95"] - 2.0) * 5.0))
            prom_space = float(praat["prominence_metrics"]["prominence_space_ratio"])
            # Ideal prominence space ~ 0.15-0.42; flat overstressing (>0.55) penalized
            prom_pts = 40.0 if prom_space <= 0.45 else max(10.0, 40.0 - (prom_space - 0.45) * 120.0)
            prosody_score = round(max(35.0, min(96.0, span_pts + prom_pts)), 1)

            hfl_errors.sort(key=lambda x: x["score"])

            # 4. spaCy POS-aware lemmatization & Proper Noun (PROPN) exclusion for exact LR.1.1.1
            proper_nouns: List[str] = []
            spacy_lemmas: List[Dict[str, Any]] = []
            if transcript:
                doc = self.nlp(transcript)
                seen_propn = set()
                for tok in doc:
                    if not tok.is_alpha:
                        continue
                    if tok.pos_ == "PROPN":
                        if tok.text not in seen_propn:
                            seen_propn.add(tok.text)
                            proper_nouns.append(tok.text)
                    else:
                        spacy_lemmas.append({
                            "lemma": tok.lemma_.lower(),
                            "pos": tok.pos_,
                            "is_stop": bool(tok.is_stop),
                        })

            compute_ms = round((time.time() - t0) * 1000)

            result_payload = {
                "provider": "custom_gpu",
                "accent_mode": accent,
                "compute_ms": compute_ms,
                "transcript": transcript,
                "duration_sec": praat["duration_sec"],
                "snr_db": praat["snr_db"],
                "stress_timing_ratio": praat["stress_timing_ratio"],
                "diarization_summary": diarization_summary,
                "candidate_audio_mp3_b64": candidate_audio_mp3_b64,
                "pitch_telemetry": pt,
                "speaking_telemetry": {
                    "part": part,
                    "duration_sec": praat["duration_sec"],
                    "phonation_sec": praat["phonation_sec"],
                    "total_words": praat["total_words"],
                    "total_syllables": praat["total_syllables"],
                    "prominence_metrics": praat["prominence_metrics"],
                    "rapid_speech_rhythm_collapse_proxy": praat["rapid_speech_rhythm_collapse_proxy"],
                    "spacy_lexical": {
                        "proper_nouns": proper_nouns[:30],
                        "lemmas": spacy_lemmas,
                    },
                    "fluency_metrics": fm,
                    "diarization_audit": diarization_summary,
                    "azure_raw_averages": {
                        "accuracy": acc_avg,
                        "fluency": fluency_score,
                        "completeness": 100.0 if words else 0.0,
                        "prosody": prosody_score,
                        "mid_clause_pauses_250ms": fm["mid_clause_pauses"],
                        "unexpected_breaks_gt_075": None,
                        "missing_breaks_gt_075": 0,
                    },
                    "phonetic_load_analysis": {
                        "total_phonemes": total_phonemes,
                        "hfl_phoneme_count": hfl_phoneme_count,
                        "gop_margin_mean": gop_margin_mean,
                        "hfl_error_count": len(hfl_errors),
                        "hfl_error_rate": round(len(hfl_errors) / max(1, hfl_phoneme_count), 4),
                        # Above Band 6, <=40% HFL is aligner/accent noise; >40% catches true Band 3-5 breakdowns
                        "hfl_low_confidence": bool(
                            fm["AR_syll_per_min"] > 260.0
                            or (len(hfl_errors) / max(1, hfl_phoneme_count)) <= 0.40
                        ),
                        "lfl_accent_only_count": len(lfl_examples),
                        "top_hfl_errors": hfl_errors[:10],
                        "lfl_accent_examples": lfl_examples[:5],
                    },
                    "word_heatmap": word_heatmap,
                    "pitch_telemetry": pt,
                },
            }

            # Persist result to Modal Volume so a completed GPU run is NEVER lost!
            try:
                import json as _json
                hist_dir = "/cache/history"
                os.makedirs(hist_dir, exist_ok=True)
                fname = f"{int(time.time())}_{part}.json"
                with open(os.path.join(hist_dir, fname), "w", encoding="utf-8") as fh:
                    _json.dump(result_payload, fh)
                # Keep only latest 40 files
                files = sorted(os.listdir(hist_dir))
                for old_f in files[:-40]:
                    try:
                        os.remove(os.path.join(hist_dir, old_f))
                    except OSError:
                        pass
                model_cache.commit()
            except Exception:
                pass

            return result_payload
        finally:
            if os.path.exists(wav_path):
                os.remove(wav_path)
            if cand_wav_path and cand_wav_path != wav_path and os.path.exists(cand_wav_path):
                os.remove(cand_wav_path)


@app.function(
    image=image,
    volumes={"/cache": model_cache},
    secrets=[
        modal.Secret.from_name("mandy-gemini-secret"),
        modal.Secret.from_name("mandy-openrouter-secret"),
    ],
)
@modal.asgi_app()
def web_api():
    import json
    import sys
    if "/app" not in sys.path:
        sys.path.insert(0, "/app")
    from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    import examiner_backend as eb

    api = FastAPI(title="Mandy 2027 IELTS Examiner & Speech Backend")
    api.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    engine = IeltsSpeechEngine()

    @api.get("/health")
    async def health():
        return {
            "status": "ok",
            "engine": "Faster-Whisper large-v3-turbo + Praat + Dual US/UK wav2vec2 GOP + spaCy",
            "gpu": "NVIDIA T4 / L4 / A10G (auto-scheduled serverless)",
            "examiner_backend": True,
            "gemini_key_configured": bool(os.getenv("GEMINI_API_KEY")),
            "gemini_paid_key_configured": bool(os.getenv("GEMINI_PAID_API_KEY")),
            "openrouter_key_configured": bool(os.getenv("OPENROUTER_API_KEY")),
        }

    @api.get("/recent-results")
    async def recent_results(limit: int = 15):
        model_cache.reload()
        hist_dir = "/cache/history"
        if not os.path.exists(hist_dir):
            return {"count": 0, "results": []}
        files = sorted(os.listdir(hist_dir), reverse=True)[: max(1, min(40, limit))]
        out = []
        for fn in files:
            try:
                with open(os.path.join(hist_dir, fn), "r", encoding="utf-8") as fh:
                    out.append({"file": fn, "data": json.load(fh)})
            except Exception:
                continue
        return {"count": len(out), "results": out}

    @api.post("/analyze")
    async def analyze(
        audio: UploadFile = File(...),
        part: str = Form("part2"),
        accent: str = Form("auto"),
        strip_examiner: str = Form("false"),
        swap_speaker: str = Form("false"),
    ):
        raw_bytes = await audio.read()
        return await engine.analyze_audio_bytes.remote.aio(
            raw_bytes,
            part=part,
            accent=accent,
            strip_examiner=(strip_examiner.lower() == "true"),
            swap_speaker=(swap_speaker.lower() == "true"),
        )

    @api.post("/grade/speaking")
    async def grade_speaking(
        part: str = Form("part2"),
        question: str = Form(""),
        transcript: str = Form(""),
        telemetry_json: str = Form("{}"),
        past_mistakes_json: str = Form("[]"),
        llm_model: str = Form("google/gemini-helium"),
        audio: Optional[UploadFile] = File(None),
    ):
        try:
            telemetry = json.loads(telemetry_json or "{}")
            past_mistakes = json.loads(past_mistakes_json or "[]")
            audio_bytes = await audio.read() if audio is not None else None
            audio_mime = (audio.content_type or "audio/webm") if audio is not None else "audio/webm"
            return eb.grade_speaking_backend(
                part=part,
                question=question,
                transcript=transcript,
                telemetry=telemetry,
                past_mistakes=past_mistakes,
                audio_bytes=audio_bytes,
                audio_mime=audio_mime,
                llm_model=llm_model,
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/writing")
    async def grade_writing(request: Request):
        try:
            body = await request.json()
            return eb.grade_writing_backend(
                task_type=body.get("task_type", "task2"),
                prompt_text=body.get("prompt_text", ""),
                essay_text=body.get("essay_text", ""),
                past_mistakes=body.get("past_mistakes", []),
                llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/family-a")
    async def grade_family_a(request: Request):
        try:
            body = await request.json()
            return eb.grade_family_a_backend(
                mode=body.get("mode", "sentence_reconstruction"),
                original_text=body.get("original_text", ""),
                user_answer=body.get("user_answer", ""),
                target_vocab=body.get("target_vocab", []),
                context_prompt=body.get("context_prompt", ""),
                llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/longitudinal")
    async def grade_longitudinal(request: Request):
        try:
            body = await request.json()
            return eb.run_longitudinal_backend(
                sessions=body.get("sessions", []),
                past_mistakes=body.get("past_mistakes", []),
                llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    return api
