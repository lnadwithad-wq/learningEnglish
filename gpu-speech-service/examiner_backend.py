"""
examiner_backend.py

Private Backend IELTS Examiner Engine (runs on Modal CPU FastAPI container).
Holds ALL sensitive assets off the browser frontend:
  - Encrypted GEMINI_API_KEY (via Modal Secret `mandy-gemini-secret`)
  - All 4 private .md Examiner & Coach Rubrics (`/app/prompts/*.md`)
  - Official May 2023 Speaking & Writing Band Gate Engines
  - Deterministic Writing AWE Telemetry Extractor
  - Gemini Native Audio (`inlineData`) multimodal grading caller
"""

import base64
import json
import math
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx

PROMPTS_DIR = Path("/app/prompts") if Path("/app/prompts").exists() else Path(__file__).parent / "prompts"

DEFAULT_OPENROUTER_EXAMINER_MODEL = "google/gemini-helium:floor"
OPENROUTER_AUDIO_CAPABLE_PREFIXES = ("google/gemini-",)

# Fallback chain if direct Google AI Studio key is explicitly selected
GEMINI_EXAMINER_MODELS = [
    "gemini-3.8-flash",
    "gemini-3.5-flash",
]

GEMINI_FAST_MODELS = [
    "gemini-3.8-flash",
    "gemini-3.5-flash",
]

MAX_INLINE_AUDIO_BYTES = 15 * 1024 * 1024  # 15 MB guard


def load_rubric_md(filename: str) -> str:
    path = PROMPTS_DIR / filename
    return path.read_text(encoding="utf-8")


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


# ============================================================================
# OFFICIAL IELTS ROUNDING & MAY 2023 BAND GATE ENGINES (SERVER-SIDE)
# ============================================================================

def round_ielts_speaking(fc: int, lr: int, gra: int, p: int) -> Dict[str, Any]:
    s = fc + lr + gra + p
    raw_avg = s / 4.0
    final_band = math.floor(raw_avg * 2.0) / 2.0
    rem = s % 4
    return {
        "raw_average": raw_avg,
        "overall_band": final_band,
        "borderline_flag": rem in (1, 3),
    }


def round_ielts_writing(task_score: int, cc: int, lr: int, gra: int) -> Dict[str, Any]:
    raw_avg = (task_score + cc + lr + gra) / 4.0
    # Official IELTS Writing .25/.75 rounds UP to nearest 0.5
    final_band = math.floor(raw_avg * 2.0 + 0.5) / 2.0
    return {
        "raw_average": raw_avg,
        "overall_band": final_band,
    }


def apply_speaking_band_gates(
    raw_scores: Dict[str, Any],
    telemetry: Optional[Dict[str, Any]] = None,
    flags: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    telemetry = telemetry or {}
    flags = flags or {}

    fc = _clamp_band(raw_scores.get("FC"))
    lr = _clamp_band(raw_scores.get("LR"))
    gra = _clamp_band(raw_scores.get("GRA"))
    p = _clamp_band(raw_scores.get("P"))
    gates_applied: List[str] = []

    # Note: Tier-A broken gates (unreachable ACCENT_NEUTRALITY_OVERRIDE hfl<0.05 and
    # invalid dur_word/n_syll RAPID_SPEECH_RHYTHM_CAP) removed per File 03 Audit.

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

    if gra == 9 and flags.get("hasNonNativeGraError"):
        gra = 8
        gates_applied.append("GRA_BAND9_CEILING: Non-native grammatical error detected; capped GRA at 8")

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

    # Band 0-3 Hard Floor Gate from scoring_calibration_engine.py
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
    except Exception:
        pass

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
    ("lastly", 17.4),
    ("besides", 16.8),
    ("moreover", 14.9),
    ("secondly", 12.9),
    ("firstly", 12.5),
    ("consequently", 11.2),
    ("furthermore", 9.5),
    ("in addition", 8.2),
    ("all in all", 10.0),
    ("in a nutshell", 10.0),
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
            ttr = len(seen) / count
            if ttr <= ttr_threshold:
                factors += 1.0
                count = 0
                seen.clear()
        if count > 0:
            partial_ttr = len(seen) / count
            factors += (1.0 - partial_ttr) / (1.0 - ttr_threshold)
        return len(arr) / factors if factors > 0 else float(len(arr))

    fwd = one_pass(tokens)
    bwd = one_pass(list(reversed(tokens)))
    return round((fwd + bwd) / 2.0, 2)


def extract_writing_telemetry(
    essay_text: str,
    task_type: str = "task2",
    prompt_text: str = "",
) -> Dict[str, Any]:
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
                linker_hits.append(
                    {"phrase": phrase, "front_loaded": is_front, "bolton_overuse_x": ratio}
                )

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
        1
        for w in tokens
        if re.match(
            r"^(of|in|for|with|on|at|from|by|about|as|into|through|over|between|against|during|without|within)$",
            w,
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
            gates_applied.append(
                "TA_OVERVIEW_OR_MECHANICAL_CAP: Missing clear overview or mechanical data listing caps TA at 5"
            )
    else:
        if flags.get("unansweredPromptPart") and task_score > 5:
            task_score = 5
            gates_applied.append("TR_UNANSWERED_SUBPART_CAP: Unanswered prompt sub-part caps TR at 5")
        elif flags.get("partialPromptCoverage") and task_score > 6:
            task_score = 6
            gates_applied.append("TR_PARTIAL_COVERAGE_CAP: Uneven/partial prompt coverage caps TR at 6")

    if flags.get("heavyMemorizedTemplate") and lr > 4:
        lr = 4
        gates_applied.append(
            "LR_MEMORIZED_TEMPLATE_CAP: Heavy reliance on inappropriate memorized templates caps LR at 4"
        )

    front_ratio = float((telemetry.get("cohesion_audit") or {}).get("front_loaded_linker_ratio") or 0.0)
    if front_ratio >= 0.35 and flags.get("mechanicalCohesion") and cc > 6:
        cc = 6
        gates_applied.append(
            "CC_MECHANICAL_LINKER_CAP: Heavy front-loaded linker overuse with mechanical cohesion caps CC at 6"
        )

    if gra >= 8 and flags.get("hasSystematicGraErrors"):
        gra = 7
        gates_applied.append("GRA_SYSTEMATIC_ERROR_CAP: Persistent systematic grammatical errors cap GRA at 7")

    rounded = round_ielts_writing(task_score, cc, lr, gra)
    return {
        "criteria": {task_key: task_score, "CC": cc, "LR": lr, "GRA": gra},
        "raw_average": rounded["raw_average"],
        "overall_band": rounded["overall_band"],
        "gates_applied": gates_applied,
    }


# ============================================================================
# GEMINI MULTIMODAL CALLER (SERVER-SIDE SECRET KEY)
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
            audio_note = f"Audio skipped ({len(audio_bytes) / (1024 * 1024):.1f} MB > 15 MB limit) - graded from transcript + telemetry."
        else:
            parts.append(
                {
                    "inlineData": {
                        "mimeType": _normalize_audio_mime(audio_mime),
                        "data": base64.b64encode(audio_bytes).decode("ascii"),
                    }
                }
            )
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
                try:
                    res = client.post(
                        url,
                        json={
                            "contents": [{"role": "user", "parts": attempt_parts}],
                            "generationConfig": {
                                "temperature": 0.0,
                                "responseMimeType": "application/json",
                            },
                        },
                    )
                    if res.status_code != 200:
                        err_msg = f"Gemini API ({model}) returned {res.status_code}: {res.text[:220]}"
                        continue
                    data = res.json()
                    raw_text = (
                        data.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [{}])[0]
                        .get("text")
                    )
                    if not raw_text:
                        err_msg = f"Empty response from {model}"
                        continue
                    return model, json.loads(raw_text), ""
                except Exception as exc:
                    err_msg = f"Gemini API ({model}) error: {exc}"
        return None, None, err_msg

    # Pass 1: Try with raw audio (if attached) using crisp 36s timeout per model
    m_used, parsed, last_err = _run_attempt(parts, 36.0 if audio_attached else 28.0)
    if m_used and parsed is not None:
        return m_used, parsed, audio_attached, audio_note

    # Pass 2 (Zero-Waste Resilience): If multimodal audio queue is overloaded (503/timeout),
    # automatically fall back to fast text + Praat + wav2vec2 + spaCy telemetry grading (~4s)!
    if audio_attached:
        text_only_parts = [{"text": prompt}]
        m_used2, parsed2, last_err2 = _run_attempt(text_only_parts, 25.0)
        if m_used2 and parsed2 is not None:
            fallback_note = (
                f"Gemini multimodal audio queue overloaded ({last_err[:90]}) - "
                "auto-graded from Whisper + Praat + wav2vec2 + spaCy telemetry."
            )
            return m_used2, parsed2, False, fallback_note
        last_err = f"{last_err} | Text fallback also failed: {last_err2}"

    raise RuntimeError(last_err)


# ============================================================================
# ENDPOINT HANDLERS (ALL RUBRICS & GATES STAY 100% SERVER-SIDE)
# ============================================================================

def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    """Robust JSON parser that strips ```json fences if Claude/OpenAI/Gemini include them."""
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
    """Convert any audio blob (webm/wav/m4a/mp3) to lightweight 32kbps mono MP3 for OpenRouter input_audio."""
    in_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".input")
    out_tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".mp3")
    in_tmp.write(audio_bytes)
    in_tmp.close()
    out_tmp.close()
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", in_tmp.name, "-ac", "1", "-ar", "16000", "-b:a", "32k", out_tmp.name],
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

    if audio_bytes:
        if not supports_audio:
            audio_note = f"{model_id} is text-only - graded from Whisper + Praat + wav2vec2 + spaCy telemetry."
        else:
            mp3_bytes = _convert_bytes_to_light_mp3(audio_bytes)
            if mp3_bytes and len(mp3_bytes) <= MAX_INLINE_AUDIO_BYTES:
                content_parts.append(
                    {
                        "type": "input_audio",
                        "input_audio": {
                            "data": base64.b64encode(mp3_bytes).decode("ascii"),
                            "format": "mp3",
                        },
                    }
                )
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

    def _post_openrouter(
        target_model: str,
        msg_content: Any,
        timeout_sec: float,
        service_tier: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], str]:
        payload: Dict[str, Any] = {
            "model": target_model,
            "temperature": 0.0,
            "messages": [{"role": "user", "content": msg_content}],
        }
        if service_tier:
            payload["service_tier"] = service_tier
        if not target_model.startswith("anthropic/"):
            payload["response_format"] = {"type": "json_object"}
        try:
            with httpx.Client(timeout=timeout_sec) as client:
                res = client.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers=headers,
                    json=payload,
                )
            if res.status_code != 200:
                return None, f"OpenRouter ({target_model}) returned {res.status_code}: {res.text[:240]}"
            data = res.json()
            raw_text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
            if not raw_text:
                return None, f"OpenRouter ({target_model}) returned empty content."
            return _extract_json_object(raw_text), ""
        except Exception as exc:
            return None, f"OpenRouter ({target_model}) error: {exc}"

    # Support explicit `:flex` suffix (hard-pinned Flex 50% off with graceful fallback to standard)
    # and `:floor` suffix (OpenRouter auto-cheapest routing -> Google AI Studio Flex 50% off + fallback).
    actual_model = model_id
    req_tier: Optional[str] = None
    if model_id.endswith(":flex"):
        actual_model = model_id[:-5]
        req_tier = "flex"

    def _looks_like_silent_audio_drop(obj: Dict[str, Any]) -> bool:
        """Detect OpenRouter silently stripping input_audio while returning HTTP 200."""
        blob_txt = json.dumps(obj.get("criterion_evidence") or obj.get("criterion_rationale") or "")
        return bool(
            re.search(
                r"\bno\s+(?:raw\s+)?audio\b|\bwithout\s+(?:raw\s+)?audio\b|\baudio\s+(?:file\s+)?is\s+not\s+attached\b",
                blob_txt,
                re.IGNORECASE,
            )
        )

    mp3_size_bytes = len(mp3_bytes) if (audio_attached and "mp3_bytes" in locals() and mp3_bytes) else 0
    if audio_attached and mp3_size_bytes > 0:
        audio_note = f"Attached {round(mp3_size_bytes / 1024)} KB MP3 audio."

    parsed, err = _post_openrouter(
        actual_model,
        content_parts if audio_attached else prompt,
        110.0 if audio_attached else 45.0,
        service_tier=req_tier,
    )
    if parsed is not None:
        if audio_attached and _looks_like_silent_audio_drop(parsed):
            # OpenRouter Flex occasionally strips input_audio silently; auto-retry once on Standard tier!
            std_model = model_id.split(":")[0]
            parsed_retry, err_retry = _post_openrouter(
                std_model,
                content_parts,
                110.0,
                service_tier=None,
            )
            if parsed_retry is not None and not _looks_like_silent_audio_drop(parsed_retry):
                return (
                    f"openrouter:{std_model}",
                    parsed_retry,
                    True,
                    f"Silent audio drop detected on {model_id} ({round(mp3_size_bytes / 1024)} KB) - auto-retried Standard with audio.",
                )
            # If retry also dropped audio, honestly report audio_attached=False!
            return (
                f"openrouter:{model_id}",
                parsed_retry or parsed,
                False,
                f"WARNING: OpenRouter silently stripped {round(mp3_size_bytes / 1024)} KB audio on both Flex & Standard ({err_retry[:60]}).",
            )
        return f"openrouter:{model_id}", parsed, audio_attached, audio_note

    # If Flex tier hit temporary capacity, gracefully retry Standard tier (with audio intact!)
    if req_tier == "flex" or model_id.endswith(":floor"):
        std_model = model_id.split(":")[0]
        parsed_std, err_std = _post_openrouter(
            std_model,
            content_parts if audio_attached else prompt,
            110.0 if audio_attached else 45.0,
            service_tier=None,
        )
        if parsed_std is not None:
            fallback_tier_note = (audio_note + " | " if audio_note else "") + "Flex busy - auto-fell back to Standard tier."
            return f"openrouter:{std_model}", parsed_std, audio_attached, fallback_tier_note
        err = f"{err} | Standard retry: {err_std}"

    if audio_attached:
        parsed2, err2 = _post_openrouter(actual_model, prompt, 45.0, service_tier=req_tier)
        if parsed2 is not None:
            return (
                f"openrouter:{model_id}",
                parsed2,
                False,
                f"OpenRouter audio fallback ({err[:90]}) - graded from full telemetry.",
            )
        err = f"{err} | Text retry: {err2}"

    raise RuntimeError(err)


def call_aistudio_json(
    prompt: str,
    model_id: str = "gemini-3.8-flash",
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    use_paid_key: bool = True,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    """
    Call Google AI Studio (`generativelanguage.googleapis.com`) directly.
    - `use_paid_key=True`  -> uses `GEMINI_PAID_API_KEY` (Paid Tier key inside `mandy-gemini-secret`)
    - `use_paid_key=False` -> uses `GEMINI_API_KEY` (Free Tier key inside `mandy-gemini-secret`)
    """
    if use_paid_key:
        api_key = (os.getenv("GEMINI_PAID_API_KEY") or "").strip()
        if not api_key:
            raise RuntimeError(
                "Missing GEMINI_PAID_API_KEY in Modal secret 'mandy-gemini-secret'. "
                "Add your Paid Tier Google AI Studio key there (keep GEMINI_API_KEY for Free Tier)."
            )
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
            parts.append(
                {
                    "inlineData": {
                        "mimeType": "audio/mpeg",
                        "data": base64.b64encode(mp3_bytes).decode("ascii"),
                    }
                }
            )
            audio_attached = True
            audio_note = f"Google AI Studio ({tier_tag}) attached {round(len(mp3_bytes) / 1024)} KB MP3 audio."
        elif 1024 <= len(audio_bytes) <= MAX_INLINE_AUDIO_BYTES:
            parts.append(
                {
                    "inlineData": {
                        "mimeType": audio_mime or "audio/webm",
                        "data": base64.b64encode(audio_bytes).decode("ascii"),
                    }
                }
            )
            audio_attached = True
            audio_note = f"Google AI Studio ({tier_tag}) attached {round(len(audio_bytes) / 1024)} KB raw audio."
        else:
            audio_note = "Audio exceeded 15 MB limit or failed encoding - graded from telemetry."
    elif audio_bytes:
        audio_note = f"Audio blob too small ({len(audio_bytes)} bytes) - graded from telemetry."
    parts.append({"text": prompt})

    actual_model = model_id.strip() or "gemini-helium"
    use_flex = False
    if actual_model.endswith(":flex"):
        actual_model = actual_model[:-5]
        use_flex = True

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{actual_model}:generateContent?key={api_key}"

    def _looks_like_aistudio_audio_drop(obj: Dict[str, Any]) -> bool:
        blob_txt = json.dumps(
            {
                "ev": obj.get("criterion_evidence") or obj.get("criterion_rationale") or "",
                "flags": obj.get("teacher_review_flags") or [],
            }
        )
        return bool(
            re.search(
                r"\bno\s+(?:raw\s+)?audio\b|\bwithout\s+(?:raw\s+)?audio\b|\b(?:raw\s+)?audio\s+(?:file\s+)?is\s+(?:not\s+attached|unavailable)\b",
                blob_txt,
                flags=re.IGNORECASE,
            )
        )

    def _post_aistudio(req_parts: List[Dict[str, Any]]) -> Tuple[Optional[Dict[str, Any]], str]:
        payload: Dict[str, Any] = {
            "contents": [{"role": "user", "parts": req_parts}],
            "generationConfig": {
                "temperature": 0.0,
                "responseMimeType": "application/json",
            },
        }
        if use_flex:
            # Official Google AI Studio REST parameter for 50%-off Flex tier (lowercase "flex").
            # NEVER silently fall back to Standard (2x price) when user explicitly selected :flex!
            payload["service_tier"] = "flex"

        req_timeout = 300.0 if use_flex else (110.0 if audio_attached else 45.0)
        err_msg = f"Google AI Studio ({tier_tag}:{model_id}) failed."
        for attempt in range(3):
            try:
                with httpx.Client(timeout=req_timeout) as client:
                    res = client.post(url, json=payload)
                if res.status_code in (429, 503) and attempt < 2:
                    time.sleep(3.0 * (attempt + 1))
                    continue
                if res.status_code != 200:
                    return None, f"Google AI Studio ({tier_tag}:{model_id}) HTTP {res.status_code}: {res.text[:260]}"
                data = res.json()
                cands = data.get("candidates") or []
                raw_text = ""
                if cands:
                    c_parts = (cands[0].get("content") or {}).get("parts") or []
                    raw_text = "".join(str(p.get("text") or "") for p in c_parts)
                if not raw_text:
                    return None, f"Google AI Studio ({tier_tag}:{model_id}) returned empty content."
                return _extract_json_object(raw_text), ""
            except Exception as exc:
                err_msg = f"Google AI Studio ({tier_tag}:{model_id}) error: {exc}"
                if attempt < 2:
                    time.sleep(2.0)
        return None, err_msg

    parsed_obj, last_err = _post_aistudio(parts)
    if parsed_obj is None:
        raise RuntimeError(last_err)

    suffix = ":flex" if use_flex else ""
    tier_confirm = " [service_tier=flex]" if use_flex else " [standard]"

    # P0 Silent Audio-Drop Guard: if audio was attached but model claims "no raw audio",
    # retry ONCE on the EXACT SAME tier (never silently escalating Flex -> Standard!).
    if audio_attached and _looks_like_aistudio_audio_drop(parsed_obj):
        retry_parts = list(parts[:-1]) + [
            {
                "text": (
                    "CRITICAL: The candidate's MP3 audio IS attached in the inlineData part above. "
                    "Listen directly to that audio for Pronunciation and Fluency. "
                    "Do NOT claim audio is missing or unavailable.\n\n" + prompt
                )
            }
        ]
        parsed_retry, _ = _post_aistudio(retry_parts)
        if parsed_retry is not None and not _looks_like_aistudio_audio_drop(parsed_retry):
            full_note = f"{audio_note or ''} [retried audio-drop cleanly]{tier_confirm}".strip()
            return f"{tier_tag}:{actual_model}{suffix}", parsed_retry, True, full_note
        # Still claimed no audio -> record audio_attached=False honestly so telemetry never lies!
        full_note = f"{audio_note or ''} [WARNING: model ignored attached audio]{tier_confirm}".strip()
        return f"{tier_tag}:{actual_model}{suffix}", parsed_obj, False, full_note

    full_note = f"{audio_note or ''}{tier_confirm}".strip()
    return f"{tier_tag}:{actual_model}{suffix}", parsed_obj, audio_attached, full_note


def call_examiner_llm(
    prompt: str,
    llm_model: Optional[str] = None,
    audio_bytes: Optional[bytes] = None,
    audio_mime: str = "audio/webm",
    fast_mode: bool = False,
) -> Tuple[str, Dict[str, Any], bool, Optional[str]]:
    has_or = bool((os.getenv("OPENROUTER_API_KEY") or "").strip())
    chosen = (llm_model or "").strip()

    if chosen.startswith("aistudio-paid:"):
        ai_model = chosen[len("aistudio-paid:") :].strip() or "gemini-3.8-flash"
        return call_aistudio_json(
            prompt, model_id=ai_model, audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=True
        )

    if chosen.startswith("aistudio-free:"):
        ai_model = chosen[len("aistudio-free:") :].strip() or "gemini-3.8-flash"
        return call_aistudio_json(
            prompt, model_id=ai_model, audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=False
        )

    if chosen.startswith("aistudio:"):
        ai_model = chosen[len("aistudio:") :].strip() or "gemini-3.8-flash"
        has_paid = bool((os.getenv("GEMINI_PAID_API_KEY") or "").strip())
        return call_aistudio_json(
            prompt, model_id=ai_model, audio_bytes=audio_bytes, audio_mime=audio_mime, use_paid_key=has_paid
        )

    if has_or and chosen != "direct_gemini":
        if not chosen or chosen == "auto":
            target = DEFAULT_OPENROUTER_EXAMINER_MODEL
        else:
            target = chosen
        return call_openrouter_json(prompt, model_id=target, audio_bytes=audio_bytes)

    return call_gemini_json(
        prompt,
        audio_bytes=audio_bytes,
        audio_mime=audio_mime,
        models=GEMINI_FAST_MODELS if fast_mode else GEMINI_EXAMINER_MODELS,
    )


_META_ADVICE_RE = re.compile(
    r"^(?:vary|avoid|use more|try to|consider|add more|make sure|remember to|focus on|improve|reduce)\b",
    flags=re.IGNORECASE,
)


def _norm_span(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9'\s]", " ", (text or "").lower())).strip()


def _strip_parentheticals(text: str) -> str:
    return re.sub(r"\s*\([^)]*\)", "", (text or "")).strip()


def _find_transcript_match(quote: str, transcript: str) -> Optional[str]:
    """Match quote verbatim or with normalized punctuation/fillers against transcript."""
    if not quote or not transcript:
        return None
    tr_lower = transcript.lower()
    q_clean = _strip_parentheticals(quote).strip(' "\'')
    if not q_clean:
        return None
    pos = tr_lower.find(q_clean.lower())
    if pos != -1:
        return transcript[pos : pos + len(q_clean)]
    # Normalized token-sequence fallback (handles commas, contractions, and minor filler slips)
    q_tokens = [t for t in _norm_span(q_clean).split() if t not in ("uh", "um", "er")]
    if len(q_tokens) < 2:
        return None
    pattern = r"\b" + r"[\s,;:.!?'-]+".join(re.escape(tok) for tok in q_tokens) + r"\b"
    m = re.search(pattern, transcript, flags=re.IGNORECASE)
    return m.group(0) if m else None


def _validate_and_clean_mistakes(
    mistakes: List[Dict[str, Any]],
    transcript: str,
    overall_band: float,
) -> List[Dict[str, Any]]:
    """
    P1 Deterministic Mistake Post-Processing Validators:
      1. Deduplicate by normalized quote (keep highest severity_rank)
      2. Drop no-ops where norm(quote) == norm(correction)
      3. Reject meta-advice in correction (instead of a real spoken rewrite)
      4. Suppress low-value style nitpicks on Band 8.5-9.0 outputs
      5. Split `transcript_quote` (exact or punctuation-normalized substring) vs `audio_heard_quote`
    """
    if not isinstance(mistakes, list):
        return []

    seen: Dict[str, Dict[str, Any]] = {}

    for raw in mistakes:
        if not isinstance(raw, dict):
            continue
        quote = _strip_parentheticals(str(raw.get("quote") or ""))
        correction = str(raw.get("correction") or "").strip()
        if not quote:
            continue

        nq = _norm_span(quote)
        nc = _norm_span(correction)
        if not nq:
            continue

        # 2. Drop no-ops (e.g. ASR auto-corrected the quote to match correction)
        if nc and nq == nc:
            continue

        # 3. Reject meta-advice in correction
        if correction and _META_ADVICE_RE.match(correction):
            continue

        sev = int(raw.get("severity_rank") or 5)

        # 4. Suppress low-value style nitpicks on Band 8.5-9.0
        if overall_band >= 8.5 and sev < 5:
            continue

        # 5. Split transcript_quote vs audio_heard_quote for clean UI highlighting
        item = dict(raw)
        item["quote"] = quote
        matched_tr = _find_transcript_match(quote, transcript)
        if matched_tr:
            item["transcript_quote"] = matched_tr
            item["audio_heard_quote"] = None
        else:
            item["transcript_quote"] = None
            item["audio_heard_quote"] = quote

        # 1. Deduplicate by normalized quote (keep highest severity_rank)
        prev = seen.get(nq)
        if prev is None or int(prev.get("severity_rank") or 0) < sev:
            seen[nq] = item

    cleaned = list(seen.values())
    cleaned.sort(key=lambda m: int(m.get("severity_rank") or 0), reverse=True)
    if overall_band >= 8.5:
        cleaned = cleaned[:3]
    return cleaned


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
    # Tier-A & Tier-B Telemetry Quarantine (File 03):
    # Strip huge arrays AND remove invalid/unproven proxies (mid_clause_pause_ratio,
    # raw 280ms level_share_pct, composite Prosody, dur_word/n_syll nPVI/stress_timing_ratio)
    # from the LLM prompt while keeping them logged in the frontend Performance Bank.
    compact_telemetry = {
        k: v
        for k, v in (telemetry or {}).items()
        if k not in ("word_heatmap", "spacy_lexical", "rapid_speech_rhythm_collapse_proxy", "stress_timing_ratio", "npvi_v", "varco_v")
    }
    fm = compact_telemetry.get("fluency_metrics")
    if isinstance(fm, dict):
        fm_clean = {k: v for k, v in fm.items() if k != "mid_clause_pause_ratio"}
        compact_telemetry["fluency_metrics"] = fm_clean

    pt = compact_telemetry.get("pitch_telemetry")
    if isinstance(pt, dict):
        # Keep semitone_span_p05_p95 & monotone_flag; hide creak-sensitive raw 280ms tone_unit_endings from LLM
        pt_clean = {k: v for k, v in pt.items() if k != "tone_unit_endings"}
        compact_telemetry["pitch_telemetry"] = pt_clean

    az = compact_telemetry.get("azure_raw_averages")
    if isinstance(az, dict):
        # Hide composite prosody from LLM prompt (log silently in UI/Bank)
        az_clean = {k: v for k, v in az.items() if k != "prosody"}
        compact_telemetry["azure_raw_averages"] = az_clean

    # Quarantine written GSL/AWL frequency % from LLM prompt (keep MTLD>=130 & content_word_types; log GSL/AWL silently in Bank)
    tt = compact_telemetry.get("text_telemetry")
    if isinstance(tt, dict) and isinstance(tt.get("lexical_profile"), dict):
        tt_clean = dict(tt)
        lp_clean = {
            k: v
            for k, v in tt["lexical_profile"].items()
            if k not in ("k1_pct", "k2_pct", "awl_pct", "off_list_pct")
        }
        tt_clean["lexical_profile"] = lp_clean
        compact_telemetry["text_telemetry"] = tt_clean

    # P2 Schema Hygiene: ensure `part` matches actual module (fixes 'part3' hardcoded on SP_FULL)
    compact_telemetry["part"] = part

    # P2 Short-Clip Guardrail (<75s): flag trimmed excerpts so Fluency doesn't compare against full-test norms
    dur_val = float(
        compact_telemetry.get("duration_sec")
        or (compact_telemetry.get("fluency_metrics") or {}).get("duration_sec")
        or 0.0
    )
    if 0.0 < dur_val < 75.0:
        compact_telemetry["short_clip"] = True
        compact_telemetry["short_clip_note"] = (
            "Short trimmed clip (<75s): AR/SR naturally runs higher without interviewer turns."
        )

    # Gate noisy HFL error lists from LLM when hfl_error_rate <= 0.40 (aligner/accent zone);
    # keep active when > 0.40 where it genuinely detects Band 3-5 intelligibility breakdowns.
    pla = compact_telemetry.get("phonetic_load_analysis")
    if isinstance(pla, dict):
        hfl_r = float(pla.get("hfl_error_rate") or 0.0)
        if hfl_r <= 0.40:
            pla_clean = dict(pla)
            pla_clean["top_hfl_errors"] = []
            pla_clean["hfl_low_confidence"] = True
            pla_clean["hfl_note"] = "Aligner/accent-noise zone (<=40%) - rely on direct audio listening for Pronunciation."
            compact_telemetry["phonetic_load_analysis"] = pla_clean

    prompt = render_template(
        rubric,
        {
            "PART": part,
            "QUESTION": json.dumps(question),
            "TRANSCRIPT": json.dumps(transcript),
            "TELEMETRY": json.dumps(compact_telemetry),
            "PAST_MISTAKES": json.dumps((past_mistakes or [])[:10]),
        },
    )
    model_used, parsed, audio_attached, audio_note = call_examiner_llm(
        prompt, llm_model=llm_model, audio_bytes=audio_bytes, audio_mime=audio_mime
    )

    tt_full = compact_telemetry.get("text_telemetry") or {}
    l1_obj = tt_full.get("l1_code_switching") or {}
    proper_set = {
        str(p).strip().lower()
        for p in ((tt_full.get("lexical_profile") or {}).get("proper_nouns_excluded") or [])
        if p
    }
    l1_examples = [
        str(tok).strip()
        for tok in (l1_obj.get("examples") or [])
        if str(tok).strip().lower() not in proper_set
    ]
    l1_count = len(l1_examples) if l1_obj.get("examples") is not None else int(l1_obj.get("non_ascii_token_count") or 0)
    merged_flags = dict(parsed.get("gate_flags") or {})
    if l1_count > 0:
        merged_flags["l1LexicalIntrusion"] = True

    # Support both new balanced `criterion_evidence` (with positive_quotes + negative_quotes)
    # and legacy `criterion_rationale` seamlessly without breaking the frontend UI!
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

    raw_scores_in = parsed.get("raw_scores") or {}
    if not raw_scores_in and isinstance(evidence, dict):
        raw_scores_in = {
            crit: evidence[crit].get("band", 0)
            for crit in ("FC", "LR", "GRA", "P")
            if isinstance(evidence.get(crit), dict)
        }

    audited = apply_speaking_band_gates(raw_scores_in, compact_telemetry, merged_flags)
    cleaned_mistakes = _validate_and_clean_mistakes(
        parsed.get("full_mistake_inventory") or [],
        transcript or "",
        float(audited.get("overall_band") or 0.0),
    )

    # Verify teacher_review_flags quotes against transcript (drop ghost non-P flags)
    verified_flags: List[Dict[str, Any]] = []
    for tf in (parsed.get("teacher_review_flags") or []):
        if not isinstance(tf, dict):
            continue
        mid = str(tf.get("metric_id") or "")
        q_txt = _strip_parentheticals(str(tf.get("quote") or ""))
        if not q_txt or mid.upper().startswith("P") or _find_transcript_match(q_txt, transcript or ""):
            tf_copy = dict(tf)
            if q_txt:
                tf_copy["quote"] = q_txt
            verified_flags.append(tf_copy)

    # Layer 2: Automatic Quality Gate + Stage 1 DSP Warnings
    gate_reasons: List[str] = []
    dsp_warnings: List[str] = []
    if audio_bytes and len(audio_bytes) >= 1024 and not audio_attached:
        gate_reasons.append("AUDIO_DROP")
    snr_val = compact_telemetry.get("snr_db")
    if snr_val is not None:
        try:
            if 0.0 < float(snr_val) < 15.0:
                gate_reasons.append("LOW_SNR")
        except (TypeError, ValueError):
            pass
    tr_words = len((transcript or "").strip().split())
    if dur_val >= 15.0 and (tr_words / (dur_val / 60.0)) < 20.0:
        gate_reasons.append("EMPTY_TRANSCRIPT")
    crit_map = audited.get("criteria") or {}
    if not all(float(crit_map.get(c) or 0) > 0 for c in ("FC", "LR", "GRA", "P")) or float(audited.get("overall_band") or 0) <= 0:
        gate_reasons.append("INVALID_SCHEMA")

    # Stage 1 DSP audit warnings (logged cleanly without blocking clean student scores)
    if isinstance(pla, dict) and pla.get("hfl_low_confidence"):
        dsp_warnings.append("HFL_LOW_CONFIDENCE")
    fm_cur = compact_telemetry.get("fluency_metrics") or {}
    if dur_val > 20.0 and int(fm_cur.get("silent_pauses") or 0) == 0:
        dsp_warnings.append("ZERO_PAUSES_LONG_CLIP")
    raw_part = (telemetry or {}).get("part")
    if raw_part and str(raw_part) != str(part):
        dsp_warnings.append(f"PART_MISMATCH:{raw_part}!={part}")

    quality_gate = {
        "status": "HOLD_FOR_REVIEW" if gate_reasons else "PASS",
        "reasons": gate_reasons,
        "warnings": dsp_warnings,
        "student_message": (
            "Your recording is under a quick quality check with your teacher so we can make sure your score is accurate. "
            "We'll notify you shortly, or give you a free retake if the audio didn't come through cleanly."
            if gate_reasons
            else "Quality check passed."
        ),
    }

    return {
        "modelUsed": model_used,
        "audioAttached": audio_attached,
        "audioAttachNote": audio_note,
        "qualityGate": quality_gate,
        "audited": audited,
        "rationale": rationale_out,
        "teacherReviewFlags": verified_flags,
        "mistakes": cleaned_mistakes,
        "upgraded_model_snippet": parsed.get("upgraded_model_snippet") or "",
        "rawGeminiOutput": parsed,
        "telemetrySentToGemini": compact_telemetry,
    }


def grade_writing_backend(
    task_type: str,
    prompt_text: str,
    essay_text: str,
    past_mistakes: List[str],
    llm_model: Optional[str] = None,
) -> Dict[str, Any]:
    telemetry = extract_writing_telemetry(essay_text, task_type=task_type, prompt_text=prompt_text)
    task_criterion = "TA" if task_type == "task1" else "TR"
    task_rule = (
        "TASK 1 DATA FIDELITY: Missing macro-overview or mechanical cell-by-cell listing caps TA at 5."
        if task_type == "task1"
        else "TASK 2 PROMPT COVERAGE: Unanswered sub-parts cap TR at 5; partial coverage caps TR at 6."
    )
    rubric = load_rubric_md("writing_examiner_rubric_2027.md")
    prompt = render_template(
        rubric,
        {
            "TASK_TYPE": task_type.upper(),
            "TASK_CRITERION": task_criterion,
            "TASK_SPECIFIC_RULE": task_rule,
            "PROMPT_TEXT": json.dumps(prompt_text),
            "ESSAY_TEXT": json.dumps(essay_text),
            "TELEMETRY": json.dumps(telemetry),
            "PAST_MISTAKES": json.dumps((past_mistakes or [])[:10]),
        },
    )
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model)
    audited = apply_writing_band_gates(
        parsed.get("raw_scores") or {}, telemetry, parsed.get("gate_flags") or {}, task_type=task_type
    )
    return {
        "modelUsed": model_used,
        "audited": audited,
        "rationale": parsed.get("criterion_rationale") or {},
        "mistakes": parsed.get("full_mistake_inventory") or [],
        "rawGeminiOutput": parsed,
        "telemetrySentToGemini": telemetry,
    }


def grade_family_a_backend(
    mode: str,
    original_text: str,
    user_answer: str,
    target_vocab: List[str],
    context_prompt: str = "",
    llm_model: Optional[str] = None,
) -> Dict[str, Any]:
    rubric = load_rubric_md("family_a_vibe_rubric_2027.md")
    prompt = render_template(
        rubric,
        {
            "MODE": mode or "sentence_reconstruction",
            "CONTEXT_PROMPT": json.dumps(context_prompt or ""),
            "ORIGINAL_TEXT": json.dumps(original_text),
            "TARGET_VOCAB": json.dumps(target_vocab or []),
            "USER_ANSWER": json.dumps(user_answer),
        },
    )
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model, fast_mode=True)
    return {"modelUsed": model_used, "parsed": parsed}


def run_longitudinal_backend(
    sessions: List[Dict[str, Any]],
    past_mistakes: List[Dict[str, Any]],
    llm_model: Optional[str] = None,
) -> Dict[str, Any]:
    rubric = load_rubric_md("longitudinal_coach_rubric_2027.md")
    prompt = render_template(
        rubric,
        {
            "SESSIONS": json.dumps((sessions or [])[:30]),
            "PAST_MISTAKES": json.dumps((past_mistakes or [])[:60]),
        },
    )
    model_used, parsed, _, _ = call_examiner_llm(prompt, llm_model=llm_model)
    return {"modelUsed": model_used, "parsed": parsed}
