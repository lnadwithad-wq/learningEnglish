"""
modal_speech_engine.py

Mandy's 2027 Self-Hosted Serverless GPU Speech Assessment & Shadowing Microservice
(Modal.com · NVIDIA T4 / L4 / A10G · 100% Commercially Permissible Stack)
----------------------------------------------------------------------------------------------
Upgraded v2.3 (QC-Patched + Provisional Ridge-4 Calibration):
  - QC-01..QC-10: zero_infinity=False, explicit empty frames, smooth C-infinity accuracy,
    survivorship/guard fixes, HFL-safe en-AU, numeric normalizer, cross-file contract.
  - v2.3: Evaluates all 3 accents (en-US, en-GB, en-AU) + logs accent_scores & accent_lock_margin,
    adjacent-phoneme bleed & fast-speech function-word coda <DEL> filter, SNR < 18 dB gate,
    and provisional 4-feature Ridge calibration (pp_af_mean, low_conf_rate, AR, MLR).
  - Preserves existing Modal Volume, 2-speaker neural examiner-stripping, and /health Gemini key flags.
"""

import hashlib
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

import modal

if "/app" not in sys.path:
    sys.path.insert(0, "/app")
_LOCAL_DIR = os.path.dirname(os.path.abspath(__file__))
if _LOCAL_DIR not in sys.path:
    sys.path.insert(0, _LOCAL_DIR)

from connected_speech_lattice import (
    HFL_CONTRAST_PAIRS,
    ALLOPHONE_EQUIV,
    COMPOUND_RHOTIC_EQUIV,
    DISFLUENCY_FILLERS,
    FAST_SPEECH_ELIDABLE_CODAS,
    FAST_SPEECH_FUNCTION_ELISION_WORDS,
    ConnectedSpeechLatticeCompiler,
    classify_contrast_pair_load,
    normalize_espeak_ipa,
)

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
        "torchaudio==2.5.1",
        "transformers==4.47.1",
        "phonemizer==3.3.0",
        "spacy==3.8.3",
        "httpx==0.28.1",
    )
    .run_commands("python -m spacy download en_core_web_sm")
    .add_local_dir(os.path.join(os.path.dirname(__file__), "prompts"), remote_path="/app/prompts")
    .add_local_file(
        os.path.join(os.path.dirname(__file__), "connected_speech_lattice.py"),
        remote_path="/app/connected_speech_lattice.py",
    )
    .add_local_file(
        os.path.join(os.path.dirname(__file__), "examiner_backend.py"),
        remote_path="/app/examiner_backend.py",
    )
    .add_local_file(
        os.path.join(os.path.dirname(__file__), "scoring_calibration_engine.py"),
        remote_path="/app/scoring_calibration_engine.py",
    )
)

CLAUSE_BOUNDARY_WORDS = {
    "and", "but", "or", "so", "because", "although", "though", "while", "when",
    "if", "which", "who", "that", "however", "therefore", "actually", "well",
}

EXAMINER_CUE_REGEX = re.compile(
    r"(\?|\b(?:good morning|good afternoon|my name is|can you tell me|tell me about|let's talk about|"
    r"now let's|part one|part two|part three|i'd like you to describe|thank you very much|"
    r"do you think|why do you|what kind of|how do you|would you like|all right|okay thank you)\b)",
    re.IGNORECASE,
)

MAX_CHUNK_SEC = 12.0
MAX_CHUNK_PHONES = 240
MAX_ALIGN_CHUNK_SEC = 14.0
MAX_ALIGN_CHUNK_WORDS = 45
ALIGN_CHUNK_PAD_SEC = 0.35
MAX_PP_AF_IPU_PHONES = 80
CHUNK_PAD_SEC = 0.50
W2V_STRIDE_SAMPLES = 320  # 20 ms at 16 kHz


@dataclass
class ChunkLogits:
    t_core_start: float
    t_core_end: float
    t_pad_start: float
    logits: Any


def run_fast_audio_qa(wav_path: str) -> Dict[str, Any]:
    import numpy as np
    import soundfile as sf

    audio, sr = sf.read(wav_path, dtype="float32")
    if audio.ndim > 1:
        audio = np.mean(audio, axis=1)
    duration = float(len(audio) / max(1, sr))
    flags: List[str] = []

    if duration < 0.35:
        flags.append("TOO_SHORT")

    frame_len = max(160, int(0.025 * sr))
    n_frames = len(audio) // frame_len
    if n_frames >= 4:
        framed = audio[: n_frames * frame_len].reshape(n_frames, frame_len)
        f_rms = np.sqrt(np.mean(framed ** 2, axis=1) + 1e-12)
        active = f_rms[f_rms >= np.percentile(f_rms, 50)]
        rms = float(np.mean(active)) if len(active) else float(np.sqrt(np.mean(audio ** 2)) + 1e-12)
    else:
        rms = float(np.sqrt(np.mean(audio ** 2)) + 1e-12)
    rms_db = round(20.0 * math.log10(max(1e-12, rms)), 1)
    if rms_db < -48.0:
        flags.append("NEAR_SILENT")

    clip_ratio = float(np.mean(np.abs(audio) >= 0.995))
    if clip_ratio > 0.01:
        flags.append("CLIPPING")

    hf_ratio_db = 0.0
    if duration >= 2.0 and sr >= 16000 and len(audio) >= 2048:
        spec = np.abs(np.fft.rfft(audio * np.hanning(len(audio)))) ** 2
        freqs = np.fft.rfftfreq(len(audio), d=1.0 / sr)
        low_e = float(np.sum(spec[(freqs >= 100) & (freqs <= 3400)]) + 1e-12)
        high_e = float(np.sum(spec[(freqs > 4000) & (freqs <= 7500)]) + 1e-12)
        hf_ratio_db = round(10.0 * math.log10(high_e / low_e), 1)
        if hf_ratio_db < -35.0:
            flags.append("NARROWBAND_LOW_HF")

    hard_fail = any(f in ("TOO_SHORT", "NEAR_SILENT") for f in flags)
    return {
        "status": "FAIL" if hard_fail else ("WARN" if flags else "PASS"),
        "duration_sec": round(duration, 2),
        "rms_db": rms_db,
        "clip_ratio": round(clip_ratio, 4),
        "hf_ratio_db": hf_ratio_db,
        "flags": flags,
    }


def _split_segments_at_sentences(raw_segments: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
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
    long_idxs = [i for i, u in enumerate(utterances) if (u["end"] - u["start"]) >= 1.0]
    pool = long_idxs if len(long_idxs) >= 2 else list(range(n))
    best_dist = -1.0
    c0_idx, c1_idx = pool[0], pool[min(1, len(pool) - 1)]
    for i_pos in range(len(pool)):
        for j_pos in range(i_pos + 1, len(pool)):
            a, b = pool[i_pos], pool[j_pos]
            d = 1.0 - float(np.dot(X[a], X[b]))
            if d > best_dist:
                best_dist = d
                c0_idx, c1_idx = a, b

    c0, c1 = X[c0_idx].copy(), X[c1_idx].copy()
    labels = [0] * n
    for _ in range(15):
        new_labels = [0 if float(np.dot(X[i], c0)) >= float(np.dot(X[i], c1)) else 1 for i in range(n)]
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

    def cluster_examiner_score(cid: int) -> Tuple[float, float]:
        segs = [utterances[i] for i, l in enumerate(labels) if l == cid]
        if not segs:
            return (-1.0, 0.0)
        cue_hits = sum(1 for s in segs if EXAMINER_CUE_REGEX.search(s["text"]))
        total_dur = sum(max(0.1, s["end"] - s["start"]) for s in segs)
        return (cue_hits / len(segs), -total_dur)

    examiner_cluster = 0 if cluster_examiner_score(0) >= cluster_examiner_score(1) else 1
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

    gap_samples = int(0.14 * sr)
    silence = np.zeros(gap_samples, dtype="float32")
    chunks_arr = []
    cand_words: List[Dict[str, Any]] = []
    cand_texts: List[str] = []
    cursor_sec = 0.0

    for seg in cand_segs:
        s0 = max(0, int(seg["start"] * sr))
        s1 = min(len(audio_np), max(s0 + 160, int(seg["end"] * sr)))
        clip = audio_np[s0:s1]
        chunks_arr.append(clip)
        chunks_arr.append(silence)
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

    out_audio = np.concatenate(chunks_arr)
    tmp_cand = tempfile.NamedTemporaryFile(suffix="_cand.wav", delete=False)
    tmp_cand.close()
    sf.write(tmp_cand.name, out_audio, sr)
    cand_dur = len(out_audio) / float(sr)

    cand_preview_b64 = ""
    tmp_mp3 = tmp_cand.name.replace(".wav", ".mp3")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", tmp_cand.name, "-ac", "1", "-b:a", "32k", tmp_mp3],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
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


def _align_scripted_reference(
    reference_text: str,
    asr_words: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    ref_raw = [t for t in (reference_text or "").strip().split() if re.sub(r"[^a-zA-Z0-9']", "", t)]
    if not ref_raw:
        return asr_words

    def _norm(tok: str) -> str:
        return re.sub(r"[^a-z0-9']", "", (tok or "").lower())

    m, n = len(ref_raw), len(asr_words)
    sub_cost = 1.5
    dp = [[0.0] * (n + 1) for _ in range(m + 1)]
    for i in range(1, m + 1):
        dp[i][0] = float(i)
    for j in range(1, n + 1):
        dp[0][j] = float(j)
    for i in range(1, m + 1):
        ri = _norm(ref_raw[i - 1])
        for j in range(1, n + 1):
            aj = _norm(asr_words[j - 1].get("word", ""))
            cost = 0.0 if ri == aj else sub_cost
            dp[i][j] = min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1.0, dp[i][j - 1] + 1.0)

    ops: List[Tuple[str, Optional[int], Optional[int]]] = []
    i, j = m, n
    while i > 0 or j > 0:
        if i > 0 and j > 0:
            cost = 0.0 if _norm(ref_raw[i - 1]) == _norm(asr_words[j - 1].get("word", "")) else sub_cost
            if abs(dp[i][j] - (dp[i - 1][j - 1] + cost)) < 1e-9:
                ops.append(("MATCH" if cost == 0.0 else "SUB", i - 1, j - 1))
                i -= 1
                j -= 1
                continue
        if i > 0 and abs(dp[i][j] - (dp[i - 1][j] + 1.0)) < 1e-9:
            ops.append(("OMISSION", i - 1, None))
            i -= 1
        else:
            ops.append(("INSERTION", None, j - 1))
            j -= 1
    ops.reverse()

    aligned: List[Dict[str, Any]] = []
    for kind, ri, aj in ops:
        if kind == "OMISSION" and ri is not None:
            aligned.append({
                "word": ref_raw[ri],
                "start": None,
                "end": None,
                "prob": 0.0,
                "script_status": "Omission",
            })
        elif kind == "INSERTION" and aj is not None:
            w = dict(asr_words[aj])
            w["script_status"] = "Insertion"
            aligned.append(w)
        elif ri is not None and aj is not None:
            w = dict(asr_words[aj])
            w["word"] = ref_raw[ri]
            w["asr_heard_word"] = asr_words[aj].get("word", "")
            w["script_status"] = "Match" if kind == "MATCH" else "Substitution"
            aligned.append(w)
    return aligned


def _extract_semitone_contour(wav_path: str, time_step: float = 0.02) -> Tuple[List[float], float, float]:
    import numpy as np
    import parselmouth

    snd = parselmouth.Sound(wav_path)
    p1 = snd.to_pitch(time_step=time_step, pitch_floor=65.0, pitch_ceiling=500.0)
    f0_1 = p1.selected_array["frequency"]
    v1 = f0_1[f0_1 > 0]
    if len(v1) >= 5:
        floor = max(55.0, min(140.0, 0.72 * float(np.percentile(v1, 25))))
        ceil = min(550.0, max(260.0, 1.85 * float(np.percentile(v1, 75))))
        f0 = snd.to_pitch(time_step=time_step, pitch_floor=floor, pitch_ceiling=ceil).selected_array["frequency"]
    else:
        f0 = f0_1

    voiced = f0[f0 > 0]
    voiced_ratio = float(len(voiced) / max(1, len(f0)))
    if len(voiced) < 4:
        return [], float(snd.get_total_duration()), voiced_ratio
    med = float(np.median(voiced))
    st = [12.0 * math.log2(float(x) / med) for x in voiced]
    return st, float(snd.get_total_duration()), voiced_ratio


def compute_shadowing_dtw(student_wav: str, ref_wav: str) -> Dict[str, Any]:
    import numpy as np

    st_stu, dur_stu, vr_stu = _extract_semitone_contour(student_wav)
    st_ref, dur_ref, vr_ref = _extract_semitone_contour(ref_wav)
    if len(st_stu) < 4 or len(st_ref) < 4:
        return {"shadowing_score": 0.0, "pitch_dtw_mae_st": None, "tempo_ratio": round(dur_stu / max(0.1, dur_ref), 2), "status": "INSUFFICIENT_VOICED_FRAMES"}

    max_pts = min(300, max(len(st_stu), len(st_ref)))
    if len(st_stu) > max_pts:
        st_stu = [st_stu[i] for i in np.linspace(0, len(st_stu) - 1, max_pts).astype(int)]
    if len(st_ref) > max_pts:
        st_ref = [st_ref[i] for i in np.linspace(0, len(st_ref) - 1, max_pts).astype(int)]

    M, N = len(st_stu), len(st_ref)
    band = max(3, int(0.25 * max(M, N)), abs(M - N) + 2)
    dp = np.full((M + 1, N + 1), np.inf, dtype=np.float64)
    dp[0, 0] = 0.0
    for i in range(1, M + 1):
        for j in range(max(1, i - band), min(N, i + band) + 1):
            dp[i, j] = abs(st_stu[i - 1] - st_ref[j - 1]) + min(dp[i - 1, j], dp[i, j - 1], dp[i - 1, j - 1])

    mae_st = float(dp[M, N] / max(1, max(M, N)))
    pitch_score = max(0.0, min(100.0, 100.0 - mae_st * 18.0))
    tempo_ratio = dur_stu / max(0.1, dur_ref)
    tempo_pen = min(35.0, abs(1.0 - tempo_ratio) * 60.0)
    pause_mismatch = abs(vr_stu - vr_ref)
    pause_pen = min(20.0, max(0.0, (pause_mismatch - 0.08) * 65.0))
    overall = round(max(0.0, min(100.0, 0.70 * pitch_score + 0.20 * max(0.0, 100.0 - tempo_pen) + 0.10 * max(0.0, 100.0 - pause_pen * 5.0))), 1)
    return {
        "shadowing_score": overall,
        "pitch_match_score": round(pitch_score, 1),
        "pitch_dtw_mae_st": round(mae_st, 2),
        "tempo_ratio": round(tempo_ratio, 2),
        "pause_ratio_delta": round(pause_mismatch, 3),
        "status": "OK",
    }


_ONES = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
    "seventeen", "eighteen", "nineteen",
]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_ORDINAL_MAP = {
    "one": "first", "two": "second", "three": "third", "five": "fifth",
    "eight": "eighth", "nine": "ninth", "twelve": "twelfth",
}


def _int_to_words(n: int) -> str:
    if n < 0:
        return "minus " + _int_to_words(-n)
    if n < 20:
        return _ONES[n]
    if n < 100:
        t, r = divmod(n, 10)
        return _TENS[t] if r == 0 else f"{_TENS[t]} {_ONES[r]}"
    if n < 1000:
        h, r = divmod(n, 100)
        return f"{_ONES[h]} hundred" if r == 0 else f"{_ONES[h]} hundred {_int_to_words(r)}"
    if 1900 <= n <= 2099:
        hi, lo = divmod(n, 100)
        if lo == 0:
            return "two thousand" if n == 2000 else f"{_int_to_words(hi)} hundred"
        if hi == 20 and lo < 10:
            return f"two thousand {_ONES[lo]}"
        return f"{_int_to_words(hi)} oh {_ONES[lo]}" if lo < 10 else f"{_int_to_words(hi)} {_int_to_words(lo)}"
    if n < 1_000_000:
        th, r = divmod(n, 1000)
        return f"{_int_to_words(th)} thousand" if r == 0 else f"{_int_to_words(th)} thousand {_int_to_words(r)}"
    if n < 1_000_000_000:
        mil, r = divmod(n, 1_000_000)
        return f"{_int_to_words(mil)} million" if r == 0 else f"{_int_to_words(mil)} million {_int_to_words(r)}"
    if n < 1_000_000_000_000:
        bil, r = divmod(n, 1_000_000_000)
        return f"{_int_to_words(bil)} billion" if r == 0 else f"{_int_to_words(bil)} billion {_int_to_words(r)}"
    return " ".join(_ONES[int(ch)] for ch in str(n))


def _normalize_token_for_espeak(orig: str) -> str:
    raw = (orig or "").strip()
    if not raw:
        return ""
    if not any(ch.isdigit() for ch in raw):
        return re.sub(r"[^a-zA-Z'-]", "", raw).strip().lower()

    stripped = re.sub(r"^[(\[\"'“]+|[)\],.!?;:\"'”]+$", "", raw)
    if not stripped:
        return ""

    if "/" in stripped:
        parts = [_normalize_token_for_espeak(p) for p in stripped.split("/") if p.strip()]
        return " ".join(p for p in parts if p)

    if stripped.startswith("-") and len(stripped) > 1 and stripped[1].isdigit() and "-" not in stripped[1:]:
        sub = _normalize_token_for_espeak(stripped[1:])
        return f"minus {sub}" if sub else ""

    if "-" in stripped:
        parts = [_normalize_token_for_espeak(p) for p in stripped.split("-") if p.strip()]
        return " ".join(p for p in parts if p)

    currency_suffix = ""
    if stripped.startswith("$"):
        currency_suffix = " dollars"
        stripped = stripped[1:]
    elif stripped.startswith("£"):
        currency_suffix = " pounds"
        stripped = stripped[1:]
    elif stripped.startswith("€"):
        currency_suffix = " euros"
        stripped = stripped[1:]

    has_pct = stripped.endswith("%")
    if has_pct:
        stripped = stripped[:-1]
    clean_num = stripped.replace(",", "")

    m_dec = re.fullmatch(r"(\d+)'?s", clean_num, flags=re.IGNORECASE)
    if m_dec:
        base = _int_to_words(int(m_dec.group(1)))
        if base.endswith("y"):
            return base[:-1] + "ies"
        return base + "s"

    m_ord = re.fullmatch(r"(\d+)(st|nd|rd|th)", clean_num, flags=re.IGNORECASE)
    if m_ord:
        parts = _int_to_words(int(m_ord.group(1))).split()
        last = parts[-1]
        if last in _ORDINAL_MAP:
            parts[-1] = _ORDINAL_MAP[last]
        elif last.endswith("y"):
            parts[-1] = last[:-1] + "ieth"
        else:
            parts[-1] = last + "th"
        return " ".join(parts)

    m_unit = re.fullmatch(r"(\d+(?:\.\d+)?)([a-zA-Z]+)", clean_num)
    if m_unit:
        num_words = _normalize_token_for_espeak(m_unit.group(1))
        unit_str = m_unit.group(2).lower()
        return f"{num_words} {unit_str}".strip()

    m_flt = re.fullmatch(r"(\d+)\.(\d+)", clean_num)
    if m_flt:
        left = _int_to_words(int(m_flt.group(1)))
        right = " ".join(_ONES[int(c)] for c in m_flt.group(2))
        out = f"{left} point {right}"
    elif clean_num.isdigit():
        out = _int_to_words(int(clean_num))
    else:
        expanded = re.sub(r"\d+", lambda m: " " + _int_to_words(int(m.group(0))) + " ", clean_num)
        return re.sub(r"\s+", " ", re.sub(r"[^a-zA-Z'\s]", " ", expanded)).strip().lower()

    if has_pct:
        out += " percent"
    elif currency_suffix:
        out += currency_suffix
    return out


@lru_cache(maxsize=16384)
def _espeak_single_cached(word_clean: str, voice: str) -> Tuple[str, ...]:
    from phonemizer import phonemize
    from phonemizer.separator import Separator

    try:
        sep = Separator(phone=" ", word=None, syllable="")
        out = phonemize([word_clean], language=voice, backend="espeak", separator=sep, strip=True, preserve_punctuation=False, with_stress=False, njobs=1)
        return tuple(t.strip() for t in (out[0] if out else "").split() if t.strip())
    except Exception:
        return ()


def batch_espeak_ipa(words_list: List[str], voice: str = "en-us", accent_profile: Optional[str] = None) -> List[List[str]]:
    prof = accent_profile or ("en-GB" if "gb" in voice.lower() else "en-US")
    results: List[List[str]] = []
    for orig in words_list:
        spoken = _normalize_token_for_espeak(orig)
        if not spoken:
            results.append([])
            continue
        raw_phones: List[str] = []
        for sub_w in spoken.split():
            raw_phones.extend(_espeak_single_cached(sub_w, voice))
        results.append(normalize_espeak_ipa(orig, raw_phones, accent_profile=prof))
    return results


def extract_spacy_clause_boundary_indices(words: List[Dict[str, Any]], nlp: Any) -> set:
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
        if tok.dep_ in clause_deps or tok.pos_ in ("SCONJ", "CCONJ") or tok.lower_ in CLAUSE_BOUNDARY_WORDS:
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
    in_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".input")
    out_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".wav")
    in_tmp.write(raw_bytes)
    in_tmp.close()
    out_tmp.close()
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", in_tmp.name, "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", out_tmp.name],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        import soundfile as sf
        return out_tmp.name, float(sf.info(out_tmp.name).duration)
    finally:
        if os.path.exists(in_tmp.name):
            os.remove(in_tmp.name)


def compute_praat_acoustics(wav_path: str, words: List[Dict[str, Any]], part: str, clause_boundary_indices: Optional[set] = None) -> Dict[str, Any]:
    import numpy as np
    import parselmouth

    snd = parselmouth.Sound(wav_path)
    duration = float(snd.get_total_duration())

    p1 = snd.to_pitch(time_step=0.02, pitch_floor=65.0, pitch_ceiling=500.0)
    v1 = p1.selected_array["frequency"][p1.selected_array["frequency"] > 0]
    if len(v1) >= 5:
        floor = max(55.0, min(140.0, 0.72 * float(np.percentile(v1, 25))))
        ceil = min(550.0, max(260.0, 1.85 * float(np.percentile(v1, 75))))
        pitch = snd.to_pitch(time_step=0.02, pitch_floor=floor, pitch_ceiling=ceil)
    else:
        pitch = p1

    f0_vals = pitch.selected_array["frequency"]
    voiced = f0_vals[f0_vals > 0]
    if len(voiced) >= 5:
        f05, f50, f95 = float(np.percentile(voiced, 5)), float(np.percentile(voiced, 50)), float(np.percentile(voiced, 95))
        semitone_span = round(12.0 * math.log2(max(1.0, f95) / max(1.0, f05)), 2)
        voiced_ratio = round(len(voiced) / max(1, len(f0_vals)), 2)
    else:
        f50, semitone_span, voiced_ratio = None, 0.0, 0.0

    intensity = snd.to_intensity(time_step=0.01)
    int_vals = intensity.values[0]
    int_p90 = float(np.percentile(int_vals, 90)) if len(int_vals) > 5 else 65.0
    int_p15 = float(np.percentile(int_vals, 15)) if len(int_vals) > 5 else 45.0
    int_p10 = float(np.percentile(int_vals, 10)) if len(int_vals) > 5 else 42.0
    snr_db = round(int_p90 - int_p15, 1)
    silence_thresh_db = min(int_p90 - 10.0, max(int_p90 - 18.0, int_p10 + 8.0))

    pause_cutoff_ms = 250
    acoustic_silences: List[Tuple[float, float]] = []
    if len(int_vals) > 5:
        dt, t_start_int = float(intensity.dx), float(intensity.x1)
        in_sil, sil_start = False, 0.0
        for k, iv in enumerate(int_vals):
            t_cur = t_start_int + k * dt
            if iv < silence_thresh_db and not in_sil:
                in_sil, sil_start = True, t_cur
            elif iv >= silence_thresh_db and in_sil:
                if (t_cur - sil_start) * 1000.0 >= pause_cutoff_ms:
                    acoustic_silences.append((sil_start, t_cur))
                in_sil = False
        if in_sil and (t_start_int + len(int_vals) * dt - sil_start) * 1000.0 >= pause_cutoff_ms:
            acoustic_silences.append((sil_start, t_start_int + len(int_vals) * dt))

    silent_pauses = mid_clause_pauses = end_clause_pauses = long_breakdown_pauses_500ms = unexpected_breaks_gt_075 = 0
    silent_pause_ms = 0.0
    pause_after_word_idx: set = set()
    endings = {"falling": 0, "rising": 0, "level": 0}
    run_start_idx = 0

    def classify_ending(t_end: float) -> None:
        t0 = max(0.0, t_end - 0.35)
        ts = np.linspace(t0, t_end, 16)
        xs, ys = [], []
        for idx_t, t in enumerate(ts):
            v = pitch.get_value_at_time(float(t))
            if v and not math.isnan(v) and v > 0:
                xs.append(float(idx_t))
                ys.append(float(v))
        if len(ys) < 4:
            return
        ref = float(np.median(ys))
        st = np.array([12.0 * math.log2(y / ref) for y in ys], dtype=np.float64)
        total_delta = float(np.polyfit(np.array(xs, dtype=np.float64), st, 1)[0]) * (xs[-1] - xs[0])
        if total_delta <= -1.2:
            endings["falling"] += 1
        elif total_delta >= 1.2:
            endings["rising"] += 1
        else:
            endings["level"] += 1

    timed_words = [w for w in words if w.get("start") is not None and w.get("end") is not None]
    total_syllables = 0
    cb_set = clause_boundary_indices or set()

    for i, w in enumerate(timed_words):
        total_syllables += max(1, len(re.findall(r"[aeiouy]+", re.sub(r"[^a-z]", "", (w.get("word") or "").lower()))))
        if i < len(timed_words) - 1:
            t_a, t_b = float(w["end"]), float(timed_words[i + 1]["start"])
            gap_ms = max(0.0, (t_b - t_a) * 1000.0)
            for s0, s1 in acoustic_silences:
                if (t_a - 0.12) <= 0.5 * (s0 + s1) <= (t_b + 0.12):
                    gap_ms = max(gap_ms, (s1 - s0) * 1000.0)
            if gap_ms >= pause_cutoff_ms:
                silent_pauses += 1
                silent_pause_ms += gap_ms
                pause_after_word_idx.add(i)
                if gap_ms >= 500.0:
                    long_breakdown_pauses_500ms += 1
                classify_ending(t_a)
                nxt_clean = re.sub(r"[^a-z]", "", (timed_words[i + 1].get("word") or "").lower())
                if (i + 1) in cb_set or nxt_clean in CLAUSE_BOUNDARY_WORDS:
                    end_clause_pauses += 1
                else:
                    mid_clause_pauses += 1
                    if gap_ms >= 750.0:
                        unexpected_breaks_gt_075 += 1
                run_start_idx = i + 1

    if timed_words and run_start_idx < len(timed_words):
        classify_ending(float(timed_words[-1]["end"]))

    total_endings = endings["falling"] + endings["rising"] + endings["level"]
    level_share_pct = round((endings["level"] / total_endings) * 100) if total_endings > 0 else 0

    word_f0_means, word_int_means = [], []
    for w in timed_words:
        ts = np.linspace(float(w["start"]), max(float(w["start"]) + 0.02, float(w["end"])), 6)
        f0s = [float(pitch.get_value_at_time(float(t))) for t in ts if pitch.get_value_at_time(float(t)) and not math.isnan(pitch.get_value_at_time(float(t))) and pitch.get_value_at_time(float(t)) > 0]
        ints = [float(intensity.get_value(float(t))) for t in ts if intensity.get_value(float(t)) and not math.isnan(intensity.get_value(float(t)))]
        word_f0_means.append(float(np.mean(f0s)) if f0s else None)
        word_int_means.append(float(np.mean(ints)) if ints else None)

    prominent_word_count = 0
    for i in range(len(timed_words)):
        lf0 = [x for x in word_f0_means[max(0, i - 4) : min(len(timed_words), i + 5)] if x is not None]
        lint = [x for x in word_int_means[max(0, i - 4) : min(len(timed_words), i + 5)] if x is not None]
        if word_f0_means[i] is not None and word_int_means[i] is not None and lf0 and lint:
            if word_f0_means[i] > float(np.mean(lf0)) * 1.03 and word_int_means[i] > float(np.mean(lint)) + 1.0:
                prominent_word_count += 1

    phonation_sec = max(0.1, duration - (silent_pause_ms / 1000.0))
    ar = (total_syllables / phonation_sec) * 60.0
    sr_val = (total_syllables / max(0.1, duration)) * 60.0
    mlr = total_syllables / (silent_pauses + 1)
    ptr = (phonation_sec / max(0.1, duration)) * 100.0
    prom_space = round(prominent_word_count / max(1, len(timed_words)), 3)

    return {
        "duration_sec": round(duration, 2),
        "phonation_sec": round(phonation_sec, 2),
        "total_words": len(timed_words),
        "total_syllables": total_syllables,
        "snr_db": snr_db,
        "pause_after_word_idx": pause_after_word_idx,
        "unexpected_breaks_gt_075": unexpected_breaks_gt_075,
        "stress_timing_ratio": None,
        "npvi_v": None,
        "varco_v": None,
        "prominence_metrics": {
            "prominent_word_count": prominent_word_count,
            "prominence_pace_per_min": round(prominent_word_count / max(0.05, phonation_sec / 60.0), 1),
            "prominence_space_ratio": prom_space,
            "flat_overstressing_flag": prom_space > 0.58,
        },
        "rapid_speech_rhythm_collapse_proxy": False,
        "fluency_metrics": {
            "pause_cutoff_ms": pause_cutoff_ms,
            "AR_syll_per_min": round(ar, 1),
            "SR_syll_per_min": round(sr_val, 1),
            "MLR_syll_per_run": round(mlr, 2),
            "PTR_pct": round(ptr, 1),
            "silent_pauses": silent_pauses,
            "long_breakdown_pauses_500ms": long_breakdown_pauses_500ms,
            "unexpected_breaks_gt_075": unexpected_breaks_gt_075,
            "mid_clause_pauses": mid_clause_pauses,
            "mid_clause_pauses_per_min": round(mid_clause_pauses / max(0.25, duration / 60.0), 1),
            "mid_clause_pauses_per_100_syll": round((mid_clause_pauses / max(1, total_syllables)) * 100.0, 2),
            "end_clause_pauses": end_clause_pauses,
            "mid_clause_pause_ratio": round(mid_clause_pauses / silent_pauses, 2) if silent_pauses >= 8 else None,
        },
        "pitch_telemetry": {
            "voiced_ratio": voiced_ratio,
            "median_f0_hz": round(f50, 1) if f50 is not None else None,
            "semitone_span_p05_p95": semitone_span,
            "monotone_flag": semitone_span < 4.0,
            "tone_unit_endings": {**endings, "level_share_pct": level_share_pct},
        },
    }


def _plan_boundary_safe_chunks(words: List[Dict[str, Any]], total_audio_sec: float) -> List[Tuple[float, float]]:
    timed = [w for w in words if w.get("start") is not None and w.get("end") is not None]
    if not timed or total_audio_sec <= MAX_CHUNK_SEC:
        return [(0.0, max(0.05, total_audio_sec))]
    chunks: List[Tuple[float, float]] = []
    cur_start, cur_phones = 0.0, 0
    for idx, w in enumerate(timed):
        est_ph = max(2, len(re.sub(r"[^a-z]", "", (w.get("word") or "").lower())))
        w_end = float(w["end"])
        if idx > 0 and ((w_end - cur_start) > MAX_CHUNK_SEC or (cur_phones + est_ph) > MAX_CHUNK_PHONES):
            cut_t = min(total_audio_sec, max(cur_start + 0.5, 0.5 * (float(timed[idx - 1]["end"]) + float(w["start"]))))
            chunks.append((cur_start, cut_t))
            cur_start, cur_phones = cut_t, est_ph
        else:
            cur_phones += est_ph
    if cur_start < total_audio_sec:
        chunks.append((cur_start, total_audio_sec))
    return chunks


IPA_VOWEL_CHARS = set("aɑæɐɒeɛɜəɚiɪoɔøœuʊʌyɨʉᵻ")

RPS_CONFUSION_MAP: Dict[str, List[str]] = {
    "iː": ["ɪ", "eɪ", "ɛ"],
    "i": ["ɪ", "eɪ", "ɛ"],
    "ɪ": ["iː", "ɛ", "ə"],
    "uː": ["ʊ", "oʊ", "ʌ"],
    "u": ["ʊ", "oʊ", "ʌ"],
    "ʊ": ["uː", "ʌ", "ɔː"],
    "æ": ["ɛ", "eɪ", "ɑː", "ʌ"],
    "ɛ": ["æ", "ɪ", "eɪ", "ə"],
    "eɪ": ["ɛ", "æ", "aɪ", "iː"],
    "ɑː": ["ʌ", "æ", "oʊ"],
    "ɑ": ["ʌ", "æ", "oʊ"],
    "ʌ": ["ɑː", "ɔː", "ʊ", "æ"],
    "ɔː": ["oʊ", "ʌ", "ʊ"],
    "ɔ": ["oʊ", "ʌ", "ʊ"],
    "oʊ": ["ɔː", "ɑː", "uː", "aʊ"],
    "əʊ": ["ɔː", "ɑː", "uː", "aʊ"],
    "aɪ": ["eɪ", "ɑː", "æ", "ɔɪ"],
    "aʊ": ["oʊ", "ɑː", "ʌ", "uː"],
    "ɔɪ": ["ɔː", "aɪ", "oʊ", "ɪ"],
    "ə": ["ɪ", "ɛ", "ɜː"],
    "ɜː": ["ʌ", "ɛ", "ɔː"],
    "ɚ": ["ə", "ɜː", "ɹ", "ʌ"],
    "θ": ["t", "s", "f", "ð"],
    "ð": ["d", "z", "v", "θ"],
    "s": ["z", "ʃ", "θ", "t"],
    "z": ["s", "ʒ", "ð", "d"],
    "ʃ": ["s", "tʃ", "ʒ", "z"],
    "ʒ": ["ʃ", "dʒ", "z", "s"],
    "tʃ": ["ʃ", "dʒ", "t", "s"],
    "dʒ": ["tʃ", "ʒ", "d", "z"],
    "t": ["d", "k", "p", "θ"],
    "d": ["t", "g", "b", "ð"],
    "p": ["b", "t", "k", "f"],
    "b": ["p", "v", "d", "m"],
    "k": ["g", "t", "p", "h"],
    "g": ["k", "d", "b", "ŋ"],
    "ɡ": ["k", "d", "b", "ŋ"],
    "f": ["v", "p", "θ", "h"],
    "v": ["f", "b", "w", "ð"],
    "ɹ": ["l", "w", "j", "ɚ"],
    "r": ["l", "w", "j", "ɹ"],
    "l": ["ɹ", "w", "n", "d"],
    "w": ["v", "ɹ", "l", "uː"],
    "j": ["iː", "dʒ", "l", "w"],
    "n": ["m", "ŋ", "l", "d"],
    "m": ["n", "b", "p", "ŋ"],
    "ŋ": ["n", "k", "g", "m"],
    "h": ["f", "k", "s", "ə"],
}

RHOTIC_DIAGNOSTIC_WORDS = {
    "for", "or", "more", "four", "your", "you're", "where", "there", "their", "they're",
    "here", "near", "year", "years", "clear", "car", "far", "hard", "part", "start",
    "work", "world", "first", "word", "ever", "never", "over", "after", "better",
    "water", "other", "another", "mother", "father", "brother", "sister", "course",
    "sort", "short", "important", "before", "sure", "care", "share", "wear", "bear",
}


def _calibrated_phoneme_accuracy(ctc_align_lp: float, pp_af_gop: Optional[float] = None) -> float:
    p_lp = 100.0 * math.exp(max(-10.0, min(0.0, ctc_align_lp)) * 0.80)
    if pp_af_gop is not None:
        p_pp = 100.0 / (1.0 + math.exp(-0.90 * max(-12.0, min(12.0, pp_af_gop))))
        sc = 0.35 * p_lp + 0.65 * p_pp
    else:
        sc = p_lp
    return max(0.0, min(100.0, sc))


def _is_ipa_vowel(ph: str) -> bool:
    if not ph:
        return False
    return any(ch in IPA_VOWEL_CHARS for ch in ph)


def _tokenize_override_transcript(text: str) -> List[Dict[str, Any]]:
    raw_tokens = re.findall(r"[A-Za-z0-9']+[.,!?;:]*", (text or "").strip())
    return [
        {"word": tok, "start": None, "end": None, "prob": None}
        for tok in raw_tokens
        if re.sub(r"[^a-zA-Z0-9']", "", tok)
    ]


def _log_softmax_np(logits: Any) -> Any:
    import numpy as np
    x = np.asarray(logits, dtype=np.float32)
    m = np.max(x, axis=-1, keepdims=True)
    shifted = x - m
    lse = np.log(np.sum(np.exp(shifted), axis=-1, keepdims=True) + 1e-12)
    return shifted - lse


def _ctc_viterbi_forced_align_numpy(
    log_probs: Any,
    targets: List[int],
    blank: int = 0,
) -> Tuple[List[int], List[List[int]]]:
    import numpy as np

    T = int(log_probs.shape[0])
    L = len(targets)
    if T == 0 or L == 0:
        return [blank] * T, [[] for _ in range(L)]

    S = 2 * L + 1
    states = [blank if (s % 2 == 0) else int(targets[s // 2]) for s in range(S)]

    neg_inf = -1e18
    dp = np.full((T, S), neg_inf, dtype=np.float64)
    back = np.zeros((T, S), dtype=np.int32)

    dp[0, 0] = float(log_probs[0, blank])
    if S > 1:
        dp[0, 1] = float(log_probs[0, states[1]])

    for t in range(1, T):
        lp_t = log_probs[t]
        for s in range(S):
            best_prev = dp[t - 1, s]
            best_idx = s
            if s - 1 >= 0 and dp[t - 1, s - 1] > best_prev:
                best_prev = dp[t - 1, s - 1]
                best_idx = s - 1
            if s - 2 >= 0 and states[s] != blank and states[s] != states[s - 2]:
                if dp[t - 1, s - 2] > best_prev:
                    best_prev = dp[t - 1, s - 2]
                    best_idx = s - 2
            if best_prev > -1e17:
                dp[t, s] = best_prev + float(lp_t[states[s]])
                back[t, s] = best_idx

    end_s = S - 1
    if S >= 2 and dp[T - 1, S - 2] > dp[T - 1, S - 1]:
        end_s = S - 2

    state_path = [0] * T
    state_path[T - 1] = end_s
    for t in range(T - 1, 0, -1):
        state_path[t - 1] = int(back[t, state_path[t]])

    frame_tokens = [states[s] for s in state_path]
    per_target_frames: List[List[int]] = [[] for _ in range(L)]
    for t, s in enumerate(state_path):
        if s % 2 == 1:
            per_target_frames[s // 2].append(t)
    return frame_tokens, per_target_frames


def _path_to_target_frames(
    aligned_tokens: List[int],
    targets: List[int],
    blank: int = 0,
) -> List[List[int]]:
    L = len(targets)
    per_target: List[List[int]] = [[] for _ in range(L)]
    if L == 0:
        return per_target

    cur_idx = -1
    saw_blank = True
    for t, tok in enumerate(aligned_tokens):
        tok_i = int(tok)
        if tok_i == blank:
            saw_blank = True
            continue
        if cur_idx == -1:
            if tok_i == targets[0]:
                cur_idx = 0
                per_target[cur_idx].append(t)
                saw_blank = False
            continue
        if tok_i != targets[cur_idx]:
            if cur_idx + 1 < L and tok_i == targets[cur_idx + 1]:
                cur_idx += 1
                per_target[cur_idx].append(t)
                saw_blank = False
        else:
            if saw_blank and cur_idx + 1 < L and targets[cur_idx + 1] == tok_i:
                cur_idx += 1
            per_target[cur_idx].append(t)
            saw_blank = False
    return per_target


def _ctc_forward_loss_numpy(log_probs: Any, targets: List[int], blank: int = 0) -> float:
    import numpy as np

    T = int(log_probs.shape[0])
    L = len(targets)
    if T == 0:
        return 0.0
    if L == 0:
        return float(-np.sum(log_probs[:, blank]))

    S = 2 * L + 1
    states = [blank if (s % 2 == 0) else int(targets[s // 2]) for s in range(S)]
    neg_inf = -1e18
    alpha = np.full(S, neg_inf, dtype=np.float64)
    alpha[0] = float(log_probs[0, blank])
    if S > 1:
        alpha[1] = float(log_probs[0, states[1]])

    for t in range(1, T):
        lp_t = log_probs[t]
        nxt = np.full(S, neg_inf, dtype=np.float64)
        for s in range(S):
            cands = [alpha[s]]
            if s - 1 >= 0:
                cands.append(alpha[s - 1])
            if s - 2 >= 0 and states[s] != blank and states[s] != states[s - 2]:
                cands.append(alpha[s - 2])
            m = max(cands)
            if m > -1e17:
                nxt[s] = m + math.log(sum(math.exp(c - m) for c in cands)) + float(lp_t[states[s]])
        alpha = nxt

    end_cands = [alpha[S - 1]]
    if S >= 2:
        end_cands.append(alpha[S - 2])
    m = max(end_cands)
    if m <= -1e17:
        return float("inf")
    log_p = m + math.log(sum(math.exp(c - m) for c in end_cands))
    return float(-log_p)


def _ctc_min_frames(targets: List[int]) -> int:
    L = len(targets)
    if L == 0:
        return 0
    return L + sum(1 for i in range(1, L) if targets[i] == targets[i - 1])


def compute_ctc_rhythm_metrics(
    word_phone_entries: List[Dict[str, Any]],
    pause_after_word_idx: set,
    frame_sec: float = 0.020,
    max_edge_sec: float = 0.15,
) -> Dict[str, Any]:
    import numpy as np

    ipus: List[List[Tuple[float, bool]]] = []
    cur_ipu: List[Tuple[float, bool]] = []
    for w_idx, entry in enumerate(word_phone_entries):
        for ph_info in entry.get("aligned_phones") or []:
            peak_f = ph_info.get("peak_frame")
            if peak_f is not None:
                cur_ipu.append((float(peak_f) * frame_sec, _is_ipa_vowel(str(ph_info.get("phoneme", "")))))
        if w_idx in pause_after_word_idx:
            if cur_ipu:
                ipus.append(cur_ipu)
                cur_ipu = []
    if cur_ipu:
        ipus.append(cur_ipu)

    all_v_durs: List[float] = []
    all_c_durs: List[float] = []
    npvi_v_terms: List[float] = []
    npvi_c_terms: List[float] = []

    for ipu in ipus:
        if len(ipu) < 2:
            continue
        ipu.sort(key=lambda x: x[0])
        n = len(ipu)
        durs: List[Tuple[float, bool]] = []
        for i in range(n):
            t_cur, is_v = ipu[i]
            if i == 0:
                right_mid = 0.5 * (t_cur + ipu[i + 1][0])
                half = min(max_edge_sec, max(frame_sec, right_mid - t_cur))
                left_b = t_cur - half
                right_b = right_mid
            elif i == n - 1:
                left_mid = 0.5 * (ipu[i - 1][0] + t_cur)
                half = min(max_edge_sec, max(frame_sec, t_cur - left_mid))
                left_b = left_mid
                right_b = t_cur + half
            else:
                left_b = 0.5 * (ipu[i - 1][0] + t_cur)
                right_b = 0.5 * (t_cur + ipu[i + 1][0])
            dur = max(frame_sec, min(0.60, right_b - left_b))
            durs.append((dur, is_v))

        ipu_v: List[float] = []
        ipu_c: List[float] = []
        cur_dur, cur_v = durs[0]
        for dur, is_v in durs[1:]:
            if is_v == cur_v:
                cur_dur += dur
            else:
                (ipu_v if cur_v else ipu_c).append(cur_dur)
                cur_dur, cur_v = dur, is_v
        (ipu_v if cur_v else ipu_c).append(cur_dur)

        all_v_durs.extend(ipu_v)
        all_c_durs.extend(ipu_c)
        for k in range(len(ipu_v) - 1):
            denom = 0.5 * (ipu_v[k] + ipu_v[k + 1])
            if denom > 1e-6:
                npvi_v_terms.append(abs(ipu_v[k] - ipu_v[k + 1]) / denom)
        for k in range(len(ipu_c) - 1):
            denom = 0.5 * (ipu_c[k] + ipu_c[k + 1])
            if denom > 1e-6:
                npvi_c_terms.append(abs(ipu_c[k] - ipu_c[k + 1]) / denom)

    sum_v = float(sum(all_v_durs))
    sum_c = float(sum(all_c_durs))
    pct_v = round(100.0 * sum_v / (sum_v + sum_c), 1) if (sum_v + sum_c) > 1e-6 else None
    varco_v = round(100.0 * float(np.std(all_v_durs, ddof=1)) / float(np.mean(all_v_durs)), 1) if len(all_v_durs) >= 3 and np.mean(all_v_durs) > 1e-6 else None
    varco_c = round(100.0 * float(np.std(all_c_durs, ddof=1)) / float(np.mean(all_c_durs)), 1) if len(all_c_durs) >= 3 and np.mean(all_c_durs) > 1e-6 else None
    npvi_v = round(100.0 * float(np.mean(npvi_v_terms)), 1) if len(npvi_v_terms) >= 2 else None
    npvi_c = round(100.0 * float(np.mean(npvi_c_terms)), 1) if len(npvi_c_terms) >= 2 else None

    return {
        "pct_v": pct_v,
        "varco_v": varco_v,
        "varco_c": varco_c,
        "npvi_v": npvi_v,
        "npvi_c": npvi_c,
        "n_vocalic": len(all_v_durs),
        "n_consonantal": len(all_c_durs),
        "duration_method": "ctc_interspike_midpoint",
    }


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
        import spacy
        import torch
        from faster_whisper import WhisperModel
        from transformers import Wav2Vec2FeatureExtractor, Wav2Vec2ForCTC, Wav2Vec2PhonemeCTCTokenizer

        os.environ["HF_HOME"] = "/cache/huggingface"
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        if self.device == "cuda":
            major_cc = torch.cuda.get_device_capability()[0]
            self.autocast_dtype = torch.bfloat16 if major_cc >= 8 else torch.float16
        else:
            self.autocast_dtype = torch.float32

        self.whisper = WhisperModel(
            "large-v3-turbo",
            device=self.device,
            compute_type="float16" if self.device == "cuda" else "int8",
            download_root="/cache/whisper",
        )

        phoneme_model_id = "facebook/wav2vec2-lv-60-espeak-cv-ft"
        self.w2v_feature_extractor = Wav2Vec2FeatureExtractor.from_pretrained(phoneme_model_id)
        self.w2v_tokenizer = Wav2Vec2PhonemeCTCTokenizer.from_pretrained(phoneme_model_id, do_phonemize=False)
        self.w2v_model = Wav2Vec2ForCTC.from_pretrained(phoneme_model_id).to(self.device)
        self.w2v_model.eval()

        self.vocab = self.w2v_tokenizer.get_vocab()
        self.inv_vocab = {v: k for k, v in self.vocab.items()}
        self.vocab_sha256 = hashlib.sha256(
            json.dumps(self.vocab, sort_keys=True, ensure_ascii=False).encode("utf-8")
        ).hexdigest()[:16]
        self.special_ids = {self.vocab[k] for k in ("<pad>", "<s>", "</s>", "<unk>", "|") if k in self.vocab}
        self.non_blank_mask = None
        self.nlp = spacy.load("en_core_web_sm", disable=["ner"])

    def _stitch_full_utterance_logits(self, audio_np: Any, sr: int) -> Any:
        import numpy as np
        import torch

        total_sec = len(audio_np) / float(sr)
        if total_sec <= 0.0:
            return np.zeros((1, len(self.vocab)), dtype=np.float32)

        chunk_spans: List[Tuple[float, float]] = []
        t = 0.0
        while t < total_sec:
            t_next = min(total_sec, t + MAX_CHUNK_SEC)
            chunk_spans.append((t, t_next))
            t = t_next

        pieces: List[Any] = []
        for t0, t1 in chunk_spans:
            t_pad0 = max(0.0, t0 - CHUNK_PAD_SEC)
            t_pad1 = min(total_sec, t1 + CHUNK_PAD_SEC)
            s0 = int(round(t_pad0 * sr))
            s1 = int(round(t_pad1 * sr))
            seg = audio_np[s0:s1]
            if len(seg) < 400:
                seg = np.pad(seg, (0, 400 - len(seg)), mode="constant")
            inp = self.w2v_feature_extractor(seg, sampling_rate=sr, return_tensors="pt", padding=True)
            with torch.inference_mode():
                if self.device == "cuda":
                    with torch.autocast("cuda", dtype=self.autocast_dtype):
                        logits = self.w2v_model(inp.input_values.to(self.device)).logits
                else:
                    logits = self.w2v_model(inp.input_values).logits
                logits_np = logits[0].float().cpu().numpy()

            left_trim = int(round(((t0 - t_pad0) * sr) / W2V_STRIDE_SAMPLES))
            core_frames = max(1, int(round(((t1 - t0) * sr) / W2V_STRIDE_SAMPLES)))
            right_end = min(logits_np.shape[0], left_trim + core_frames)
            if left_trim < right_end:
                pieces.append(logits_np[left_trim:right_end])
            elif logits_np.shape[0] > 0:
                pieces.append(logits_np[-1:])

        return np.concatenate(pieces, axis=0) if pieces else np.zeros((1, len(self.vocab)), dtype=np.float32)

    def _resolve_ipa_to_vocab_id(self, ph: str) -> Optional[int]:
        if not ph:
            return None
        blank_id = self.vocab.get("<pad>", 0)
        if ph in self.vocab and self.vocab[ph] != blank_id and self.vocab[ph] not in self.special_ids:
            return int(self.vocab[ph])
        for cand in ALLOPHONE_EQUIV.get(ph, []):
            if cand in self.vocab and self.vocab[cand] != blank_id and self.vocab[cand] not in self.special_ids:
                return int(self.vocab[cand])
        if len(ph) > 1 and ph[0] in self.vocab and self.vocab[ph[0]] != blank_id and self.vocab[ph[0]] not in self.special_ids:
            return int(self.vocab[ph[0]])
        return None

    def _get_equiv_vocab_ids(
        self,
        ph: str,
        next_ph: Optional[str] = None,
        accent_profile: str = "en-US",
    ) -> List[int]:
        blank_id = self.vocab.get("<pad>", 0)
        cand_syms = list(ALLOPHONE_EQUIV.get(ph, [ph]))
        if next_ph is not None and (ph, next_ph) in COMPOUND_RHOTIC_EQUIV:
            cand_syms.extend(COMPOUND_RHOTIC_EQUIV[(ph, next_ph)])
        if accent_profile == "en-AU":
            au_override = {
                "iː": ["iː", "i", "eɪ"],
                "eɪ": ["eɪ", "aɪ"],
                "oʊ": ["oʊ", "əʊ", "aʊ"],
                "əʊ": ["əʊ", "aʊ"],
                "ɑː": ["ɑː", "ɑ", "a"],
            }
            if ph in au_override:
                cand_syms = list(au_override[ph])
        cand_syms = [
            s for s in cand_syms
            if s == ph or frozenset({ph, s}) not in HFL_CONTRAST_PAIRS
        ]
        ids = [
            int(self.vocab[s])
            for s in cand_syms
            if s in self.vocab and self.vocab[s] != blank_id and self.vocab[s] not in self.special_ids
        ]
        if not ids:
            fallback = self._resolve_ipa_to_vocab_id(ph)
            if fallback is not None:
                ids = [fallback]
        return sorted(set(ids))

    def _run_global_ctc_forced_align(
        self,
        log_probs_np: Any,
        target_ids: List[int],
    ) -> List[List[int]]:
        blank_id = int(self.vocab.get("<pad>", 0))
        T = int(log_probs_np.shape[0])
        L = len(target_ids)
        if T == 0 or L == 0:
            return [[] for _ in range(L)]

        min_frames = L + sum(1 for i in range(1, L) if target_ids[i] == target_ids[i - 1])
        if T < min_frames:
            return [[] for _ in range(L)]

        try:
            import torch
            import torchaudio

            lp_t = torch.from_numpy(log_probs_np).unsqueeze(0).to(dtype=torch.float32)
            tgt_t = torch.tensor([target_ids], dtype=torch.int32)
            if self.device == "cuda" and torch.cuda.is_available():
                lp_t = lp_t.to(self.device)
                tgt_t = tgt_t.to(self.device)
            aligned, _scores = torchaudio.functional.forced_align(lp_t, tgt_t, blank=blank_id)
            path = aligned[0].cpu().tolist()
            return _path_to_target_frames(path, target_ids, blank=blank_id)
        except Exception:
            _, per_target = _ctc_viterbi_forced_align_numpy(log_probs_np, target_ids, blank=blank_id)
            return per_target

    def _run_chunked_ctc_forced_align(
        self,
        log_probs_np: Any,
        words: List[Dict[str, Any]],
        word_target_ranges: List[Tuple[int, int]],
        global_targets: List[int],
        pause_after_word_idx: Optional[set],
        frame_sec: float,
    ) -> List[List[int]]:
        T_total = int(log_probs_np.shape[0])
        if not global_targets or T_total == 0:
            return [[] for _ in range(len(global_targets))]

        has_timestamps = all(
            (w.get("script_status") == "Omission") or (w.get("start") is not None and w.get("end") is not None)
            for w in words
        )
        if not has_timestamps or len(words) <= MAX_ALIGN_CHUNK_WORDS:
            return self._run_global_ctc_forced_align(log_probs_np, global_targets)

        pauses = pause_after_word_idx or set()
        pad_frames = int(round(ALIGN_CHUNK_PAD_SEC / frame_sec))
        chunks: List[List[int]] = []
        cur: List[int] = []
        cur_start_t: Optional[float] = None
        for i_w, w in enumerate(words):
            if cur and cur_start_t is not None and w.get("end") is not None:
                dur_so_far = float(w["end"]) - cur_start_t
                if dur_so_far >= MAX_ALIGN_CHUNK_SEC or len(cur) >= MAX_ALIGN_CHUNK_WORDS:
                    chunks.append(cur)
                    cur = []
                    cur_start_t = None
            cur.append(i_w)
            if cur_start_t is None and w.get("start") is not None:
                cur_start_t = float(w["start"])
            if i_w in pauses and len(cur) >= 8:
                chunks.append(cur)
                cur = []
                cur_start_t = None
        if cur:
            chunks.append(cur)

        all_frames: List[List[int]] = [[] for _ in range(len(global_targets))]
        prev_max_frame = -1
        for grp in chunks:
            t_s = word_target_ranges[grp[0]][0]
            t_e = word_target_ranges[grp[-1]][1]
            if t_e <= t_s:
                continue
            starts = [float(words[i]["start"]) for i in grp if words[i].get("start") is not None]
            ends = [float(words[i]["end"]) for i in grp if words[i].get("end") is not None]
            if not starts or not ends:
                continue
            f0 = max(prev_max_frame + 1, int(round(min(starts) / frame_sec)) - pad_frames)
            f1 = min(T_total, int(round(max(ends) / frame_sec)) + pad_frames + 1)
            if f1 <= f0:
                continue
            local_frames = self._run_global_ctc_forced_align(log_probs_np[f0:f1], global_targets[t_s:t_e])
            for offset, flist in enumerate(local_frames):
                mapped = [f0 + f for f in flist]
                all_frames[t_s + offset] = mapped
                if mapped and mapped[-1] > prev_max_frame:
                    prev_max_frame = mapped[-1]
        return all_frames

    def _compute_rps_pp_af_gop(
        self,
        ipu_log_probs_np: Any,
        ipu_ipa_tokens: List[str],
        ipu_target_ids: List[int],
        accent_profile: str = "en-US",
        geminate_positions: Optional[set] = None,
    ) -> List[Tuple[Optional[float], Optional[str]]]:
        blank_id = int(self.vocab.get("<pad>", 0))
        L = len(ipu_target_ids)
        T = int(ipu_log_probs_np.shape[0])
        if L == 0 or T == 0:
            return []
        if T < _ctc_min_frames(ipu_target_ids):
            return [(None, None) for _ in range(L)]

        gem_set = geminate_positions or set()
        pert_specs: List[Tuple[int, str, List[int]]] = []
        for idx in range(L):
            is_adj_geminate = (
                idx in gem_set
                or (idx > 0 and ipu_target_ids[idx] == ipu_target_ids[idx - 1])
                or (idx + 1 < L and ipu_target_ids[idx] == ipu_target_ids[idx + 1])
            )
            if L > 1 and not is_adj_geminate:
                del_seq = ipu_target_ids[:idx] + ipu_target_ids[idx + 1 :]
                if T >= _ctc_min_frames(del_seq):
                    pert_specs.append((idx, "<DEL>", del_seq))
            ph = ipu_ipa_tokens[idx]
            next_ph = ipu_ipa_tokens[idx + 1] if idx + 1 < L else None
            seen_ids = set(self._get_equiv_vocab_ids(ph, next_ph=next_ph, accent_profile=accent_profile))
            seen_ids.add(ipu_target_ids[idx])
            for comp_ph in RPS_CONFUSION_MAP.get(ph, [])[:5]:
                cid = self._resolve_ipa_to_vocab_id(comp_ph)
                if cid is not None and cid not in seen_ids:
                    seen_ids.add(cid)
                    sub_seq = ipu_target_ids[:idx] + [cid] + ipu_target_ids[idx + 1 :]
                    if T >= _ctc_min_frames(sub_seq):
                        pert_specs.append((idx, comp_ph, sub_seq))

        if not pert_specs:
            return [(None, None) for _ in range(L)]

        try:
            import torch
            import torch.nn.functional as F

            all_seqs = [ipu_target_ids] + [s[2] for s in pert_specs]
            B = len(all_seqs)
            dev = self.device if (self.device == "cuda" and torch.cuda.is_available()) else "cpu"
            lp_base = torch.from_numpy(ipu_log_probs_np).to(device=dev, dtype=torch.float32)
            lp_batch = lp_base.unsqueeze(1).expand(T, B, -1).contiguous()
            flat_targets = torch.tensor([tid for seq in all_seqs for tid in seq], dtype=torch.long, device=dev)
            input_lengths = torch.full((B,), T, dtype=torch.long, device=dev)
            target_lengths = torch.tensor([len(seq) for seq in all_seqs], dtype=torch.long, device=dev)
            losses = F.ctc_loss(
                lp_batch, flat_targets, input_lengths, target_lengths,
                blank=blank_id, reduction="none", zero_infinity=False,
            ).detach().cpu().tolist()
            l_orig = float(losses[0])
            pert_losses = losses[1:]
        except ImportError:
            l_orig = _ctc_forward_loss_numpy(ipu_log_probs_np, ipu_target_ids, blank=blank_id)
            pert_losses = [_ctc_forward_loss_numpy(ipu_log_probs_np, s[2], blank=blank_id) for s in pert_specs]

        if not math.isfinite(l_orig):
            return [(None, None) for _ in range(L)]

        best_per_pos: Dict[int, Tuple[float, str]] = {}
        for (pos_idx, alt_lbl, _), p_loss in zip(pert_specs, pert_losses):
            pf = float(p_loss)
            if not math.isfinite(pf):
                continue
            if pos_idx not in best_per_pos or pf < best_per_pos[pos_idx][0]:
                best_per_pos[pos_idx] = (pf, alt_lbl)

        results: List[Tuple[Optional[float], Optional[str]]] = []
        for idx in range(L):
            if idx in best_per_pos:
                min_pert, alt_lbl = best_per_pos[idx]
                diff = round(min_pert - l_orig, 3)
                results.append((diff, alt_lbl if diff < 0.0 else None))
            else:
                results.append((None, None))
        return results

    def _score_word_span_unsmoothed(
        self,
        window_logits: Any,
        window_log_probs: Any,
        target_ipa_tokens: List[str],
        is_weak_form_word: bool = False,
        margin_penalty: float = 0.0,
        fixed_nonblank_frames: Optional[List[List[int]]] = None,
        accent_profile: str = "en-US",
    ) -> Tuple[float, float, float, List[Dict[str, Any]]]:
        import numpy as np

        if not target_ipa_tokens or window_logits.shape[0] == 0:
            return 85.0, 4.0, -0.5, []

        if self.non_blank_mask is None:
            mask = np.ones(window_logits.shape[1], dtype=bool)
            for sid in self.special_ids:
                mask[sid] = False
            self.non_blank_mask = mask

        T = int(window_logits.shape[0])
        n_ph = len(target_ipa_tokens)
        sub_nb = window_logits[:, self.non_blank_mask]
        nb_indices = np.where(self.non_blank_mask)[0]
        best1_nb_pos = np.argmax(sub_nb, axis=1)
        best1_vocab_id = nb_indices[best1_nb_pos]

        if fixed_nonblank_frames is not None and len(fixed_nonblank_frames) == n_ph:
            phone_frames = fixed_nonblank_frames
        else:
            cand_ids = [self._resolve_ipa_to_vocab_id(ph) for ph in target_ipa_tokens]
            valid_ids = [cid if cid is not None else 1 for cid in cand_ids]
            phone_frames = self._run_global_ctc_forced_align(window_log_probs, valid_ids)

        ph_results: List[Dict[str, Any]] = []
        max_logits: List[float] = []
        ctc_align_lps: List[float] = []

        for idx, ph in enumerate(target_ipa_tokens):
            next_ph = target_ipa_tokens[idx + 1] if idx + 1 < n_ph else None
            equiv_ids = self._get_equiv_vocab_ids(ph, next_ph=next_ph, accent_profile=accent_profile)
            frames = [f for f in (phone_frames[idx] if idx < len(phone_frames) else []) if 0 <= f < T]
            if not frames:
                if equiv_ids:
                    best_f = int(np.argmax(np.max(window_logits[:, equiv_ids], axis=1)))
                    frames = [best_f]
                else:
                    frames = [min(T - 1, int(round((idx / max(1, n_ph - 1)) * (T - 1)))) if n_ph > 1 else 0]

            if equiv_ids:
                f_lo = max(0, min(frames) - 1)
                f_hi = min(T, max(frames) + 2)
                pooled_frames = list(range(f_lo, f_hi))
                frame_target_logits = np.max(window_logits[pooled_frames][:, equiv_ids], axis=1)
                frame_target_lps = np.max(window_log_probs[pooled_frames][:, equiv_ids], axis=1)
                best_local = int(np.argmax(frame_target_logits))
                t_peak = pooled_frames[best_local]
                max_logit = float(frame_target_logits[best_local])
                ctc_align_lp = float(np.max(frame_target_lps))
            else:
                t_peak = frames[0]
                max_logit = 0.0
                ctc_align_lp = -3.0

            pct = _calibrated_phoneme_accuracy(ctc_align_lp, None)
            heard_tok = self.inv_vocab.get(int(best1_vocab_id[t_peak]), "")
            is_equiv_heard = (heard_tok == ph) or (int(best1_vocab_id[t_peak]) in equiv_ids)
            realized_tok = None if is_equiv_heard else heard_tok
            load_cls = (
                "NEUTRAL"
                if is_weak_form_word
                else classify_contrast_pair_load(ph, realized_tok, accent_profile=accent_profile)
            )

            max_logits.append(max_logit)
            ctc_align_lps.append(ctc_align_lp)
            ph_results.append({
                "phoneme": ph,
                "accuracy_score": round(pct),
                "gop_max_logit": round(max_logit, 3),
                "gop_ctc_align_lp": round(ctc_align_lp, 3),
                "gop_margin": round(max_logit, 2),
                "peak_frame_local": int(t_peak),
                "heard": realized_tok,
                "load": load_cls,
                "fl_tier": load_cls,
                "_is_weak_form": bool(is_weak_form_word),
            })

        eff_max_logit = float(np.mean(max_logits)) - float(margin_penalty)
        mean_ctc_lp = float(np.mean(ctc_align_lps))
        raw_word_score = float(np.mean([p["accuracy_score"] for p in ph_results])) if ph_results else 85.0
        word_score = max(0.0, min(100.0, raw_word_score - max(0.0, float(margin_penalty)) * 4.0))
        return round(word_score, 1), round(eff_max_logit, 3), round(mean_ctc_lp, 3), ph_results

    def _score_utterance_v2_global(
        self,
        words: List[Dict[str, Any]],
        ipa_all: List[List[str]],
        full_logits: Any,
        accent_profile: str,
        pause_after_word_idx: Optional[set],
        propn_set: set,
        mode: str,
        pause_resolver: Any = None,
    ) -> Tuple[float, List[Dict[str, Any]], Dict[str, Any]]:
        import numpy as np

        log_probs = _log_softmax_np(full_logits)
        T_total = int(full_logits.shape[0])
        frame_sec = W2V_STRIDE_SAMPLES / 16000.0

        words = [dict(w) for w in words]

        global_targets: List[int] = []
        global_ipa_strs: List[str] = []
        word_target_ranges: List[Tuple[int, int]] = []
        for i_w, w in enumerate(words):
            if w.get("script_status") == "Omission":
                word_target_ranges.append((len(global_targets), len(global_targets)))
                continue
            start_idx = len(global_targets)
            for ph in ipa_all[i_w]:
                tid = self._resolve_ipa_to_vocab_id(ph)
                if tid is not None:
                    global_targets.append(tid)
                    global_ipa_strs.append(ph)
            word_target_ranges.append((start_idx, len(global_targets)))

        global_phone_frames = self._run_chunked_ctc_forced_align(
            log_probs, words, word_target_ranges, global_targets, pause_after_word_idx, frame_sec
        )

        word_frame_bounds: List[Tuple[int, int]] = []
        for i_w, (t_s, t_e) in enumerate(word_target_ranges):
            frames_w = [f for idx in range(t_s, t_e) for f in global_phone_frames[idx]]
            if frames_w:
                f0, f1 = min(frames_w), max(frames_w) + 1
                word_frame_bounds.append((f0, f1))
                if words[i_w].get("start") is None:
                    words[i_w]["start"] = round(f0 * frame_sec, 3)
                if words[i_w].get("end") is None:
                    words[i_w]["end"] = round(f1 * frame_sec, 3)
            else:
                word_frame_bounds.append((0, 0))

        resolved_praat = None
        if pause_after_word_idx is None:
            if pause_resolver is not None:
                resolved_praat = pause_resolver(words)
                pause_after_word_idx = resolved_praat["pause_after_word_idx"]
            else:
                pause_after_word_idx = set()

        global_geminates: set = set()
        for i_w in range(len(words) - 1):
            if i_w in pause_after_word_idx:
                continue
            s_a, e_a = word_target_ranges[i_w]
            s_b, e_b = word_target_ranges[i_w + 1]
            if e_a > s_a and e_b > s_b and global_targets[e_a - 1] == global_targets[s_b]:
                global_geminates.add(e_a - 1)
                global_geminates.add(s_b)

        pp_af_global: List[Tuple[Optional[float], Optional[str]]] = [(None, None)] * len(global_targets)
        ipu_word_groups: List[List[int]] = []
        cur_grp: List[int] = []
        cur_grp_phones = 0
        for i_w in range(len(words)):
            w_ph_cnt = word_target_ranges[i_w][1] - word_target_ranges[i_w][0]
            if cur_grp and (cur_grp_phones + w_ph_cnt > MAX_PP_AF_IPU_PHONES):
                ipu_word_groups.append(cur_grp)
                cur_grp = []
                cur_grp_phones = 0
            cur_grp.append(i_w)
            cur_grp_phones += w_ph_cnt
            if i_w in pause_after_word_idx or i_w == len(words) - 1:
                if cur_grp:
                    ipu_word_groups.append(cur_grp)
                    cur_grp = []
                    cur_grp_phones = 0

        for grp in ipu_word_groups:
            t_start = word_target_ranges[grp[0]][0]
            t_end = word_target_ranges[grp[-1]][1]
            if t_end <= t_start:
                continue
            grp_frames = [f for idx in range(t_start, t_end) for f in global_phone_frames[idx]]
            if not grp_frames:
                continue
            f_ipu0 = max(0, min(grp_frames) - 2)
            f_ipu1 = min(T_total, max(grp_frames) + 3)
            if f_ipu1 <= f_ipu0:
                continue
            local_gems = {g - t_start for g in global_geminates if t_start <= g < t_end}
            ipu_scores = self._compute_rps_pp_af_gop(
                log_probs[f_ipu0:f_ipu1],
                global_ipa_strs[t_start:t_end],
                global_targets[t_start:t_end],
                accent_profile=accent_profile,
                geminate_positions=local_gems,
            )
            for offset, val in enumerate(ipu_scores):
                pp_af_global[t_start + offset] = val

        compiler = ConnectedSpeechLatticeCompiler(accent_profile=accent_profile)
        per_word_out: List[Dict[str, Any]] = []
        scored_vals: List[float] = []
        rhythm_entries: List[Dict[str, Any]] = []
        next_consumed_onset: Optional[str] = None
        n_words = len(words)

        low_conf_words = 0
        normal_word_count = 0
        has_whisper_probs = any(w.get("prob") is not None for w in words)

        for i_w, w in enumerate(words):
            w_text = w["word"]
            w_clean = re.sub(r"[^a-z']", "", w_text.lower())
            w_prob = w.get("prob")
            w_prob_val = float(w_prob) if w_prob is not None else None
            script_status = w.get("script_status")

            if script_status == "Omission":
                per_word_out.append({
                    "word": w_text, "accuracy_score": 0, "error_type": "Omission",
                    "asr_prob": 0.0, "unexpected_break": False, "missing_break": False, "phonemes": [],
                })
                scored_vals.append(0.0)
                rhythm_entries.append({"aligned_phones": []})
                next_consumed_onset = None
                continue
            if script_status == "Insertion":
                per_word_out.append({
                    "word": w_text, "accuracy_score": None, "error_type": "Insertion",
                    "asr_prob": round(w_prob_val, 3) if w_prob_val is not None else None,
                    "unexpected_break": False, "missing_break": False, "phonemes": [],
                })
                rhythm_entries.append({"aligned_phones": []})
                continue

            skip_reason = None
            if mode == "free_speech":
                if w_clean in DISFLUENCY_FILLERS:
                    skip_reason = "FILLER_GATED"
                elif w_text in propn_set or w_clean in propn_set:
                    skip_reason = "PROPN_GATED"

            if skip_reason:
                per_word_out.append({
                    "word": w_text, "accuracy_score": None, "error_type": "Gated",
                    "gated_reason": skip_reason,
                    "asr_prob": round(w_prob_val, 3) if w_prob_val is not None else None,
                    "unexpected_break": False, "missing_break": False, "phonemes": [],
                })
                rhythm_entries.append({"aligned_phones": []})
                next_consumed_onset = None
                continue

            normal_word_count += 1
            if w_prob_val is not None and w_prob_val < 0.45:
                low_conf_words += 1

            t_s, t_e = word_target_ranges[i_w]
            f0, f1 = word_frame_bounds[i_w]
            if f1 <= f0:
                per_word_out.append({
                    "word": w_text, "accuracy_score": None, "error_type": "Gated",
                    "gated_reason": "NO_CTC_FRAMES",
                    "asr_prob": round(w_prob_val, 3) if w_prob_val is not None else None,
                    "unexpected_break": False, "missing_break": False, "phonemes": [],
                })
                rhythm_entries.append({"aligned_phones": []})
                next_consumed_onset = None
                continue

            w_f0 = max(0, f0 - 1)
            w_f1 = min(T_total, f1 + 1)
            win_logits = full_logits[w_f0:w_f1]
            win_lps = log_probs[w_f0:w_f1]

            canon_local_frames = [
                [f - w_f0 for f in global_phone_frames[idx] if w_f0 <= f < w_f1]
                for idx in range(t_s, t_e)
            ]

            followed_by_pause = (i_w in pause_after_word_idx) or (i_w == n_words - 1)
            cands = compiler.build_word_candidates(
                word_text=w_text,
                canonical_ipa=ipa_all[i_w],
                prev_word=words[i_w - 1]["word"] if i_w > 0 else None,
                prev_ipa=ipa_all[i_w - 1] if i_w > 0 else None,
                next_word=words[i_w + 1]["word"] if i_w + 1 < n_words else None,
                next_ipa=ipa_all[i_w + 1] if i_w + 1 < n_words else None,
                followed_by_pause=followed_by_pause,
                is_phrase_final=followed_by_pause,
                consumed_onset=next_consumed_onset,
            )

            best_score, best_ml, best_lp, best_phs, best_rules, best_consume, best_margin_pen = -1.0, -1e9, -1e9, [], ["canonical"], None, 0.0
            for c_idx, cand in enumerate(cands):
                use_fixed = canon_local_frames if (c_idx == 0 and len(cand.tokens) == len(canon_local_frames)) else None
                sc, ml, lp_avg, phs = self._score_word_span_unsmoothed(
                    win_logits, win_lps, cand.tokens,
                    is_weak_form_word=cand.is_weak_form,
                    margin_penalty=cand.margin_penalty,
                    fixed_nonblank_frames=use_fixed,
                    accent_profile=accent_profile,
                )
                if ml > best_ml:
                    best_score, best_ml, best_lp, best_phs, best_rules = sc, ml, lp_avg, phs, cand.rules_applied
                    best_consume = cand.consume_next_onset
                    best_margin_pen = float(cand.margin_penalty)

            is_canonical_aligned = (
                len(best_phs) == (t_e - t_s)
                and all(
                    r in ("canonical", "canonical_coupled") or r.startswith(("R00_", "R31_"))
                    for r in best_rules
                )
            )
            aligned_for_rhythm: List[Dict[str, Any]] = []
            for p_idx, ph_obj in enumerate(best_phs):
                is_wf = bool(ph_obj.pop("_is_weak_form", False))
                g_idx = t_s + p_idx
                if is_canonical_aligned and g_idx < t_e and ph_obj["phoneme"] == global_ipa_strs[g_idx]:
                    pp_val, pp_alt = pp_af_global[g_idx]
                    ph_obj["pp_af_gop"] = pp_val
                    ph_obj["pp_af_alt"] = pp_alt
                    ph_obj["accuracy_score"] = round(_calibrated_phoneme_accuracy(ph_obj["gop_ctc_align_lp"], pp_val))
                    if pp_val is not None and pp_val < 0.0 and pp_alt is not None and ph_obj["heard"] is None:
                        ph_obj["heard"] = pp_alt
                    if ph_obj["heard"] is not None:
                        new_load = (
                            "NEUTRAL"
                            if is_wf
                            else classify_contrast_pair_load(ph_obj["phoneme"], ph_obj["heard"], accent_profile=accent_profile)
                        )
                        ph_obj["load"] = new_load
                        ph_obj["fl_tier"] = new_load
                else:
                    ph_obj["pp_af_gop"] = None
                    ph_obj["pp_af_alt"] = None
                g_peak = w_f0 + int(ph_obj.pop("peak_frame_local", 0))
                aligned_for_rhythm.append({"phoneme": ph_obj["phoneme"], "peak_frame": g_peak})

            if best_phs:
                raw_best = float(np.mean([p["accuracy_score"] for p in best_phs]))
                best_score = round(max(0.0, min(100.0, raw_best - max(0.0, best_margin_pen) * 4.0)), 1)
            elif best_score < 0:
                best_score = 85.0

            rhythm_entries.append({"aligned_phones": aligned_for_rhythm})
            next_consumed_onset = best_consume
            scored_vals.append(best_score)
            per_word_out.append({
                "word": w_text,
                "accuracy_score": round(best_score),
                "gop_max_logit_mean": best_ml,
                "gop_ctc_align_lp_mean": best_lp,
                "gop_margin_mean": best_ml,
                "error_type": "Mispronunciation" if best_score < 65 else "None",
                "script_status": script_status,
                "lattice_rules": best_rules,
                "asr_prob": round(w_prob_val, 3) if w_prob_val is not None else None,
                "low_asr_conf": bool(w_prob_val is not None and w_prob_val < 0.45),
                "unexpected_break": False,
                "missing_break": False,
                "phonemes": best_phs,
            })

        rhythm_metrics = compute_ctc_rhythm_metrics(rhythm_entries, pause_after_word_idx, frame_sec=frame_sec)
        low_conf_rate = round(low_conf_words / max(1, normal_word_count), 4) if (has_whisper_probs and normal_word_count > 0) else None
        all_word_lps = [float(w["gop_ctc_align_lp_mean"]) for w in per_word_out if w.get("gop_ctc_align_lp_mean") is not None]
        mean_utt_ctc_lp = float(sum(all_word_lps) / max(1, len(all_word_lps))) if all_word_lps else -1e9
        diag_lps = [
            float(w["gop_ctc_align_lp_mean"])
            for w in per_word_out
            if w.get("gop_ctc_align_lp_mean") is not None
            and re.sub(r"[^a-z']", "", (w.get("word") or "").lower()) in RHOTIC_DIAGNOSTIC_WORDS
        ]
        rhotic_diag_lp = float(sum(diag_lps) / len(diag_lps)) if len(diag_lps) >= 3 else mean_utt_ctc_lp
        extra_meta = {
            "rhythm_metrics": rhythm_metrics,
            "low_conf_word_count": low_conf_words if has_whisper_probs else None,
            "low_conf_rate": low_conf_rate,
            "normal_word_count": normal_word_count,
            "mean_utt_ctc_lp": mean_utt_ctc_lp,
            "rhotic_diag_lp": rhotic_diag_lp,
            "accent_selection_score": 0.55 * mean_utt_ctc_lp + 0.45 * rhotic_diag_lp,
            "resolved_words": words,
            "resolved_praat": resolved_praat,
        }
        return (float(sum(scored_vals) / max(1, len(scored_vals))) if scored_vals else 0.0), per_word_out, extra_meta

    def _detect_accent_from_acoustics(
        self,
        full_logits: Any,
        us_word_heatmap: List[Dict[str, Any]],
        low_conf_rate: Optional[float] = None,
    ) -> Tuple[str, Dict[str, Any]]:
        """
        Pure acoustic accent detector (en-US vs en-GB vs en-AU) built on Wells (1982) phonetic cues
        directly from wav2vec2-lv-60-espeak-cv-ft CTC logits (which is trained on en-us eSpeak tokens
        and therefore cannot be discriminated by raw en-gb eSpeak log-prob):
          1) Rhotic emission rate `r_all_pct` (separates rhotic en-US from non-rhotic en-GB/en-AU)
          2) Intervocalic /t/-flapping ratio `flap_ratio = cnt(ɾ)/(cnt(ɾ)+cnt(t))` (low in en-GB, high in en-US/en-AU)
          3) AU FLEECE/FACE diphthong shift (`lp_eI_minus_iL` + `au_shift_rate`) (high in en-AU, low in en-GB/en-US)
        Thresholds calibrated strictly on the 12-clip calibration split (zero test peeking).
        """
        import numpy as np

        if full_logits is None or int(full_logits.shape[0]) < 10:
            return "en-US", {"reason": "too_short"}

        lps = _log_softmax_np(full_logits)
        argm = np.argmax(full_logits, axis=-1)
        blank_id = int(self.vocab.get("<pad>", 0))
        decoded: List[str] = []
        prev = -1
        for a in argm:
            ai = int(a)
            if ai != prev and ai != blank_id:
                decoded.append(self.inv_vocab.get(ai, ""))
            prev = ai
        n_dec = max(1, len(decoded))

        r_all_set = {"ɹ", "r", "ɚ", "ɑːɹ", "ɔːɹ", "oːɹ", "ɛɹ", "ɪɹ", "ʊɹ"}
        r_all_pct = round(100.0 * sum(1 for x in decoded if x in r_all_set) / n_dec, 2)
        cnt_flap = sum(1 for x in decoded if x == "ɾ")
        cnt_t = sum(1 for x in decoded if x == "t")
        flap_ratio = round(cnt_flap / max(1, cnt_flap + cnt_t), 3)

        id_iL = self.vocab.get("iː")
        id_eI = self.vocab.get("eɪ")
        lp_eI_iL = -1.5
        if id_iL is not None and id_eI is not None:
            mask_ff = (full_logits[:, id_iL] > 1.0) | (full_logits[:, id_eI] > 1.0)
            if int(mask_ff.sum()) >= 5:
                lp_eI_iL = round(float(np.mean(lps[mask_ff, id_eI] - lps[mask_ff, id_iL])), 3)

        au_hits = ff_tot = 0
        for w in us_word_heatmap:
            if w.get("low_asr_conf"):
                continue
            for p in (w.get("phonemes") or []):
                t_ph, h_ph = p.get("phoneme"), p.get("heard")
                if t_ph in ("iː", "eɪ"):
                    ff_tot += 1
                    if (t_ph, h_ph) in (("iː", "eɪ"), ("eɪ", "aɪ")):
                        au_hits += 1
        au_shift_rate = round(au_hits / max(1, ff_tot), 3)

        is_clean_asr = (low_conf_rate is None) or (float(low_conf_rate) <= 0.12)
        is_non_rhotic = r_all_pct < 6.15

        if is_non_rhotic and flap_ratio < 0.16 and au_shift_rate < 0.08 and lp_eI_iL < -0.70:
            chosen = "en-GB"
        elif is_clean_asr and (
            (is_non_rhotic and ((flap_ratio >= 0.10 and lp_eI_iL >= -0.70) or au_shift_rate >= 0.08))
            or (au_shift_rate >= 0.15 and r_all_pct < 6.5)
        ):
            chosen = "en-AU"
        elif is_non_rhotic and flap_ratio < 0.10:
            chosen = "en-GB"
        else:
            chosen = "en-US"

        diag = {
            "r_all_pct": r_all_pct,
            "flap_ratio": flap_ratio,
            "lp_eI_minus_iL": lp_eI_iL,
            "au_shift_rate": au_shift_rate,
            "chosen": chosen,
        }
        return chosen, diag

    @modal.method()
    def analyze_audio_bytes(
        self,
        raw_bytes: bytes,
        part: str = "part2",
        accent: str = "auto",
        strip_examiner: bool = False,
        swap_speaker: bool = False,
        mode: str = "free_speech",
        reference_text: Optional[str] = None,
        reference_audio_bytes: Optional[bytes] = None,
        override_transcript: Optional[str] = None,
    ) -> Dict[str, Any]:
        import numpy as np
        import soundfile as sf
        import torch

        t0 = time.time()
        wav_path, duration_sec = convert_to_16k_mono_wav(raw_bytes)
        cand_wav_path: Optional[str] = None
        ref_wav_path: Optional[str] = None
        diarization_summary: Optional[Dict[str, Any]] = None
        candidate_audio_mp3_b64 = ""
        try:
            audio_qa = run_fast_audio_qa(wav_path)
            transcript_source = "faster_whisper"
            raw_segments: List[Dict[str, Any]] = []
            active_wav_path = wav_path

            if override_transcript and override_transcript.strip():
                transcript_source = "override_transcript"
                transcript = override_transcript.strip()
                words = _tokenize_override_transcript(transcript)
            else:
                segments_gen, _info = self.whisper.transcribe(
                    wav_path,
                    language="en",
                    word_timestamps=True,
                    vad_filter=True,
                    condition_on_previous_text=False,
                    initial_prompt="Um, uh, honestly, I mean, pretty much, like, you know...",
                )
                words = []
                text_parts: List[str] = []
                for seg in segments_gen:
                    seg_txt = seg.text.strip()
                    text_parts.append(seg_txt)
                    seg_words: List[Dict[str, Any]] = []
                    if seg.words:
                        for w in seg.words:
                            wobj = {"word": w.word.strip(), "start": float(w.start), "end": float(w.end), "prob": float(w.probability)}
                            seg_words.append(wobj)
                            words.append(wobj)
                    raw_segments.append({"start": float(seg.start), "end": float(seg.end), "text": seg_txt, "words": seg_words})
                transcript = " ".join(text_parts).strip()

                if strip_examiner and mode == "free_speech" and len(raw_segments) >= 1:
                    full_audio_np, full_sr = sf.read(wav_path, dtype="float32")
                    chunk_len = int(full_sr * 60)
                    emb_chunks = []
                    for start_idx in range(0, len(full_audio_np), chunk_len):
                        piece = full_audio_np[start_idx : start_idx + chunk_len]
                        if len(piece) < 400:
                            continue
                        inp = self.w2v_feature_extractor(piece, sampling_rate=full_sr, return_tensors="pt", padding=True)
                        with torch.inference_mode():
                            if self.device == "cuda":
                                with torch.autocast("cuda", dtype=self.autocast_dtype):
                                    out = self.w2v_model(inp.input_values.to(self.device), output_hidden_states=True)
                            else:
                                out = self.w2v_model(inp.input_values, output_hidden_states=True)
                            hs = (out.hidden_states[2] + out.hidden_states[3] + out.hidden_states[4]) / 3.0
                            emb_chunks.append(hs[0].float().cpu().numpy())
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

            if mode == "scripted" and reference_text and reference_text.strip():
                words = _align_scripted_reference(reference_text, words)

            clause_boundaries = extract_spacy_clause_boundary_indices(words, self.nlp)
            proper_nouns, spacy_lemmas, propn_set = [], [], set()
            if transcript:
                for tok in self.nlp(transcript):
                    if not tok.is_alpha:
                        continue
                    if tok.pos_ == "PROPN" and tok.text not in propn_set:
                        propn_set.add(tok.text)
                        propn_set.add(tok.text.lower())
                        proper_nouns.append(tok.text)
                    elif tok.pos_ != "PROPN":
                        spacy_lemmas.append({"lemma": tok.lemma_.lower(), "pos": tok.pos_, "is_stop": bool(tok.is_stop)})

            audio_np, sr = sf.read(active_wav_path, dtype="float32")
            full_logits = self._stitch_full_utterance_logits(audio_np, sr)

            initial_praat = (
                compute_praat_acoustics(active_wav_path, words, part, clause_boundary_indices=clause_boundaries)
                if transcript_source == "faster_whisper"
                else None
            )
            init_pauses = initial_praat["pause_after_word_idx"] if initial_praat is not None else None
            pause_resolver = (
                None
                if initial_praat is not None
                else (lambda w_list: compute_praat_acoustics(active_wav_path, w_list, part, clause_boundary_indices=clause_boundaries))
            )

            raw_word_texts = [w["word"] for w in words]
            # wav2vec2-lv-60-espeak-cv-ft was fine-tuned on en-us eSpeak tokens (ɒ and əʊ have 0% emission).
            # Align with en-us canonical IPA first, then lock the true acoustic accent (en-US / en-GB / en-AU)
            # from pure phonetic cues (rhoticity, /t/-flapping, AU diphthong shift) and apply accent-aware
            # lattice, allophone equivalences, and LFL classification on the locked profile.
            ipa_seq_us = batch_espeak_ipa(raw_word_texts, "en-us", accent_profile="en-US")
            _utt_sc, word_heatmap, best_extra = self._score_utterance_v2_global(
                words=words,
                ipa_all=ipa_seq_us,
                full_logits=full_logits,
                accent_profile=accent if accent in ("en-US", "en-GB", "en-AU") else "en-US",
                pause_after_word_idx=init_pauses,
                propn_set=propn_set,
                mode=mode,
                pause_resolver=pause_resolver,
            )
            profile_scores: Dict[str, float] = {"en-US": round(float(best_extra.get("mean_utt_ctc_lp", -1e9)), 4)}
            accent_lock_margin: Optional[float] = None
            if accent in ("en-US", "en-GB", "en-AU"):
                best_profile = accent
            else:
                best_profile, accent_diag = self._detect_accent_from_acoustics(
                    full_logits, word_heatmap, low_conf_rate=best_extra.get("low_conf_rate")
                )
                profile_scores = {
                    "en-US_ctc_lp": profile_scores["en-US"],
                    "r_all_pct": accent_diag.get("r_all_pct", 0.0),
                    "flap_ratio": accent_diag.get("flap_ratio", 0.0),
                    "lp_eI_minus_iL": accent_diag.get("lp_eI_minus_iL", 0.0),
                    "au_shift_rate": accent_diag.get("au_shift_rate", 0.0),
                }
                accent_lock_margin = round(abs(6.15 - float(accent_diag.get("r_all_pct", 6.15))), 4)
                if best_profile != "en-US":
                    _utt_sc, word_heatmap, best_extra = self._score_utterance_v2_global(
                        words=words,
                        ipa_all=ipa_seq_us,
                        full_logits=full_logits,
                        accent_profile=best_profile,
                        pause_after_word_idx=init_pauses,
                        propn_set=propn_set,
                        mode=mode,
                        pause_resolver=pause_resolver,
                    )

            praat = (
                initial_praat
                if initial_praat is not None
                else (
                    best_extra.get("resolved_praat")
                    or compute_praat_acoustics(active_wav_path, best_extra.get("resolved_words") or words, part, clause_boundary_indices=clause_boundaries)
                )
            )
            rhythm_metrics = best_extra.get("rhythm_metrics") or {}

            hfl_errors, lfl_examples, word_scores = [], [], []
            all_max_logits, all_ctc_lps, all_pp_af = [], [], []
            total_phonemes = hfl_phoneme_count = 0
            for wh in word_heatmap:
                is_low_conf = bool(wh.get("low_asr_conf"))
                w_clean_hfl = re.sub(r"[^a-z']", "", str(wh.get("word") or "").lower())
                if wh.get("accuracy_score") is not None:
                    word_scores.append(float(wh["accuracy_score"]))
                wh_phs = wh.get("phonemes") or []
                is_align_collapse = (
                    len(wh_phs) >= 3
                    and all(
                        p.get("pp_af_gop") is not None
                        and float(p["pp_af_gop"]) < -12.0
                        and p.get("pp_af_alt") == "<DEL>"
                        for p in wh_phs
                    )
                )
                for p_i, ph in enumerate(wh_phs):
                    total_phonemes += 1
                    all_max_logits.append(float(ph.get("gop_max_logit", 0.0)))
                    all_ctc_lps.append(float(ph.get("gop_ctc_align_lp", -2.0)))
                    pp_val = ph.get("pp_af_gop")
                    if pp_val is not None:
                        all_pp_af.append(float(pp_val))
                    if is_low_conf or is_align_collapse:
                        continue
                    tier = str(ph.get("fl_tier") or ph.get("load") or "NEUTRAL")
                    if tier.startswith("HFL"):
                        hfl_phoneme_count += 1
                    is_err = (float(pp_val) < 0.0) if (pp_val is not None) else (ph.get("heard") is not None)
                    if is_err:
                        target_ph = str(ph.get("phoneme") or "")
                        realized_ph = ph.get("heard") or ph.get("pp_af_alt")
                        prev_ph = str(wh_phs[p_i - 1].get("phoneme") or "") if p_i > 0 else ""
                        next_ph = str(wh_phs[p_i + 1].get("phoneme") or "") if p_i + 1 < len(wh_phs) else ""
                        if realized_ph and realized_ph not in ("<DEL>", target_ph) and realized_ph in (prev_ph, next_ph):
                            continue
                        # Homorganic sibilant bleed on contracted "it's" (/ɪts/ -> /ɪz/ or /ɪs/):
                        if w_clean_hfl == "it's" and target_ph == "t" and realized_ph in ("s", "z", "<DEL>"):
                            continue
                        # Non-rhotic coda /ɹ/ omission is standard in en-GB & en-AU (onset/prevocalic /ɹ/ stays HFL):
                        if (
                            best_profile in ("en-GB", "en-AU")
                            and target_ph in ("ɹ", "r")
                            and realized_ph == "<DEL>"
                            and p_i > 0
                            and (p_i == len(wh_phs) - 1 or not _is_ipa_vowel(next_ph))
                        ):
                            continue
                        if (
                            realized_ph == "<DEL>"
                            and w_clean_hfl in FAST_SPEECH_FUNCTION_ELISION_WORDS
                            and target_ph in FAST_SPEECH_ELIDABLE_CODAS
                        ):
                            continue
                        err_obj = {
                            "word": wh["word"],
                            "target": target_ph,
                            "realized": realized_ph,
                            "score": ph["accuracy_score"],
                            "pp_af_gop": pp_val,
                            "load": tier,
                        }
                        if tier == "LFL_ACCENT":
                            lfl_examples.append(err_obj)
                        elif tier in ("HFL_CONSONANT", "HFL_VOWEL"):
                            hfl_errors.append(err_obj)

            acc_avg = round(float(np.mean(word_scores)), 1) if word_scores else 0.0
            gop_max_logit_mean = round(float(np.mean(all_max_logits)), 3) if all_max_logits else 0.0
            gop_max_logit_p10 = round(float(np.percentile(all_max_logits, 10)), 3) if all_max_logits else 0.0
            gop_ctc_align_mean = round(float(np.mean(all_ctc_lps)), 3) if all_ctc_lps else 0.0
            gop_ctc_align_p10 = round(float(np.percentile(all_ctc_lps, 10)), 3) if all_ctc_lps else 0.0
            pp_af_mean = round(float(np.mean(all_pp_af)), 3) if all_pp_af else None
            pp_af_p10 = round(float(np.percentile(all_pp_af, 10)), 3) if all_pp_af else None
            pp_af_neg_rate = round(sum(1 for x in all_pp_af if x < 0.0) / max(1, len(all_pp_af)), 4) if all_pp_af else None
            hfl_error_rate = round(len(hfl_errors) / max(1, hfl_phoneme_count), 4)

            fm = praat["fluency_metrics"]
            fluency_score = round(max(35.0, min(97.0, 62.0 + min(20.0, float(fm["MLR_syll_per_run"]) * 0.9) + min(18.0, max(0.0, (float(fm["SR_syll_per_min"]) - 110.0) * 0.16)) - min(38.0, float(fm["mid_clause_pauses_per_100_syll"]) * 6.5))), 1)
            pt = praat["pitch_telemetry"]
            prom_space = float(praat["prominence_metrics"]["prominence_space_ratio"])
            prosody_score = round(max(35.0, min(95.0, min(55.0, max(0.0, (pt["semitone_span_p05_p95"] - 2.0) * 5.0)) + (40.0 if prom_space <= 0.45 else max(10.0, 40.0 - (prom_space - 0.45) * 120.0)))), 1)

            shadowing_result = None
            if mode == "shadowing" and reference_audio_bytes:
                ref_wav_path, _ = convert_to_16k_mono_wav(reference_audio_bytes)
                shadowing_result = compute_shadowing_dtw(active_wav_path, ref_wav_path)

            hfl_errors.sort(key=lambda x: (x["pp_af_gop"] if x["pp_af_gop"] is not None else 0.0, x["score"]))
            low_conf_rate_val = best_extra.get("low_conf_rate")
            ar_val = float(fm.get("AR_syll_per_min") or 0.0)
            mlr_val = float(fm.get("MLR_syll_per_run") or 0.0)
            rapid_speech_proxy = bool(ar_val > 300.0)
            hfl_low_conf = bool(
                audio_qa["status"] == "FAIL"
                or praat["snr_db"] < 18.0
                or hfl_phoneme_count < 20
                or hfl_error_rate > 0.60
                or (low_conf_rate_val is not None and float(low_conf_rate_val) > 0.25)
            )

            # Provisional 4-feature Ridge calibration (pp_af_mean, low_conf_rate, AR, MLR; NO snr_db).
            if pp_af_mean is not None:
                lc_for_cal = float(low_conf_rate_val) if low_conf_rate_val is not None else 0.0
                cal_raw = (
                    31.196691
                    + 9.570390 * float(pp_af_mean)
                    - 340.362595 * lc_for_cal
                    + 0.098758 * min(360.0, max(80.0, ar_val))
                    + 0.045935 * min(45.0, max(0.0, mlr_val))
                )
                calibrated_pron_acc = round(max(0.0, min(100.0, cal_raw)), 1)
                calibrated_pron_band = round((1.0 + 8.0 * calibrated_pron_acc / 100.0) * 2.0) / 2.0
            else:
                calibrated_pron_acc = acc_avg
                calibrated_pron_band = round((1.0 + 8.0 * acc_avg / 100.0) * 2.0) / 2.0

            calibration_features = {
                "calibration_status": "calibrated_v2_3_provisional_ridge4",
                "calibrated_pron_acc_0_100": calibrated_pron_acc,
                "calibrated_pron_band": calibrated_pron_band,
                "raw_word_accuracy": acc_avg,
                "transcript_source": transcript_source,
                "gop_max_logit_mean": gop_max_logit_mean,
                "gop_max_logit_p10": gop_max_logit_p10,
                "gop_ctc_align_mean": gop_ctc_align_mean,
                "gop_ctc_align_p10": gop_ctc_align_p10,
                "pp_af_mean": pp_af_mean,
                "pp_af_p10": pp_af_p10,
                "pp_af_neg_rate": pp_af_neg_rate,
                "hfl_error_rate": hfl_error_rate,
                "low_conf_rate": best_extra.get("low_conf_rate"),
                "low_conf_word_count": best_extra.get("low_conf_word_count"),
                "pct_v": rhythm_metrics.get("pct_v"),
                "npvi_v": rhythm_metrics.get("npvi_v"),
                "varco_v": rhythm_metrics.get("varco_v"),
                "npvi_c": rhythm_metrics.get("npvi_c"),
                "varco_c": rhythm_metrics.get("varco_c"),
                "AR_syll_per_min": fm["AR_syll_per_min"],
                "MLR_syll_per_run": fm["MLR_syll_per_run"],
                "mid_clause_pauses_per_100_syll": fm["mid_clause_pauses_per_100_syll"],
                "semitone_span_p05_p95": pt["semitone_span_p05_p95"],
            }

            low_conf_asr_words = [
                {"word": str(wh.get("word") or ""), "prob": round(float(wh["asr_prob"]), 2)}
                for wh in word_heatmap
                if wh.get("asr_prob") is not None and float(wh["asr_prob"]) < 0.55
            ][:25]
            content_word_types = len({
                str(x.get("lemma") or "").lower()
                for x in spacy_lemmas
                if isinstance(x, dict) and not x.get("is_stop") and x.get("lemma")
            })
            non_ascii_tokens = [tok for tok in (transcript or "").split() if any(ord(ch) > 127 for ch in tok)]
            clause_splits = [
                c.strip()
                for c in re.split(r"[.!?]+|\b(?:because|although|though|while|whereas|if|when|which|that|who|but|and|so)\b", transcript or "", flags=re.I)
                if len(c.strip().split()) >= 3
            ]
            est_clause_count = max(len(clause_splits), 1 if len((transcript or "").split()) >= 4 else 0)
            text_telemetry_out = {
                "lexical_profile": {
                    "content_word_types": content_word_types,
                    "proper_nouns_excluded": proper_nouns[:30],
                },
                "fluency_text_signals": {
                    "estimated_clause_count": est_clause_count,
                },
                "l1_code_switching": {
                    "non_ascii_token_count": len(non_ascii_tokens),
                    "examples": non_ascii_tokens[:10],
                },
            }

            return {
                "schema_version": "2027.2.2",
                "provider": "custom_gpu",
                "mode": mode,
                "transcript_source": transcript_source,
                "accent_mode": accent,
                "locked_accent_profile": best_profile,
                "accent_scores": profile_scores,
                "accent_lock_margin": accent_lock_margin,
                "accent_profile_note": "en-AU uses en-gb non-rhotic base + AU flapping/vowel profile" if best_profile == "en-AU" else None,
                "vocab_sha256": self.vocab_sha256,
                "compute_ms": round((time.time() - t0) * 1000),
                "audio_qa": audio_qa,
                "transcript": transcript,
                "duration_sec": praat["duration_sec"],
                "snr_db": praat["snr_db"],
                "stress_timing_ratio": None,
                "diarization_summary": diarization_summary,
                "candidate_audio_mp3_b64": candidate_audio_mp3_b64,
                "rhythm_metrics": rhythm_metrics,
                "pitch_telemetry": pt,
                "shadowing_metrics": shadowing_result,
                "speaking_telemetry": {
                    "part": part,
                    "mode": mode,
                    "transcript_source": transcript_source,
                    "locked_accent_profile": best_profile,
                    "accent_scores": profile_scores,
                    "accent_lock_margin": accent_lock_margin,
                    "duration_sec": praat["duration_sec"],
                    "snr_db": praat["snr_db"],
                    "audio_qa": audio_qa,
                    "phonation_sec": praat["phonation_sec"],
                    "total_words": praat["total_words"],
                    "total_syllables": praat["total_syllables"],
                    "rhythm_metrics": rhythm_metrics,
                    "npvi_v": rhythm_metrics.get("npvi_v"),
                    "varco_v": rhythm_metrics.get("varco_v"),
                    "prominence_metrics": praat["prominence_metrics"],
                    "rapid_speech_rhythm_collapse_proxy": rapid_speech_proxy,
                    "spacy_lexical": {"proper_nouns": proper_nouns[:30], "lemmas": spacy_lemmas},
                    "text_telemetry": text_telemetry_out,
                    "low_conf_asr_words": low_conf_asr_words,
                    "fluency_metrics": fm,
                    "diarization_audit": diarization_summary,
                    "calibration_features": calibration_features,
                    "azure_raw_averages": {
                        "accuracy": calibrated_pron_acc, "raw_word_accuracy": acc_avg, "fluency": fluency_score, "completeness": 100.0 if words else 0.0,
                        "prosody": prosody_score, "mid_clause_pauses_250ms": fm["mid_clause_pauses"],
                        "unexpected_breaks_gt_075": praat["unexpected_breaks_gt_075"], "missing_breaks_gt_075": 0,
                    },
                    "phonetic_load_analysis": {
                        "total_phonemes": total_phonemes,
                        "hfl_phoneme_count": hfl_phoneme_count,
                        "gop_margin_mean": gop_max_logit_mean,
                        "gop_max_logit_mean": gop_max_logit_mean,
                        "gop_ctc_align_mean": gop_ctc_align_mean,
                        "pp_af_mean": pp_af_mean,
                        "pp_af_neg_rate": pp_af_neg_rate,
                        "low_conf_rate": best_extra.get("low_conf_rate"),
                        "hfl_error_count": len(hfl_errors),
                        "hfl_error_rate": hfl_error_rate,
                        "hfl_low_confidence": hfl_low_conf,
                        "lfl_accent_only_count": len(lfl_examples),
                        "top_hfl_errors": hfl_errors[:10],
                        "lfl_accent_examples": lfl_examples[:5],
                    },
                    "word_heatmap": word_heatmap,
                    "pitch_telemetry": pt,
                },
            }
        finally:
            for p in (wav_path, cand_wav_path, ref_wav_path):
                if p and os.path.exists(p):
                    try:
                        os.remove(p)
                    except OSError:
                        pass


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
    import asyncio
    from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    import examiner_backend as eb

    api = FastAPI(title="Mandy 2027 IELTS Examiner & Speech Backend")
    api.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
    engine = IeltsSpeechEngine()

    @api.get("/health")
    async def health():
        return {
            "status": "ok",
            "schema_version": "2027.2.2",
            "engine": "Faster-Whisper large-v3-turbo + Adaptive Praat + Native-Safe Chunked CTC-GOP (MaxLogit + Allophone-Aware RPS PP-AF) + CTC Rhythm + spaCy",
            "modes": ["free_speech", "scripted", "shadowing"],
            "gpu": "NVIDIA T4 / L4 / A10G (bf16/fp16 autocast)",
            "volume_commits_on_hot_path": False,
            "gemini_key_configured": bool(os.getenv("GEMINI_API_KEY")),
            "gemini_paid_key_configured": bool(os.getenv("GEMINI_PAID_API_KEY")),
            "openrouter_key_configured": bool(os.getenv("OPENROUTER_API_KEY")),
        }

    @api.post("/analyze")
    async def analyze(
        audio: UploadFile = File(...),
        part: str = Form("part2"),
        accent: str = Form("auto"),
        strip_examiner: str = Form("false"),
        swap_speaker: str = Form("false"),
        mode: str = Form("free_speech"),
        reference_text: Optional[str] = Form(None),
        reference_audio: Optional[UploadFile] = File(None),
        override_transcript: Optional[str] = Form(None),
    ):
        raw_bytes = await audio.read()
        ref_bytes = await reference_audio.read() if reference_audio is not None else None
        return await engine.analyze_audio_bytes.remote.aio(
            raw_bytes, part=part, accent=accent,
            strip_examiner=(strip_examiner.lower() == "true"),
            swap_speaker=(swap_speaker.lower() == "true"),
            mode=mode, reference_text=reference_text, reference_audio_bytes=ref_bytes, override_transcript=override_transcript,
        )

    @api.post("/grade/speaking")
    async def grade_speaking(
        part: str = Form("part2"), question: str = Form(""), transcript: str = Form(""),
        telemetry_json: str = Form("{}"), past_mistakes_json: str = Form("[]"),
        llm_model: str = Form("aistudio-paid:gemini-helium"), audio: Optional[UploadFile] = File(None),
    ):
        try:
            audio_raw = await audio.read() if audio is not None else None
            audio_mime = (audio.content_type or "audio/webm") if audio is not None else "audio/webm"
            return await asyncio.to_thread(
                eb.grade_speaking_backend,
                part=part, question=question, transcript=transcript,
                telemetry=json.loads(telemetry_json or "{}"), past_mistakes=json.loads(past_mistakes_json or "[]"),
                audio_bytes=audio_raw, audio_mime=audio_mime, llm_model=llm_model,
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/writing")
    async def grade_writing(request: Request):
        try:
            body = await request.json()
            return await asyncio.to_thread(
                eb.grade_writing_backend,
                task_type=body.get("task_type", "task2"), prompt_text=body.get("prompt_text", ""),
                essay_text=body.get("essay_text", ""), past_mistakes=body.get("past_mistakes", []),
                llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/family-a")
    async def grade_family_a(request: Request):
        try:
            body = await request.json()
            return await asyncio.to_thread(
                eb.grade_family_a_backend,
                mode=body.get("mode", "sentence_reconstruction"), original_text=body.get("original_text", ""),
                user_answer=body.get("user_answer", ""), target_vocab=body.get("target_vocab", []),
                context_prompt=body.get("context_prompt", ""), llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    @api.post("/grade/longitudinal")
    async def grade_longitudinal(request: Request):
        try:
            body = await request.json()
            return await asyncio.to_thread(
                eb.run_longitudinal_backend,
                sessions=body.get("sessions", []), past_mistakes=body.get("past_mistakes", []), llm_model=body.get("llm_model"),
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

    return api
