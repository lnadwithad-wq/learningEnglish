"""
examiner_backend.py

Private Backend IELTS Examiner Engine (runs on Modal CPU FastAPI container).
Patched with all P0/P1 QC fixes:
  - Single-source calibrated HFL confidence policy (fixes <= 0.40 wipe of Band 4.5 speakers)
  - Exact Decimal IELTS Writing helpers: `round_ielts_criterion_avg` (floor .25/.75) vs.
    `combine_ielts_writing_tasks` ((T1 + 2*T2) / 3 rounded to nearest 0.5)
  - Gemini 3+/4 ready: explicit `thinkingLevel`, `total_cached_tokens` logging,
    and model-aware default temperature (`1.0` for Gemini 3+, `0.0` otherwise)
  - Band 8.5-9.0 mistake/rationale consistency guard & `AUDIO_QA_FAIL` gate
"""

import base64
import json
import logging
import math
import os
import re
import subprocess
import tempfile
import time
from decimal import Decimal, ROUND_FLOOR, ROUND_HALF_UP
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

logger = logging.getLogger("mandy.examiner_backend")

PROMPTS_DIR = Path("/app/prompts") if Path("/app/prompts").exists() else Path(__file__).parent / "prompts"

DEFAULT_OPENROUTER_EXAMINER_MODEL = "google/gemini-helium:floor"
OPENROUTER_AUDIO_CAPABLE_PREFIXES = ("google/gemini-",)

GEMINI_EXAMINER_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash"]
GEMINI_FAST_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash"]
MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024


def load_rubric_md(filename: str) -> str:
    return (PROMPTS_DIR / filename).read_text(encoding="utf-8")


def render_template(template: str, mapping: Dict[str, str]) -> str:
    out = template
    for k, v in mapping.items():
        out = out.replace(f"{{{{{k}}}}}", v)
    return out


def _clamp_band(val: Any) -> int:
    try:
        n = float(val)
    except (TypeError, ValueError):
        n = 0.0
    return max(0, min(9, int(round(n))))


def _default_temperature_for_model(model_id: str) -> float:
    """Gemini 3+/4 docs recommend 1.0 starting temperature with responseMimeType JSON."""
    ml = (model_id or "").lower()
    if any(tag in ml for tag in ("gemini-3", "gemini-4", "gemini-helium")):
        return 1.0
    return 0.0


# ============================================================================
# OFFICIAL IELTS ROUNDING (EXACT DECIMAL — ZERO FLOAT DRIFT)
# ============================================================================

def round_ielts_criterion_avg(raw_sum: int) -> Dict[str, Any]:
    """Internal 4-criterion average (Speaking or single Writing task): .25/.75 rounds DOWN."""
    avg = Decimal(raw_sum) / Decimal(4)
    # Multiply by 2, floor to integer, divide by 2
    floored = (avg * Decimal(2)).to_integral_value(rounding=ROUND_FLOOR) / Decimal(2)
    return {
        "raw_average": float(avg),
        "overall_band": float(floored),
        "borderline_flag": (raw_sum % 4) in (1, 3),
    }


def round_ielts_speaking(fc: int, lr: int, gra: int, p: int) -> Dict[str, Any]:
    return round_ielts_criterion_avg(int(fc) + int(lr) + int(gra) + int(p))


def round_ielts_writing(task_score: int, cc: int, lr: int, gra: int) -> Dict[str, Any]:
    """Single Writing task (Task 1 OR Task 2) 4-criterion average: .25/.75 rounds DOWN."""
    return round_ielts_criterion_avg(int(task_score) + int(cc) + int(lr) + int(gra))


def combine_ielts_writing_tasks(task1_band: float, task2_band: float) -> Dict[str, Any]:
    """
    Combine Writing Task 1 (1/3) + Task 2 (2/3) to nearest 0.5 band using exact Decimal.
    Example: (6.5 + 2*7.0) / 3 = 6.833... -> 7.0; (6.0 + 2*6.5) / 3 = 6.333... -> 6.5.
    """
    t1 = Decimal(str(task1_band))
    t2 = Decimal(str(task2_band))
    raw = (t1 + Decimal(2) * t2) / Decimal(3)
    nearest_half = (raw * Decimal(2)).quantize(Decimal("1"), rounding=ROUND_HALF_UP) / Decimal(2)
    return {
        "raw_weighted": round(float(raw), 4),
        "overall_writing_band": float(nearest_half),
    }


def evaluate_hfl_confidence(
    pla: Dict[str, Any],
    ar_syll_per_min: float = 0.0,
    snr_db: Optional[float] = None,
    audio_qa_status: Optional[str] = None,
) -> Tuple[bool, str]:
    """
    Aligned v2.1 HFL confidence policy:
      - Trigger low-confidence ONLY on genuine acoustic or sample-size failures
        (never on clean Band 9 or fast clear Band 8 speech!).
    """
    hfl_n = int(pla.get("hfl_phoneme_count") or 0)
    hfl_r = float(pla.get("hfl_error_rate") or 0.0)

    if audio_qa_status == "FAIL":
        return True, "AUDIO_QA_FAIL"
    if snr_db is not None and float(snr_db) < 18.0:
        return True, "LOW_SNR_LT_18DB"
    if hfl_n < 20:
        return True, "INSUFFICIENT_HFL_DENOMINATOR"
    if hfl_r > 0.60:
        return True, "ALIGNMENT_COLLAPSE_GT_60PCT"
    low_conf_rate = pla.get("low_conf_rate")
    if low_conf_rate is not None and float(low_conf_rate) > 0.25:
        return True, "HIGH_LOW_ASR_CONF_RATE"
    return False, "RELIABLE"


def apply_speaking_band_gates(
    raw_scores: Dict[str, Any],
    telemetry: Optional[Dict[str, Any]] = None,
    flags: Optional[Dict[str, Any]] = None,
    validated_mistakes: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    telemetry = telemetry or {}
    flags = flags or {}

    fc = _clamp_band(raw_scores.get("FC"))
    lr = _clamp_band(raw_scores.get("LR"))
    gra = _clamp_band(raw_scores.get("GRA"))
    p = _clamp_band(raw_scores.get("P"))
    gates_applied: List[str] = []

    if flags.get("showsBand6PlusSomeBand8Pron") and p == 6:
        p = 7
        gates_applied.append(
            "PRONUNCIATION_ODD_BAND_BRIDGE: Applied Band 7 bridge (Band 6 baseline + some Band 8 features)"
        )

    if p <= 4:
        gates_applied.append(
            "UNINTELLIGIBILITY_CASCADE: P <= 4 severely impedes comprehension; downstream FC/LR/GRA capped <= 5"
        )
        fc = min(fc, 5)
        lr = min(lr, 5)
        gra = min(gra, 5)

    has_validated_band_limiting_gra = True
    if validated_mistakes is not None:
        has_validated_band_limiting_gra = any(
            str(m.get("criterion") or "").strip().upper() == "GRA"
            and int(m.get("severity_rank") or 0) >= 6
            and str(m.get("impact_tier") or "band_limiting").strip().lower() != "coaching_polish"
            for m in validated_mistakes
        )
    if gra == 9 and flags.get("hasNonNativeGraError") and has_validated_band_limiting_gra:
        gra = 8
        gates_applied.append("GRA_BAND9_CEILING: Validated band-limiting (sev >= 6) non-native GRA error detected; capped GRA at 8")

    if gra < 6 and flags.get("wideComplexRange") and flags.get("rarelyImpedes"):
        gra = 6
        gates_applied.append(
            "GRA_RISK_TAKER_FLOOR: Wide complex structures with rare communication breakdown; floored GRA at 6"
        )

    pitch = telemetry.get("pitch_telemetry") or {}
    if p >= 8 and pitch.get("monotone_flag"):
        p = 7
        gates_applied.append("PITCH_MONOTONE_CAP: Narrow F0 semitone span (< 4 st) caps P at 7")

    if flags.get("offTopicOrEmptyVerbosity") and fc > 6:
        fc = 6
        gates_applied.append("OFF_TOPIC_VERBOSITY_CAP: Off-topic or empty verbosity caps FC at 6")

    if flags.get("l1LexicalIntrusion"):
        gates_applied.append("L1_LEXICAL_INTRUSION_FLAG: Untranslated L1 code-switching flagged for LR review")

    try:
        import scoring_calibration_engine as sce
        dur = float(telemetry.get("duration_sec") or 0.0)
        tt = telemetry.get("text_telemetry") or {}
        lp = tt.get("lexical_profile") or {}
        fs = tt.get("fluency_text_signals") or {}
        if dur > 0:
            floor_cap = sce.evaluate_band_0_to_3_cap(
                sce.FloorGateInput(
                    candidate_speech_sec=dur,
                    non_memorized_intelligible_word_types=int(lp.get("content_word_types") or 10),
                    memorized_ratio=0.0,
                    non_memorized_finite_as_units=int(fs.get("estimated_clause_count") or 1),
                )
            )
            if floor_cap is not None:
                fc = min(fc, floor_cap)
                lr = min(lr, floor_cap)
                gra = min(gra, floor_cap)
                p = min(p, floor_cap)
                gates_applied.append(f"BAND_0_3_FLOOR_CAP: Non-scorable / minimal output capped all criteria at {floor_cap}")
    except Exception as exc:
        logger.warning("scoring_calibration_engine.evaluate_band_0_to_3_cap failed: %s", exc)
        gates_applied.append(f"BAND_0_3_CAP_CHECK_WARNING: {type(exc).__name__}")

    rounded = round_ielts_speaking(fc, lr, gra, p)
    return {
        "criteria": {"FC": fc, "LR": lr, "GRA": gra, "P": p},
        "raw_average": rounded["raw_average"],
        "overall_band": rounded["overall_band"],
        "borderline_flag": rounded["borderline_flag"],
        "gates_applied": gates_applied,
    }


# ============================================================================
# SERVER-SIDE WRITING AWE TELEMETRY & BAND GATES
# ============================================================================

BOLTON_OVERUSED_LINKERS = [
    ("lastly", 17.4), ("besides", 16.8), ("moreover", 14.9), ("secondly", 12.9),
    ("firstly", 12.5), ("consequently", 11.2), ("furthermore", 9.5), ("in addition", 8.2),
    ("all in all", 10.0), ("in a nutshell", 10.0),
]

BOILERPLATE_PATTERNS = [
    r"every coin has two sides",
    r"this essay will discuss both views and give my own opinion",
    r"with the rapid development of (science and technology|society|modern society)",
    r"it is an undeniable fact that",
    r"in today'?s fast-paced world",
    r"from my point of view,?\s+i (strongly|totally) agree",
]

SPOKEN_REGISTER_PATTERNS = [
    r"\b(don't|can't|won't|isn't|aren't|it's|they're|we're|you're|gonna|wanna|kinda|sorta)\b",
    r"\b(a lot of|lots of|stuff|things like that|pretty much|super|really good|very bad)\b",
]


def compute_mtld(tokens: List[str], ttr_threshold: float = 0.72) -> float:
    if not tokens or len(tokens) < 10:
        return 0.0

    def one_pass(arr: List[str]) -> float:
        factors = 0.0
        count = 0
        seen = set()
        for tok in arr:
            count += 1
            seen.add(tok)
            if len(seen) / count <= ttr_threshold:
                factors += 1.0
                count = 0
                seen.clear()
        if count > 0:
            factors += (1.0 - (len(seen) / count)) / (1.0 - ttr_threshold)
        return len(arr) / factors if factors > 0 else float(len(arr))

    return round((one_pass(tokens) + one_pass(list(reversed(tokens)))) / 2.0, 2)


def extract_writing_telemetry(essay_text: str, task_type: str = "task2", prompt_text: str = "") -> Dict[str, Any]:
    min_words = 150 if task_type == "task1" else 250
    raw = (essay_text or "").strip()
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", raw) if p.strip()]
    lines = [l.strip() for l in raw.split("\n") if l.strip()]
    bullet_lines = [l for l in lines if re.match(r"^([-*•]|\d+[.)])\s+", l)]
    is_non_connected = len(bullet_lines) >= 2 and (len(bullet_lines) / max(1, len(lines))) >= 0.35

    tokens = re.findall(r"[a-z']+", raw.lower())
    word_count = len(tokens)
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", raw) if s.strip()]

    linker_hits = []
    front_loaded_count = 0
    for s in sentences:
        sl = s.lower()
        for phrase, ratio in BOLTON_OVERUSED_LINKERS:
            if re.search(rf"\b{re.escape(phrase)}\b", sl):
                is_front = bool(re.match(rf"^{re.escape(phrase)}\b", sl))
                if is_front:
                    front_loaded_count += 1
                linker_hits.append({"phrase": phrase, "front_loaded": is_front, "bolton_overuse_x": ratio})

    prompt_tokens = re.findall(r"[a-z]+", (prompt_text or "").lower())
    copied_5grams = 0
    if len(prompt_tokens) >= 5 and len(tokens) >= 5:
        pgrams = {" ".join(prompt_tokens[i : i + 5]) for i in range(len(prompt_tokens) - 4)}
        for i in range(len(tokens) - 4):
            if " ".join(tokens[i : i + 5]) in pgrams:
                copied_5grams += 1

    boilerplate_hits = [pat for pat in BOILERPLATE_PATTERNS if re.search(pat, raw, flags=re.I)]
    spoken_hits: List[str] = []
    for pat in SPOKEN_REGISTER_PATTERNS:
        spoken_hits.extend([m.lower() for m in re.findall(pat, raw, flags=re.I)])

    nominalizations = sum(1 for w in tokens if len(w) >= 7 and re.search(r"(tion|sion|ment|ity|ance|ence|ship)$", w))
    prepositions = sum(
        1 for w in tokens if re.match(
            r"^(of|in|for|with|on|at|from|by|about|as|into|through|over|between|against|during|without|within)$", w
        )
    )
    clausal_markers = sum(
        1 for w in tokens if re.match(r"^(that|because|if|when|while|although|though|since|unless)$", w)
    )
    comma_splices = re.findall(
        r",\s*(however|therefore|moreover|furthermore|consequently|nevertheless)\s*,", raw, flags=re.I
    )

    return {
        "task_type": task_type,
        "word_count": word_count,
        "min_word_requirement": min_words,
        "under_length": word_count < min_words,
        "paragraph_count": len(paragraphs),
        "paragraph_word_counts": [len(re.findall(r"[a-z']+", p.lower())) for p in paragraphs],
        "is_non_connected_prose": is_non_connected,
        "sentence_count": len(sentences),
        "avg_sentence_length": round(word_count / len(sentences), 1) if sentences else 0.0,
        "cohesion_audit": {
            "bolton_linker_count": len(linker_hits),
            "front_loaded_linker_count": front_loaded_count,
            "front_loaded_linker_ratio": round(front_loaded_count / len(sentences), 2) if sentences else 0.0,
            "hits": linker_hits[:12],
        },
        "lexical_audit": {
            "mtld_diversity": compute_mtld(tokens),
            "copied_prompt_5grams": copied_5grams,
            "boilerplate_hits": boilerplate_hits,
            "spoken_register_drift_count": len(spoken_hits),
            "spoken_register_examples": list(dict.fromkeys(spoken_hits))[:8],
        },
        "syntactic_compression_proxy": {
            "nominalization_per_100w": round((nominalizations / word_count) * 100, 2) if word_count else 0.0,
            "prepositional_density_per_100w": round((prepositions / word_count) * 100, 2) if word_count else 0.0,
            "clausal_subordinator_per_100w": round((clausal_markers / word_count) * 100, 2) if word_count else 0.0,
            "comma_splice_risk_count": len(comma_splices),
        },
    }


def apply_writing_band_gates(
    raw_scores: Dict[str, Any],
    telemetry: Dict[str, Any],
    flags: Optional[Dict[str, Any]] = None,
    task_type: str = "task2",
) -> Dict[str, Any]:
    flags = flags or {}
    task_key = "TA" if task_type == "task1" else "TR"
    task_score = _clamp_band(raw_scores.get(task_key) or raw_scores.get("TR") or raw_scores.get("TA"))
    cc = _clamp_band(raw_scores.get("CC"))
    lr = _clamp_band(raw_scores.get("LR"))
    gra = _clamp_band(raw_scores.get("GRA"))
    gates_applied: List[str] = []

    if telemetry.get("is_non_connected_prose") and task_score > 4:
        task_score = 4
        gates_applied.append(f"{task_key}_NON_CONNECTED_PROSE_CAP: Bullet/list format caps {task_key} at 4")

    if task_type == "task1":
        if (flags.get("missingOverview") or flags.get("mechanicalCellListing")) and task_score > 5:
            task_score = 5
            gates_applied.append("TA_OVERVIEW_OR_MECHANICAL_CAP: Missing clear overview or mechanical listing caps TA at 5")
    else:
        if flags.get("unansweredPromptPart") and task_score > 5:
            task_score = 5
            gates_applied.append("TR_UNANSWERED_SUBPART_CAP: Unanswered prompt sub-part caps TR at 5")
        elif flags.get("partialPromptCoverage") and task_score > 6:
            task_score = 6
            gates_applied.append("TR_PARTIAL_COVERAGE_CAP: Uneven/partial prompt coverage caps TR at 6")

    if flags.get("heavyMemorizedTemplate") and lr > 4:
        lr = 4
        gates_applied.append("LR_MEMORIZED_TEMPLATE_CAP: Heavy reliance on memorized templates caps LR at 4")

    front_ratio = float((telemetry.get("cohesion_audit") or {}).get("front_loaded_linker_ratio") or 0.0)
    if front_ratio >= 0.35 and flags.get("mechanicalCohesion") and cc > 6:
        cc = 6
        gates_applied.append("CC_MECHANICAL_LINKER_CAP: Heavy front-loaded linker overuse caps CC at 6")

    if gra >= 8 and flags.get("hasSystematicGraErrors"):
        gra = 7
        gates_applied.append("GRA_SYSTEMATIC_ERROR_CAP: Persistent systematic grammatical errors cap GRA at 7")

    rounded = round_ielts_writing(task_score, cc, lr, gra)
    return {
        "criteria": {task_key: task_score, "CC": cc, "LR": lr, "GRA": gra},
        "raw_average": rounded["raw_average"],
        "overall_band": rounded["overall_band"],
        "borderline_flag": rounded["borderline_flag"],
        "gates_applied": gates_applied,
    }


# ============================================================================
# GEMINI MULTIMODAL CALLERS (WITH THINKING LEVEL & CACHE LOGGING)
# ============================================================================

def _normalize_audio_mime(raw_mime: str) -> str:
    m = (raw_mime or "").split(";")[0].strip().lower()
    if m in ("audio/mpeg", "audio/mp3"):
        return "audio/mp3"
    if m in ("audio/wav", "audio/x-wav", "audio/wave"):
        return "audio/wav"
    if m in ("audio/mp4", "audio/x-m4a", "audio/m4a"):
        return "audio/mp4"
    if m == "audio/ogg":
        return "audio/ogg"
    return "audio/webm"


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    txt = (raw_text or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt, flags=re.IGNORECASE)
        txt = re.sub(r"\s*```$", "", txt)
    try:
        return json.loads(txt)
    except json.JSONDecodeError:
        start = txt.find("{")
        end = txt.rfind("}")
        if start != -1 and end > start:
            return json.loads(txt[start : end + 1])
        raise


def _convert_bytes_to_light_mp3(audio_bytes: bytes) -> Optional[bytes]:
    in_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".input")
    out_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".mp3")
    in_tmp.write(audio_bytes)
    in_tmp.close()
    out_tmp.close()
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", in_tmp.name, "-ac", "1", "-ar", "16000", "-b:a", "64k", out_tmp.name],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=45,
        )
        with open(out_tmp.name, "rb") as fh:
            return fh.read()
    except Exception:
        return None
    finally:
        for p in (in_tmp.name, out_tmp.name):
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


def call_gemini_json(
    prompt: str,
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    models: Optional[List[str]] = None,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY in Modal secret 'mandy-gemini-secret'.")

    parts: List[Dict[str, Any]] = []
    audio_attached = False
    audio_note: Optional[str] = None
    if audio_bytes:
        if len(audio_bytes) > MAX_INLINE_AUDIO_BYTES:
            audio_note = f"Audio skipped ({len(audio_bytes) / (1024 * 1024):.1f} MB > 15 MB limit)."
        else:
            parts.append({"inlineData": {"mimeType": _normalize_audio_mime(audio_mime), "data": base64.b64encode(audio_bytes).decode("ascii")}})
            audio_attached = True
    parts.append({"text": prompt})

    model_list = models or GEMINI_EXAMINER_MODELS
    last_err = "Could not reach Gemini API."

    def _run_attempt(attempt_parts: List[Dict[str, Any]], timeout_sec: float) -> Tuple[Optional[str], Optional[Dict[str, Any]], str]:
        err_msg = "Could not reach Gemini API."
        with httpx.Client(timeout=timeout_sec) as client:
            for i, model in enumerate(model_list):
                if i > 0:
                    time.sleep(1.5)
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
                gen_cfg: Dict[str, Any] = {
                    "temperature": _default_temperature_for_model(model),
                    "responseMimeType": "application/json",
                }
                try:
                    res = client.post(url, json={"contents": [{"role": "user", "parts": attempt_parts}], "generationConfig": gen_cfg})
                    if res.status_code != 200:
                        err_msg = f"Gemini API ({model}) returned {res.status_code}: {res.text[:220]}"
                        continue
                    data = res.json()
                    raw_text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text")
                    if not raw_text:
                        err_msg = f"Empty response from {model}"
                        continue
                    return model, json.loads(raw_text), ""
                except Exception as exc:
                    err_msg = f"Gemini API ({model}) error: {exc}"
        return None, None, err_msg

    m_used, parsed, last_err = _run_attempt(parts, 36.0 if audio_attached else 28.0)
    if m_used and parsed is not None:
        return m_used, parsed, audio_attached, audio_note

    if audio_attached:
        m_used2, parsed2, last_err2 = _run_attempt([{"text": prompt}], 25.0)
        if m_used2 and parsed2 is not None:
            return m_used2, parsed2, False, f"Gemini audio queue overloaded ({last_err[:90]}) - fell back to telemetry."
        last_err = f"{last_err} | Text fallback: {last_err2}"
    raise RuntimeError(last_err)


def call_openrouter_json(
    prompt: str,
    model_id: str = DEFAULT_OPENROUTER_EXAMINER_MODEL,
    audio_bytes: Optional[bytes] = None,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    api_key = (os.getenv("OPENROUTER_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("Missing OPENROUTER_API_KEY in Modal secret 'mandy-openrouter-secret'.")

    supports_audio = any(model_id.startswith(p) for p in OPENROUTER_AUDIO_CAPABLE_PREFIXES)
    audio_attached = False
    audio_note: Optional[str] = None
    content_parts: List[Dict[str, Any]] = []
    mp3_bytes: Optional[bytes] = None

    if audio_bytes:
        if not supports_audio:
            audio_note = f"{model_id} is text-only - graded from telemetry."
        else:
            mp3_bytes = _convert_bytes_to_light_mp3(audio_bytes)
            if mp3_bytes and len(mp3_bytes) <= MAX_INLINE_AUDIO_BYTES:
                content_parts.append({"type": "input_audio", "input_audio": {"data": base64.b64encode(mp3_bytes).decode("ascii"), "format": "mp3"}})
                audio_attached = True
            else:
                audio_note = "Audio could not be compressed under 15 MB - graded from telemetry."
    content_parts.append({"type": "text", "text": prompt})

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://mandy-ielts-2027.app",
        "X-Title": "Mandy 2027 IELTS Examiner",
    }

    def _post_openrouter(target_model: str, msg_content: Any, timeout_sec: float, service_tier: Optional[str] = None) -> Tuple[Optional[Dict[str, Any]], str]:
        payload: Dict[str, Any] = {
            "model": target_model,
            "temperature": _default_temperature_for_model(target_model),
            "messages": [{"role": "user", "content": msg_content}],
        }
        if service_tier:
            payload["service_tier"] = service_tier
        if not target_model.startswith("anthropic/"):
            payload["response_format"] = {"type": "json_object"}
        try:
            with httpx.Client(timeout=timeout_sec) as client:
                res = client.post("https://openrouter.ai/api/v1/chat/completions", headers=headers, json=payload)
            if res.status_code != 200:
                return None, f"OpenRouter ({target_model}) returned {res.status_code}: {res.text[:240]}"
            data = res.json()
            raw_text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
            if not raw_text:
                return None, f"OpenRouter ({target_model}) returned empty content."
            return _extract_json_object(raw_text), ""
        except Exception as exc:
            return None, f"OpenRouter ({target_model}) error: {exc}"

    actual_model = model_id[:-5] if model_id.endswith(":flex") else model_id
    req_tier = "flex" if model_id.endswith(":flex") else None

    def _looks_like_silent_audio_drop(obj: Dict[str, Any]) -> bool:
        blob_txt = json.dumps(obj.get("criterion_evidence") or obj.get("criterion_rationale") or "")
        return bool(re.search(r"\bno\s+(?:raw\s+)?audio\b|\bwithout\s+(?:raw\s+)?audio\b|\baudio\s+(?:file\s+)?is\s+not\s+attached\b", blob_txt, re.I))

    mp3_size_bytes = len(mp3_bytes) if (audio_attached and mp3_bytes) else 0
    if audio_attached and mp3_size_bytes > 0:
        audio_note = f"Attached {round(mp3_size_bytes / 1024)} KB MP3 audio."

    parsed, err = _post_openrouter(actual_model, content_parts if audio_attached else prompt, 110.0 if audio_attached else 45.0, service_tier=req_tier)
    if audio_attached and _looks_like_silent_audio_drop(parsed) and req_tier != "flex":
        std_model = model_id.split(":")[0]
        parsed_retry, err_retry = _post_openrouter(std_model, content_parts, 110.0, service_tier=None)
        if parsed_retry is not None and not _looks_like_silent_audio_drop(parsed_retry):
            return f"openrouter:{std_model}", parsed_retry, True, "Silent audio drop detected - auto-retried Standard."
        return f"openrouter:{model_id}", parsed_retry or parsed, False, f"WARNING: Audio stripped ({err_retry[:60]})."
    if parsed is not None:
        if audio_attached and _looks_like_silent_audio_drop(parsed):
            return f"openrouter:{model_id}", parsed, False, "WARNING: Audio stripped on flex tier (no Standard fallback)."
        return f"openrouter:{model_id}", parsed, audio_attached, audio_note

    if model_id.endswith(":floor") and req_tier != "flex":
        std_model = model_id.split(":")[0]
        parsed_std, err_std = _post_openrouter(std_model, content_parts if audio_attached else prompt, 110.0 if audio_attached else 45.0, service_tier=None)
        if parsed_std is not None:
            return f"openrouter:{std_model}", parsed_std, audio_attached, (audio_note + " | " if audio_note else "") + "Floor busy - fell back to Standard."
        err = f"{err} | Standard retry: {err_std}"

    if audio_attached:
        parsed2, err2 = _post_openrouter(actual_model, prompt, 45.0, service_tier=req_tier)
        if parsed2 is not None:
            return f"openrouter:{model_id}", parsed2, False, f"OpenRouter audio fallback ({err[:90]}) - graded from telemetry."
        err = f"{err} | Text retry: {err2}"
    raise RuntimeError(err)


def call_aistudio_json(
    prompt: str,
    model_id: str = "gemini-3.8-flash",
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    use_paid_key: bool = True,
    thinking_level: Optional[str] = None,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    if use_paid_key:
        api_key = (os.getenv("GEMINI_PAID_API_KEY") or "").strip()
        if not api_key:
            raise RuntimeError("Missing GEMINI_PAID_API_KEY in Modal secret 'mandy-gemini-secret'.")
        tier_tag = "aistudio-paid"
    else:
        api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
        if not api_key:
            raise RuntimeError("Missing GEMINI_API_KEY in Modal secret 'mandy-gemini-secret'.")
        tier_tag = "aistudio-free"

    parts: List[Dict[str, Any]] = []
    audio_attached = False
    audio_note: Optional[str] = None
    if audio_bytes and len(audio_bytes) >= 1024:
        mp3_bytes = _convert_bytes_to_light_mp3(audio_bytes)
        if mp3_bytes and 1024 <= len(mp3_bytes) <= MAX_INLINE_AUDIO_BYTES:
            parts.append({"inlineData": {"mimeType": "audio/mpeg", "data": base64.b64encode(mp3_bytes).decode("ascii")}})
            audio_attached = True
            audio_note = f"Google AI Studio ({tier_tag}) attached {round(len(mp3_bytes) / 1024)} KB MP3 audio."
        elif 1024 <= len(audio_bytes) <= MAX_INLINE_AUDIO_BYTES:
            parts.append({"inlineData": {"mimeType": _normalize_audio_mime(audio_mime), "data": base64.b64encode(audio_bytes).decode("ascii")}})
            audio_attached = True
            audio_note = f"Google AI Studio ({tier_tag}) attached {round(len(audio_bytes) / 1024)} KB raw audio."
        else:
            audio_note = "Audio exceeded 15 MB limit or failed encoding - graded from telemetry."
    elif audio_bytes:
        audio_note = f"Audio blob too small ({len(audio_bytes)} bytes) - graded from telemetry."
    parts.append({"text": prompt})

    actual_model = model_id.strip() or "gemini-helium"
    use_flex = actual_model.endswith(":flex")
    if use_flex:
        actual_model = actual_model[:-5]

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{actual_model}:generateContent?key={api_key}"

    def _looks_like_aistudio_audio_drop(obj: Dict[str, Any]) -> bool:
        blob_txt = json.dumps({"ev": obj.get("criterion_evidence") or obj.get("criterion_rationale") or "", "flags": obj.get("teacher_review_flags") or []})
        return bool(re.search(r"\bno\s+(?:raw\s+)?audio\b|\bwithout\s+(?:raw\s+)?audio\b|\b(?:raw\s+)?audio\s+(?:file\s+)?is\s+(?:not\s+attached|unavailable)\b", blob_txt, re.I))

    def _post_aistudio(req_parts: List[Dict[str, Any]]) -> Tuple[Optional[Dict[str, Any]], Dict[str, int], str]:
        gen_cfg: Dict[str, Any] = {
            "temperature": _default_temperature_for_model(actual_model),
            "responseMimeType": "application/json",
        }
        if thinking_level:
            gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_level.upper()}
        payload: Dict[str, Any] = {
            "contents": [{"role": "user", "parts": req_parts}],
            "generationConfig": gen_cfg,
        }
        if use_flex:
            payload["service_tier"] = "flex"
        # Live student Standard calls use a strict 60s timeout; offline batch :flex keeps 300s budget.
        req_timeout = 300.0 if use_flex else 60.0
        err_msg = f"Google AI Studio ({tier_tag}:{model_id}) failed."
        for attempt in range(3):
            try:
                with httpx.Client(timeout=req_timeout) as client:
                    res = client.post(url, json=payload)
                if res.status_code in (429, 503) and attempt < 2:
                    time.sleep(3.0 * (attempt + 1))
                    continue
                if res.status_code != 200:
                    return None, {}, f"Google AI Studio ({tier_tag}:{model_id}) HTTP {res.status_code}: {res.text[:800]}"
                data = res.json()
                um = data.get("usageMetadata") or {}
                usage_stats = {
                    "in": int(um.get("promptTokenCount") or 0),
                    "out": int(um.get("candidatesTokenCount") or 0),
                    "think": int(um.get("thoughtsTokenCount") or 0),
                    "cached": int(um.get("cachedContentTokenCount") or 0),
                }
                cands = data.get("candidates") or []
                raw_text = "".join(str(p.get("text") or "") for p in ((cands[0].get("content") or {}).get("parts") or [])) if cands else ""
                if not raw_text:
                    return None, usage_stats, f"Google AI Studio ({tier_tag}:{model_id}) returned empty content."
                return _extract_json_object(raw_text), usage_stats, ""
            except Exception as exc:
                err_msg = f"Google AI Studio ({tier_tag}:{model_id}) error: {exc}"
                if attempt < 2:
                    time.sleep(2.0)
        return None, {}, err_msg

    parsed_obj, usage_stats, last_err = _post_aistudio(parts)
    if parsed_obj is None:
        raise RuntimeError(last_err)

    def _fmt_tier(u: Dict[str, int]) -> str:
        tl = thinking_level.upper() if thinking_level else "DEFAULT"
        return (
            f" [{'service_tier=flex' if use_flex else 'standard'}"
            f"|think_lvl={tl}|in={u.get('in', 0)}|out={u.get('out', 0)}|think={u.get('think', 0)}|cached_tokens={u.get('cached', 0)}]"
        )

    suffix = ":flex" if use_flex else ""
    tier_confirm = _fmt_tier(usage_stats)

    if audio_attached and _looks_like_aistudio_audio_drop(parsed_obj):
        retry_parts = list(parts[:-1]) + [
            {"text": "CRITICAL: The candidate's MP3 audio IS attached in the inlineData part above. Listen directly to that audio.\n\n" + prompt}
        ]
        parsed_retry, usage_stats2, _ = _post_aistudio(retry_parts)
        if parsed_retry is not None and not _looks_like_aistudio_audio_drop(parsed_retry):
            return f"{tier_tag}:{actual_model}{suffix}", parsed_retry, True, f"{audio_note or ''} [retried audio-drop]{_fmt_tier(usage_stats2)}".strip()
        return f"{tier_tag}:{actual_model}{suffix}", parsed_obj, False, f"{audio_note or ''} [WARNING: model ignored audio]{tier_confirm}".strip()

    return f"{tier_tag}:{actual_model}{suffix}", parsed_obj, audio_attached, f"{audio_note or ''}{tier_confirm}".strip()


def call_examiner_llm(
    prompt: str,
    llm_model: Optional[str] = None,
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    fast_mode: bool = False,
    thinking_level: Optional[str] = None,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    has_or = bool((os.getenv("OPENROUTER_API_KEY") or "").strip())
    chosen = (llm_model or "").strip()
    t_level = thinking_level or ("LOW" if fast_mode else None)

    if chosen.startswith("aistudio-paid:"):
        return call_aistudio_json(prompt, model_id=chosen[len("aistudio-paid:"):].strip() or "gemini-3.8-flash", audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=True, thinking_level=t_level)
    if chosen.startswith("aistudio-free:"):
        return call_aistudio_json(prompt, model_id=chosen[len("aistudio-free:"):].strip() or "gemini-3.8-flash", audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=False, thinking_level=t_level)
    if chosen.startswith("aistudio:"):
        has_paid = bool((os.getenv("GEMINI_PAID_API_KEY") or "").strip())
        return call_aistudio_json(prompt, model_id=chosen[len("aistudio:"):].strip() or "gemini-3.8-flash", audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=has_paid, thinking_level=t_level)
    if has_or and chosen != "direct_gemini":
        return call_openrouter_json(prompt, model_id=(DEFAULT_OPENROUTER_EXAMINER_MODEL if (not chosen or chosen == "auto") else chosen), audio_bytes=audio_bytes)
    return call_gemini_json(prompt, audio_bytes=audio_bytes, audio_mime=audio_mime, models=GEMINI_FAST_MODELS if fast_mode else GEMINI_EXAMINER_MODELS)


_META_ADVICE_RE = re.compile(r"^(?:vary|avoid|use more|try to|consider|add more|make sure|remember to|focus on|improve|reduce)\b", re.I)
_IPA_SLASH_RE = re.compile(r"/[^/\n]{1,32}/")
_BENCHMARK_PREFIX_RE = re.compile(
    r"^\s*\[(?:batch\s*benchmark|benchmark|clip|file|test\s*file|audio)\s*:[^\]]*\]\s*",
    re.IGNORECASE,
)
_AUDIO_FILENAME_RE = re.compile(r"\b[^\s\[\]()\"']+\.(?:mp3|wav|m4a|webm|ogg|flac|mp4)\b", re.IGNORECASE)

_BLOCKED_TELEMETRY_KEYS = {
    "word_heatmap", "spacy_lexical", "rapid_speech_rhythm_collapse_proxy",
    "stress_timing_ratio", "npvi_v", "varco_v",
    # Demographic, identity, and ground-truth keys must NEVER leak to Gemini (arXiv:2606.15325)
    "l1", "l1_group", "native_language", "nationality", "country",
    "speaker_id", "speaker_name", "student_name", "candidate_name", "name",
    "gender", "sex", "age", "clip_id", "filename", "file_name", "audio_path",
    "official_band_label", "human_pron_band", "human_acc_0_100", "ground_truth",
}


def _norm_span(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9'\s]", " ", (text or "").lower())).strip()


def _alnum_span(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", "", (text or "").lower()).strip()


def _strip_parentheticals(text: str) -> str:
    return re.sub(r"\s*\([^)]*\)", "", (text or "")).strip()


def _sanitize_question_for_examiner(question: str, part: str = "part2") -> str:
    """Strip benchmark wrappers and raw audio filenames so L1/name/gender/band labels never reach Gemini."""
    q = (question or "").strip()
    q = _BENCHMARK_PREFIX_RE.sub("", q).strip()
    q = _AUDIO_FILENAME_RE.sub("", q).strip()
    q = re.sub(r"\s{2,}", " ", q).strip(" -:|")
    if not q:
        part_label = (part or "part2").strip().upper()
        return f"Official IELTS {part_label} Speaking Recording"
    return q


def _find_transcript_match(quote: str, transcript: str) -> Optional[str]:
    if not quote or not transcript:
        return None
    q_clean = _strip_parentheticals(quote).strip(' "\'')
    if not q_clean:
        return None
    pos = transcript.lower().find(q_clean.lower())
    if pos != -1:
        return transcript[pos : pos + len(q_clean)]
    q_tokens = [t for t in _norm_span(q_clean).split() if t not in ("uh", "um", "er")]
    if len(q_tokens) < 2:
        return None
    pattern = r"\b" + r"[\s,;:.!?'-]+".join(re.escape(tok) for tok in q_tokens) + r"\b"
    m = re.search(pattern, transcript, flags=re.I)
    return m.group(0) if m else None


def _validate_and_clean_mistakes(
    mistakes: List[Dict[str, Any]],
    transcript: str,
    overall_band: float,
    rationale_map: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    if not isinstance(mistakes, list):
        return []
    seen: Dict[str, Dict[str, Any]] = {}
    for raw in mistakes:
        if not isinstance(raw, dict):
            continue
        quote = _strip_parentheticals(str(raw.get("quote") or ""))
        correction = str(raw.get("correction") or "").strip()
        why_txt = str(raw.get("why") or "").strip()
        if not quote:
            continue
        nq, nc = _norm_span(quote), _norm_span(correction)
        qa, ca = _alnum_span(quote), _alnum_span(correction)
        is_pron_item = str(raw.get("criterion") or "").strip().upper() == "P"
        if not nq:
            continue
        if is_pron_item:
            # Never emit identical quote == correction cards on Pronunciation items.
            # Require a distinct phonetic/delivery target; synthesize from `why` if Gemini echoed bare spelling.
            if not correction or (qa and ca == qa):
                ipa_hits = _IPA_SLASH_RE.findall(why_txt)
                if ipa_hits:
                    correction = f"Target {ipa_hits[0]} in '{quote}'"
                elif len(why_txt.split()) >= 4:
                    cue = re.split(r"[.;!?]", why_txt)[0].strip()[:70].rstrip(" ,;:-")
                    correction = f"Articulate '{quote}': {cue}"
                else:
                    continue
        else:
            if (nc and nq == nc) or (correction and _META_ADVICE_RE.match(correction)):
                continue
        sev = int(raw.get("severity_rank") or 5)
        crit_upper = str(raw.get("criterion") or "").strip().upper()
        raw_tier = str(raw.get("impact_tier") or "").strip().lower()
        if raw_tier not in ("band_limiting", "coaching_polish"):
            raw_tier = "coaching_polish" if (crit_upper == "GRA" and sev <= 5) else "band_limiting"
        if raw_tier == "coaching_polish" and sev > 5:
            sev = 5
        if overall_band >= 8.5 and (sev < 6 or raw_tier == "coaching_polish"):
            continue
        item = dict(raw)
        item["quote"] = quote
        item["correction"] = correction
        item["severity_rank"] = sev
        item["impact_tier"] = raw_tier
        matched_tr = _find_transcript_match(quote, transcript)
        item["transcript_quote"] = matched_tr
        item["audio_heard_quote"] = None if matched_tr else quote
        prev = seen.get(nq)
        if prev is None or int(prev.get("severity_rank") or 0) < sev:
            seen[nq] = item
    cleaned = sorted(seen.values(), key=lambda m: int(m.get("severity_rank") or 0), reverse=True)
    return _apply_top_band_mistake_cap(cleaned, overall_band, rationale_map)


def _apply_top_band_mistake_cap(
    mistakes: List[Dict[str, Any]],
    overall_band: float,
    rationale_map: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    if overall_band < 8.5:
        return mistakes
    filtered = [
        m for m in mistakes
        if int(m.get("severity_rank") or 0) >= 6
        and str(m.get("impact_tier") or "band_limiting").strip().lower() != "coaching_polish"
    ]
    rat_blob = " ".join(str(v or "") for v in (rationale_map or {}).values()).lower()
    if re.search(r"\b(error[- ]free|no errors|zero errors|virtually no slips)\b", rat_blob):
        return [m for m in filtered if int(m.get("severity_rank") or 0) >= 8][:1]
    return filtered[:2]


_BASIC_STOPWORDS = {
    "i", "me", "my", "you", "your", "he", "him", "his", "she", "her", "it", "its", "we", "us", "our", "they", "them", "their",
    "a", "an", "the", "and", "or", "but", "so", "because", "if", "when", "while", "that", "which", "who", "in", "on", "at", "to",
    "for", "of", "with", "from", "by", "about", "as", "is", "am", "are", "was", "were", "be", "been", "being", "have", "has", "had",
    "do", "does", "did", "will", "would", "can", "could", "should", "may", "might", "this", "these", "those", "there", "here",
    "uh", "um", "er", "ah", "yeah", "yes", "no", "ok", "okay", "like", "just", "very", "really", "also", "too", "not",
}


def _synthesize_fallback_text_telemetry(transcript: str, telemetry: Dict[str, Any]) -> Dict[str, Any]:
    raw_txt = (transcript or "").strip()
    spacy_lex = telemetry.get("spacy_lexical") if isinstance(telemetry.get("spacy_lexical"), dict) else {}
    propn = list(spacy_lex.get("proper_nouns") or [])[:30]
    lemmas = spacy_lex.get("lemmas") or []
    if lemmas:
        content_types = len({str(x.get("lemma") or "").lower() for x in lemmas if isinstance(x, dict) and not x.get("is_stop") and x.get("lemma")})
    else:
        toks = re.findall(r"[a-z']+", raw_txt.lower())
        content_types = len({t for t in toks if len(t) >= 3 and t not in _BASIC_STOPWORDS})
    # Estimate finite clauses from punctuation boundaries + subordinating/coordinating clause markers
    clause_splits = [c.strip() for c in re.split(r"[.!?]+|\b(?:because|although|though|while|whereas|if|when|which|that|who|but|and|so)\b", raw_txt, flags=re.I) if len(c.strip().split()) >= 3]
    est_clauses = max(len(clause_splits), 1 if len(raw_txt.split()) >= 4 else 0)
    non_ascii = [w for w in raw_txt.split() if any(ord(ch) > 127 for ch in w)]
    return {
        "lexical_profile": {
            "content_word_types": content_types,
            "proper_nouns_excluded": propn,
        },
        "fluency_text_signals": {
            "estimated_clause_count": est_clauses,
        },
        "l1_code_switching": {
            "non_ascii_token_count": len(non_ascii),
            "examples": non_ascii[:10],
        },
    }


def _prepare_speaking_telemetry_for_gemini(
    telemetry: Dict[str, Any],
    part: str,
    transcript: str = "",
) -> Tuple[Dict[str, Any], float]:
    compact_telemetry = {
        k: v for k, v in (telemetry or {}).items()
        if str(k).lower() not in _BLOCKED_TELEMETRY_KEYS
    }
    # Preserve or extract compact low_conf_asr_words (asr_prob < 0.55) before word_heatmap is stripped
    low_conf_words = compact_telemetry.get("low_conf_asr_words")
    if not isinstance(low_conf_words, list):
        wh_raw = (telemetry or {}).get("word_heatmap")
        if isinstance(wh_raw, list):
            extracted_lc = []
            for w in wh_raw:
                if not isinstance(w, dict):
                    continue
                prob = w.get("asr_prob")
                if prob is not None:
                    try:
                        pf = float(prob)
                        if pf < 0.55:
                            extracted_lc.append({"word": str(w.get("word") or ""), "prob": round(pf, 2)})
                    except (TypeError, ValueError):
                        pass
            if extracted_lc:
                compact_telemetry["low_conf_asr_words"] = extracted_lc[:25]
    if isinstance(compact_telemetry.get("fluency_metrics"), dict):
        compact_telemetry["fluency_metrics"] = {k: v for k, v in compact_telemetry["fluency_metrics"].items() if k != "mid_clause_pause_ratio"}
    if isinstance(compact_telemetry.get("pitch_telemetry"), dict):
        compact_telemetry["pitch_telemetry"] = {k: v for k, v in compact_telemetry["pitch_telemetry"].items() if k != "tone_unit_endings"}
    raw_cal_acc = (
        (telemetry or {}).get("azure_raw_averages", {}).get("accuracy")
        if isinstance((telemetry or {}).get("azure_raw_averages"), dict)
        else None
    )
    if isinstance(compact_telemetry.get("azure_raw_averages"), dict):
        # P0 #3: Strip GPU band/score anchors so Gemini judges audio without numeric anchoring bias.
        compact_telemetry["azure_raw_averages"] = {
            k: v for k, v in compact_telemetry["azure_raw_averages"].items()
            if k not in ("prosody", "raw_word_accuracy", "accuracy")
        }
    if isinstance(compact_telemetry.get("calibration_features"), dict):
        compact_telemetry["calibration_features"] = {
            k: v for k, v in compact_telemetry["calibration_features"].items()
            if k not in ("raw_word_accuracy", "calibrated_pron_acc_0_100", "calibrated_pron_band", "calibration_status")
        }
    tt = compact_telemetry.get("text_telemetry")
    if isinstance(tt, dict) and isinstance(tt.get("lexical_profile"), dict):
        tt_clean = dict(tt)
        tt_clean["lexical_profile"] = {k: v for k, v in tt["lexical_profile"].items() if k not in ("k1_pct", "k2_pct", "awl_pct", "off_list_pct")}
        compact_telemetry["text_telemetry"] = tt_clean
    elif transcript or (telemetry or {}).get("spacy_lexical"):
        compact_telemetry["text_telemetry"] = _synthesize_fallback_text_telemetry(transcript, telemetry or {})
    compact_telemetry["part"] = part

    dur_val = float(compact_telemetry.get("duration_sec") or (compact_telemetry.get("fluency_metrics") or {}).get("duration_sec") or 0.0)
    if 0.0 < dur_val < 75.0:
        compact_telemetry["short_clip"] = True
        compact_telemetry["short_clip_note"] = (
            "Short clip (<75s): AR/SR naturally runs higher without interviewer turns, and a short sample window "
            "limits how many complex GRA structures or rare LR items can naturally appear; evaluate GRA/LR proportionally to speech volume."
        )

    # Aligned v2.1 HFL confidence policy (never flags clean Band 9 or fast clear speech!)
    pla = compact_telemetry.get("phonetic_load_analysis")
    if isinstance(pla, dict):
        fm_ar = float((compact_telemetry.get("fluency_metrics") or {}).get("AR_syll_per_min") or 0.0)
        snr_raw = compact_telemetry.get("snr_db")
        qa_st = ((telemetry or {}).get("audio_qa") or {}).get("status")
        is_low_conf, conf_reason = evaluate_hfl_confidence(
            pla,
            ar_syll_per_min=fm_ar,
            snr_db=float(snr_raw) if snr_raw is not None else None,
            audio_qa_status=qa_st,
        )
        pla_clean = dict(pla)
        pla_clean["hfl_low_confidence"] = is_low_conf
        pla_clean["hfl_confidence_reason"] = conf_reason
        if is_low_conf:
            pla_clean["top_hfl_errors"] = []
            pla_clean["hfl_error_count"] = None
            pla_clean["hfl_error_rate"] = None
            pla_clean["hfl_note"] = f"HFL gated ({conf_reason}) - rely on direct audio listening for Pronunciation."
            if isinstance(compact_telemetry.get("calibration_features"), dict):
                cal_clean = dict(compact_telemetry["calibration_features"])
                cal_clean["hfl_error_rate"] = None
                compact_telemetry["calibration_features"] = cal_clean
        elif fm_ar > 300.0:
            pla_clean["fast_speech_gop_caveat"] = (
                f"Rapid spontaneous speech (AR={round(fm_ar, 1)} syll/min > 300): forced-aligned GOP may over-flag "
                "normal connected-speech reductions and ASR may miss reduced -s/-ed/article morphemes; verify Pronunciation and GRA directly from audio."
            )
        # Strict AND trigger (clean audio + raw calibrated acc < 48 + hfl >= 20%):
        # mandatory Band 3-4 listener-strain audit phrased in diagnostic cues only (no numeric score anchor).
        hfl_rate_val = pla_clean.get("hfl_error_rate")
        if (
            not is_low_conf
            and snr_raw is not None
            and float(snr_raw) >= 18.0
            and raw_cal_acc is not None
            and float(raw_cal_acc) < 48.0
            and hfl_rate_val is not None
            and float(hfl_rate_val) >= 0.20
        ):
            pla_clean["band_3_4_listener_strain_audit"] = (
                "CLEAN-AUDIO SEVERE HFL SIGNAL (mandatory listener-strain audit, not a hard cap): "
                f"SNR={round(float(snr_raw), 1)} dB (>= 18), hfl_low_confidence=false, "
                f"hfl_error_rate={round(float(hfl_rate_val) * 100, 1)}% (>= 20%) with low phoneme-clarity margin. "
                "Audit raw audio strictly for Band 3-4 listener strain and HFL consonant/vowel breakdown before considering Band 5+. "
                "Only award Band 5+ if direct listening genuinely confirms sustained Band 5 intelligibility with low listener strain."
            )
        compact_telemetry["phonetic_load_analysis"] = pla_clean

    return compact_telemetry, dur_val


def _evaluate_speaking_quality_gate(
    *,
    telemetry: Dict[str, Any],
    compact_telemetry: Dict[str, Any],
    part: str,
    transcript: str,
    dur_val: float,
    audited: Dict[str, Any],
    audio_bytes: Optional[bytes],
    audio_attached: bool,
) -> Dict[str, Any]:
    gate_reasons: List[str] = []
    dsp_warnings: List[str] = []
    if audio_bytes and len(audio_bytes) >= 1024 and not audio_attached:
        gate_reasons.append("AUDIO_DROP")
    snr_val = compact_telemetry.get("snr_db")
    if snr_val is not None:
        try:
            snr_f = float(snr_val)
            if math.isfinite(snr_f) and snr_f < 15.0:
                gate_reasons.append("LOW_SNR")
        except (TypeError, ValueError):
            pass
    if ((telemetry or {}).get("audio_qa") or {}).get("status") == "FAIL":
        gate_reasons.append("AUDIO_QA_FAIL")
    tr_words = len((transcript or "").strip().split())
    if (dur_val >= 5.0 and tr_words < 3) or (dur_val >= 25.0 and (tr_words / (dur_val / 60.0)) < 15.0):
        gate_reasons.append("EMPTY_TRANSCRIPT")
    crit_map = audited.get("criteria") or {}
    if not all(float(crit_map.get(c) or 0) > 0 for c in ("FC", "LR", "GRA", "P")) or float(audited.get("overall_band") or 0) <= 0:
        gate_reasons.append("INVALID_SCHEMA")

    pla_out = compact_telemetry.get("phonetic_load_analysis")
    if isinstance(pla_out, dict) and pla_out.get("hfl_low_confidence"):
        dsp_warnings.append(f"HFL_LOW_CONFIDENCE:{pla_out.get('hfl_confidence_reason')}")
    fm_cur = compact_telemetry.get("fluency_metrics") or {}
    if dur_val > 20.0 and int(fm_cur.get("silent_pauses") or 0) == 0:
        dsp_warnings.append("ZERO_PAUSES_LONG_CLIP")
    if (telemetry or {}).get("part") and str((telemetry or {}).get("part")) != str(part):
        dsp_warnings.append(f"PART_MISMATCH:{telemetry.get('part')}!={part}")

    return {
        "status": "HOLD_FOR_REVIEW" if gate_reasons else "PASS",
        "reasons": gate_reasons,
        "warnings": dsp_warnings,
        "student_message": (
            "Your recording is under a quick quality check with your teacher so we can make sure your score is accurate. "
            "We'll notify you shortly, or give you a free retake if the audio didn't come through cleanly."
            if gate_reasons else "Quality check passed."
        ),
    }


def _build_speaking_response(
    *,
    model_used: str,
    audio_attached: bool,
    audio_note: Optional[str],
    quality_gate: Dict[str, Any],
    audited: Dict[str, Any],
    rationale: Dict[str, str],
    teacher_review_flags: List[Dict[str, Any]],
    mistakes: List[Dict[str, Any]],
    upgraded_model_snippet: str,
    raw_gemini_output: Dict[str, Any],
    compact_telemetry: Dict[str, Any],
) -> Dict[str, Any]:
    # P0 #2: Server-side redaction whenever HOLD_FOR_REVIEW fires so unverified scores can never leak to students.
    if quality_gate.get("status") == "HOLD_FOR_REVIEW":
        return {
            "modelUsed": model_used,
            "audioAttached": audio_attached,
            "audioAttachNote": audio_note,
            "qualityGate": quality_gate,
            "suppressHflPhonemeCards": True,
            "audited": {
                "criteria": {"FC": None, "LR": None, "GRA": None, "P": None},
                "raw_average": None,
                "overall_band": None,
                "borderline_flag": False,
                "gates_applied": ["HELD_FOR_TEACHER_REVIEW"],
            },
            "rationale": {},
            "teacherReviewFlags": teacher_review_flags,
            "mistakes": [],
            "upgraded_model_snippet": "",
            "rawGeminiOutput": None,
            "telemetrySentToGemini": compact_telemetry,
        }

    p_score = (audited.get("criteria") or {}).get("P")
    return {
        "modelUsed": model_used,
        "audioAttached": audio_attached,
        "audioAttachNote": audio_note,
        "qualityGate": quality_gate,
        "suppressHflPhonemeCards": bool(p_score is not None and float(p_score) >= 7.0),
        "audited": audited,
        "rationale": rationale,
        "teacherReviewFlags": teacher_review_flags,
        "mistakes": mistakes,
        "upgraded_model_snippet": upgraded_model_snippet,
        "rawGeminiOutput": raw_gemini_output,
        "telemetrySentToGemini": compact_telemetry,
    }


def grade_speaking_backend(
    part: str,
    question: str,
    transcript: str,
    telemetry: Dict[str, Any],
    past_mistakes: List[str],
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    llm_model: Optional[str] = None,
) -> Dict[str, Any]:
    rubric = load_rubric_md("speaking_examiner_rubric_2027.md")
    compact_telemetry, dur_val = _prepare_speaking_telemetry_for_gemini(telemetry, part, transcript=transcript)
    clean_question = _sanitize_question_for_examiner(question, part)

    prompt = render_template(rubric, {
        "PART": part, "QUESTION": json.dumps(clean_question), "TRANSCRIPT": json.dumps(transcript),
        "TELEMETRY": json.dumps(compact_telemetry), "PAST_MISTAKES": json.dumps((past_mistakes or [])[:10]),
    })
    model_used, parsed, audio_attached, audio_note = call_examiner_llm(
        prompt, llm_model=llm_model, audio_bytes=audio_bytes, audio_mime=audio_mime, thinking_level="MEDIUM"
    )

    tt_full = compact_telemetry.get("text_telemetry") or {}
    l1_obj = tt_full.get("l1_code_switching") or {}
    proper_set = {str(p).strip().lower() for p in ((tt_full.get("lexical_profile") or {}).get("proper_nouns_excluded") or []) if p}
    l1_examples = [str(tok).strip() for tok in (l1_obj.get("examples") or []) if str(tok).strip().lower() not in proper_set]
    l1_count = len(l1_examples) if l1_obj.get("examples") is not None else int(l1_obj.get("non_ascii_token_count") or 0)
    merged_flags = dict(parsed.get("gate_flags") or {})
    if l1_count > 0:
        merged_flags["l1LexicalIntrusion"] = True

    evidence = parsed.get("criterion_evidence")
    rationale_out: Dict[str, str] = {}
    if isinstance(evidence, dict):
        for crit in ("FC", "LR", "GRA", "P"):
            ce = evidence.get(crit)
            if isinstance(ce, dict):
                hol = str(ce.get("holistic_rationale") or "").strip()
                pos = [_strip_parentheticals(str(x)) for x in (ce.get("positive_quotes") or []) if _strip_parentheticals(str(x))]
                neg = [_strip_parentheticals(str(x)) for x in (ce.get("negative_quotes") or []) if _strip_parentheticals(str(x))]
                parts_txt = [hol] if hol else []
                if pos:
                    parts_txt.append("Credited: " + "; ".join(f'"{q}"' for q in pos[:3]))
                if neg:
                    parts_txt.append("Slips: " + "; ".join(f'"{q}"' for q in neg[:3]))
                rationale_out[crit] = " | ".join(parts_txt)
    if not rationale_out and isinstance(parsed.get("criterion_rationale"), dict):
        rationale_out = parsed.get("criterion_rationale") or {}

    raw_scores_in = parsed.get("raw_scores") or (
        {crit: evidence[crit].get("band", 0) for crit in ("FC", "LR", "GRA", "P") if isinstance(evidence.get(crit), dict)}
        if isinstance(evidence, dict) else {}
    )
    # Validate mistakes BEFORE band gates so rejected or coaching_polish (sev <= 5) items never trigger GRA_BAND9_CEILING
    pre_cleaned_mistakes = _validate_and_clean_mistakes(
        parsed.get("full_mistake_inventory") or [], transcript or "", 0.0, rationale_map=rationale_out
    )
    audited = apply_speaking_band_gates(
        raw_scores_in, compact_telemetry, merged_flags, validated_mistakes=pre_cleaned_mistakes
    )
    cleaned_mistakes = _apply_top_band_mistake_cap(
        pre_cleaned_mistakes, float(audited.get("overall_band") or 0.0), rationale_map=rationale_out
    )

    verified_flags: List[Dict[str, Any]] = []
    for tf in (parsed.get("teacher_review_flags") or []):
        if not isinstance(tf, dict):
            continue
        mid = str(tf.get("metric_id") or "")
        q_txt = _strip_parentheticals(str(tf.get("quote") or ""))
        matched_tr_flag = bool(_find_transcript_match(q_txt, transcript or "")) if q_txt else True
        if not q_txt or mid.upper().startswith("P") or matched_tr_flag or audio_attached:
            tf_copy = dict(tf)
            if q_txt:
                tf_copy["quote"] = q_txt
            if q_txt and not matched_tr_flag and audio_attached:
                tf_copy["audio_verified_only"] = True
            verified_flags.append(tf_copy)

    quality_gate = _evaluate_speaking_quality_gate(
        telemetry=telemetry,
        compact_telemetry=compact_telemetry,
        part=part,
        transcript=transcript,
        dur_val=dur_val,
        audited=audited,
        audio_bytes=audio_bytes,
        audio_attached=audio_attached,
    )

    return _build_speaking_response(
        model_used=model_used,
        audio_attached=audio_attached,
        audio_note=audio_note,
        quality_gate=quality_gate,
        audited=audited,
        rationale=rationale_out,
        teacher_review_flags=verified_flags,
        mistakes=cleaned_mistakes,
        upgraded_model_snippet=parsed.get("upgraded_model_snippet") or "",
        raw_gemini_output=parsed,
        compact_telemetry=compact_telemetry,
    )


def grade_writing_backend(task_type: str, prompt_text: str, essay_text: str, past_mistakes: List[str], llm_model: Optional[str] = None) -> Dict[str, Any]:
    telemetry = extract_writing_telemetry(essay_text, task_type=task_type, prompt_text=prompt_text)
    task_criterion = "TA" if task_type == "task1" else "TR"
    task_rule = (
        "TASK 1 DATA FIDELITY: Missing macro-overview or mechanical cell-by-cell listing caps TA at 5."
        if task_type == "task1"
        else "TASK 2 PROMPT COVERAGE: Unanswered sub-parts cap TR at 5; partial coverage caps TR at 6."
    )
    rubric = load_rubric_md("writing_examiner_rubric_2027.md")
    prompt = render_template(rubric, {
        "TASK_TYPE": task_type.upper(), "TASK_CRITERION": task_criterion, "TASK_SPECIFIC_RULE": task_rule,
        "PROMPT_TEXT": json.dumps(prompt_text), "ESSAY_TEXT": json.dumps(essay_text),
        "TELEMETRY": json.dumps(telemetry), "PAST_MISTAKES": json.dumps((past_mistakes or [])[:10]),
    })
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model)
    audited = apply_writing_band_gates(parsed.get("raw_scores") or {}, telemetry, parsed.get("gate_flags") or {}, task_type=task_type)
    return {
        "modelUsed": model_used, "audited": audited, "rationale": parsed.get("criterion_rationale") or {},
        "mistakes": parsed.get("full_mistake_inventory") or [], "rawGeminiOutput": parsed, "telemetrySentToGemini": telemetry,
    }


def grade_family_a_backend(mode: str, original_text: str, user_answer: str, target_vocab: List[str], context_prompt: str = "", llm_model: Optional[str] = None) -> Dict[str, Any]:
    rubric = load_rubric_md("family_a_vibe_rubric_2027.md")
    prompt = render_template(rubric, {
        "MODE": mode or "sentence_reconstruction", "CONTEXT_PROMPT": json.dumps(context_prompt or ""),
        "ORIGINAL_TEXT": json.dumps(original_text), "TARGET_VOCAB": json.dumps(target_vocab or []), "USER_ANSWER": json.dumps(user_answer),
    })
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model, fast_mode=True)
    return {"modelUsed": model_used, "parsed": parsed}


def run_longitudinal_backend(sessions: List[Dict[str, Any]], past_mistakes: List[Dict[str, Any]], llm_model: Optional[str] = None) -> Dict[str, Any]:
    rubric = load_rubric_md("longitudinal_coach_rubric_2027.md")
    prompt = render_template(rubric, {"SESSIONS": json.dumps((sessions or [])[:30]), "PAST_MISTAKES": json.dumps((past_mistakes or [])[:60])})
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model)
    return {"modelUsed": model_used, "parsed": parsed}
