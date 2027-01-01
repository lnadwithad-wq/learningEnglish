#!/usr/bin/env python3
"""
qc_audit_harness.py — Automated Quality-Control & Release-Gate Harness
for Mandy 2027 Custom GPU Speech Engine (`modal_speech_engine.py` & `connected_speech_lattice.py`).

Three composable audit layers in one offline-safe CLI (stdlib + numpy + scipy only):
  1. Static & Unit Code Gates (QC-01 .. QC-10):
     Imports the REAL unmodified `modal_speech_engine.py` and `connected_speech_lattice.py`
     using a minimal in-memory `modal` stub (no GPU, Modal auth, Whisper, or Praat required)
     and runs deterministic mathematical, phonological, alignment, cross-file contract, and AST checks.
  2. Live Telemetry JSON Audit (`--telemetry-dir`):
     Scans saved Modal GPU output files (`*.json` or JSON-formatted `*.txt`, BOM-safe)
     for survivorship bias, weak-form dilution, examiner contamination, score saturation,
     non-finite values, confidence-flag contradictions, and accent-lock anomalies.
  3. Gold-Set Psychometric Regression (`--gold-manifest`):
     Enforces speaker-disjoint splits, minimum-N guards (emits `INSUFFICIENT_N` instead of
     fake PASS), speaker-clustered 95% bootstrap CIs, Pearson r, Spearman rho, half-band QWK,
     calibration intercept & slope (`y_human = a + b * y_pred`), low-band tail MAE, stratified
     native US/UK/AU & fast-speech 5th-percentile floors, L2 separation gap, and VI minimal-pair recall.

Exit codes:
  0 = All required P0/P1 gates PASS (under `--strict`, also zero `INSUFFICIENT_N` / config warnings)
  1 = One or more P0 or P1 gates FAIL (takes precedence over exit code 2)
  2 = Config error, missing inputs, or `INSUFFICIENT_N` when `--strict` is set
"""

from __future__ import annotations

import argparse
import ast
import csv
import datetime as dt
import inspect
import json
import math
import os
import re
import sys
import types
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

import numpy as np
from scipy import stats


# ============================================================================
# SHARED CONSTANTS & DATA STRUCTURES
# ============================================================================

EXPECTED_SCHEMA_VERSION = "2027.2.2"

WEAK_FORMS_SET = frozenset({
    "a", "an", "the", "and", "or", "but", "of", "to", "in", "on", "at", "for",
    "from", "by", "with", "as", "is", "am", "are", "was", "were", "be", "been",
    "have", "has", "had", "do", "does", "did", "can", "could", "will", "would",
    "shall", "should", "must", "that", "than", "there", "her", "his", "our",
    "your", "them", "us", "me", "him", "some", "any",
})

EXAMINER_CUE_RE = re.compile(
    r"(?i)(?:"
    r"\b(?:now\s+i['’]?d\s+like\s+to\s+ask|let['’]?s\s+talk\s+about|"
    r"can\s+you\s+tell\s+me|could\s+you\s+describe|in\s+part\s+[123]|"
    r"thank\s+you,?\s+can\s+i\s+have|you\s+have\s+one\s+minute\s+to\s+prepare|"
    r"please\s+begin\s+speaking|all\s+right,?\s+that['’]?s\s+the\s+end)\b"
    r"|(?:^|[.!?]\s+)(?:what|why|how|where|when|do\s+you|have\s+you|would\s+you)\b[^.?!]{0,80}\?"
    r")"
)


@dataclass
class GateResult:
    id: str
    layer: str              # "code" | "telemetry" | "gold"
    severity: str           # "P0" | "P1" | "P2"
    status: str             # "PASS" | "FAIL" | "WARN" | "INSUFFICIENT_N" | "SKIP_NO_TORCH" | "SKIP_NO_INPUT"
    summary: str
    target: str = ""
    value: Any = None
    ci_95: Optional[List[float]] = None
    n_evaluated: Optional[int] = None
    n_speakers: Optional[int] = None
    details: Dict[str, Any] = field(default_factory=dict)


# ============================================================================
# SAFE OFFLINE MODAL STUB & MODULE LOADER
# ============================================================================

def _make_modal_stub() -> types.ModuleType:
    """Minimal in-memory `modal` stub so `modal_speech_engine.py` imports cleanly offline."""
    m = types.ModuleType("modal")

    class _Chainable:
        def __getattr__(self, _name: str) -> Callable[..., Any]:
            return lambda *a, **kw: self

    class _FakeImage(_Chainable):
        @classmethod
        def debian_slim(cls, *a: Any, **kw: Any) -> "_FakeImage":
            return cls()

    class _FakeVolume:
        @classmethod
        def from_name(cls, *a: Any, **kw: Any) -> _Chainable:
            return _Chainable()

    class _FakeSecret:
        @classmethod
        def from_name(cls, *a: Any, **kw: Any) -> _Chainable:
            return _Chainable()

    class _FakeApp:
        def __init__(self, *a: Any, **kw: Any) -> None:
            pass

        def cls(self, *a: Any, **kw: Any) -> Callable[[Any], Any]:
            return lambda target: target

        def function(self, *a: Any, **kw: Any) -> Callable[[Any], Any]:
            return lambda target: target

    m.App = _FakeApp          # type: ignore[attr-defined]
    m.Image = _FakeImage      # type: ignore[attr-defined]
    m.Volume = _FakeVolume    # type: ignore[attr-defined]
    m.Secret = _FakeSecret    # type: ignore[attr-defined]
    m.enter = lambda *a, **kw: (lambda fn: fn)     # type: ignore[attr-defined]
    m.method = lambda *a, **kw: (lambda fn: fn)    # type: ignore[attr-defined]
    m.asgi_app = lambda *a, **kw: (lambda fn: fn)  # type: ignore[attr-defined]
    return m


def load_engine_modules(src_dir: Path) -> Tuple[Any, Any, bool]:
    """
    Import the real unmodified `connected_speech_lattice` and `modal_speech_engine`
    from `src_dir`. Temporarily installs the `modal` stub so `@app.cls` does not wrap
    `IeltsSpeechEngine` into a Modal `Cls` proxy.
    """
    src_str = str(src_dir.resolve())
    if src_str not in sys.path:
        sys.path.insert(0, src_str)

    prev_modal = sys.modules.get("modal")
    sys.modules["modal"] = _make_modal_stub()
    used_stub = True

    try:
        for mod_name in ("connected_speech_lattice", "modal_speech_engine"):
            if mod_name in sys.modules:
                del sys.modules[mod_name]

        import connected_speech_lattice as csl  # type: ignore
        import modal_speech_engine as mse       # type: ignore
    finally:
        if prev_modal is not None:
            sys.modules["modal"] = prev_modal
        else:
            sys.modules.pop("modal", None)
    return csl, mse, used_stub


def make_test_engine(mse: Any, tokens: Sequence[str]) -> Any:
    """
    Build a minimal offline `IeltsSpeechEngine` fixture via `object.__new__`
    with fresh `non_blank_mask = None` so no stale mask leaks between tests.
    """
    eng = object.__new__(mse.IeltsSpeechEngine)
    base_specials = ["<pad>", "<s>", "</s>", "<unk>", "|"]
    vocab: Dict[str, int] = {}
    for tok in base_specials:
        vocab[tok] = len(vocab)
    for tok in tokens:
        if tok not in vocab:
            vocab[tok] = len(vocab)
    eng.vocab = vocab
    eng.inv_vocab = {v: k for k, v in vocab.items()}
    eng.special_ids = {vocab[k] for k in base_specials if k in vocab}
    eng.non_blank_mask = None
    eng.device = "cpu"
    return eng


# ============================================================================
# LAYER 1: STATIC & UNIT CODE GATES (QC-01 .. QC-10)
# ============================================================================

def _has_torch() -> Tuple[bool, bool]:
    has_t = has_ta = False
    try:
        __import__("torch")
        has_t = True
    except ImportError:
        pass
    try:
        __import__("torchaudio")
        has_ta = True
    except ImportError:
        pass
    return has_t, has_ta


def run_code_gates(csl: Any, mse: Any, src_dir: Path, vocab_json: Optional[Path] = None) -> List[GateResult]:
    results: List[GateResult] = []
    has_torch, has_torchaudio = _has_torch()

    # ------------------------------------------------------------------
    # QC-01: `_compute_rps_pp_af_gop` CTC-loss infinity & GPU/CPU parity
    # ------------------------------------------------------------------
    qc01_issues: List[str] = []
    try:
        pp_src = inspect.getsource(mse.IeltsSpeechEngine._compute_rps_pp_af_gop)
        if "zero_infinity=True" in pp_src or "zero_infinity = True" in pp_src:
            qc01_issues.append(
                "`F.ctc_loss(..., zero_infinity=True)` found in `_compute_rps_pp_af_gop`: "
                "when T < min_frames, PyTorch turns inf -> 0.0, fabricating huge +/- `pp_af_gop`."
            )
    except Exception as exc:
        qc01_issues.append(f"Could not inspect `_compute_rps_pp_af_gop`: {exc}")

    eng = make_test_engine(mse, ["p", "b", "t", "d", "k", "ɡ", "iː", "ɪ"])
    V = len(eng.vocab)
    rng = np.random.default_rng(7)
    lps_short = mse._log_softmax_np(rng.normal(size=(3, V)).astype(np.float32))
    orig_ids = [eng.vocab["p"], eng.vocab["t"], eng.vocab["k"], eng.vocab["iː"]]
    orig_ipas = ["p", "t", "k", "iː"]
    out_short = eng._compute_rps_pp_af_gop(lps_short, orig_ipas, orig_ids, accent_profile="en-US")
    bad_short = [(i, d) for i, (d, _) in enumerate(out_short) if d is not None and abs(d) > 100.0]
    if bad_short:
        qc01_issues.append(
            f"Impossible T=3 < min_frames=4 produced extreme raw `pp_af_gop` diffs {bad_short[:2]} "
            "instead of returning None/0-guarded skip."
        )

    lps_dup = mse._log_softmax_np(rng.normal(size=(4, V)).astype(np.float32))
    dup_ids = [eng.vocab["p"], eng.vocab["t"], eng.vocab["p"]]
    out_dup = eng._compute_rps_pp_af_gop(lps_dup, ["p", "t", "p"], dup_ids, accent_profile="en-US")
    bad_dup = [(i, d) for i, (d, _) in enumerate(out_dup) if d is not None and abs(d) > 100.0]
    if bad_dup:
        qc01_issues.append(f"Duplicate-sub overflow produced bogus `pp_af_gop` diffs: {bad_dup[:2]}")

    torch_parity_note = "SKIP_NO_TORCH (PyTorch not installed; AST + NumPy checks ran)"
    if has_torch:
        lps_ok = mse._log_softmax_np(rng.normal(size=(12, V)).astype(np.float32))
        seq_ok = [eng.vocab["p"], eng.vocab["iː"], eng.vocab["t"]]
        orig_np_fn = mse._ctc_forward_loss_numpy
        try:
            def _forbid_fallback(*_a: Any, **_kw: Any) -> float:
                raise RuntimeError("Silent fallback from PyTorch F.ctc_loss to NumPy detected!")
            mse._ctc_forward_loss_numpy = _forbid_fallback
            pt_out = eng._compute_rps_pp_af_gop(lps_ok, ["p", "iː", "t"], seq_ok, accent_profile="en-US")
        except Exception as exc:
            qc01_issues.append(f"PyTorch `_compute_rps_pp_af_gop` failed or fell back silently: {exc}")
            pt_out = []
        finally:
            mse._ctc_forward_loss_numpy = orig_np_fn
        if pt_out:
            l0 = orig_np_fn(lps_ok, seq_ok, blank=0)
            torch_parity_note = f"PyTorch live parity ran (l0={l0:.3f}, pt_out={pt_out})"

    results.append(GateResult(
        id="QC-01_CTC_LOSS_INF_SAFETY",
        layer="code",
        severity="P0",
        status="FAIL" if qc01_issues else "PASS",
        summary=f"{len(qc01_issues)} CTC-loss infinity/parity issue(s) found" if qc01_issues else "CTC-loss infinity & parity checks passed",
        target="No zero_infinity=True, no +/-1e6 inf leakage, PyTorch/NumPy parity",
        value=len(qc01_issues),
        details={"issues": qc01_issues, "torch_parity": torch_parity_note},
    ))

    # ------------------------------------------------------------------
    # QC-02: Chunked forced alignment monotonicity across >45 words
    # ------------------------------------------------------------------
    qc02_issues: List[str] = []
    eng2 = make_test_engine(mse, ["p", "æ", "t", "k", "ɪ", "s"])
    V2 = len(eng2.vocab)
    n_words = 60
    frame_sec = mse.W2V_STRIDE_SAMPLES / 16000.0
    words_60: List[Dict[str, Any]] = []
    ranges_60: List[Tuple[int, int]] = []
    targets_60: List[int] = []
    t_cursor = 0.20
    T_total = int(round((n_words * 0.35 + 2.0) / frame_sec))
    logits_60 = np.full((T_total, V2), -6.0, dtype=np.float32)
    logits_60[:, 0] = 0.0
    pauses_60: Set[int] = {15, 31, 47}
    for i_w in range(n_words):
        w_start = t_cursor
        w_end = t_cursor + 0.26
        words_60.append({"word": "pat", "start": round(w_start, 3), "end": round(w_end, 3), "prob": 0.95})
        s_idx = len(targets_60)
        w_tids = [eng2.vocab["p"], eng2.vocab["æ"], eng2.vocab["t"]]
        targets_60.extend(w_tids)
        ranges_60.append((s_idx, len(targets_60)))
        f_base = int(round(w_start / frame_sec))
        for k, tid in enumerate(w_tids):
            f_pos = min(T_total - 1, f_base + 2 + k * 3)
            logits_60[f_pos, tid] = 8.0
        if i_w in (16, 32, 48):
            f_back = max(1, f_base - 10)
            logits_60[f_back, w_tids[0]] = 12.0
        t_cursor = w_end + (0.35 if i_w in pauses_60 else 0.05)

    lps_60 = mse._log_softmax_np(logits_60)
    frames_60 = eng2._run_chunked_ctc_forced_align(lps_60, words_60, ranges_60, targets_60, pauses_60, frame_sec)
    inversions = []
    prev_max = -1
    for idx_t, flist in enumerate(frames_60):
        if not flist:
            inversions.append((idx_t, "empty_frames"))
            continue
        if min(flist) <= prev_max:
            inversions.append((idx_t, f"min={min(flist)} <= prev_max={prev_max}"))
        prev_max = max(flist)
    if inversions:
        qc02_issues.append(
            f"Non-monotonic / overlapping frames across chunk boundaries: {len(inversions)} violation(s), e.g. {inversions[:3]}"
        )
    results.append(GateResult(
        id="QC-02_CHUNK_ALIGN_MONOTONIC",
        layer="code",
        severity="P0",
        status="FAIL" if qc02_issues else "PASS",
        summary=f"{len(inversions)} frame monotonicity inversion(s) across chunks" if qc02_issues else "Chunked alignment strictly monotonic across 60 words",
        target="0 overlapping/inverted frames across chunk boundaries",
        value=len(inversions),
        details={"issues": qc02_issues, "n_words": n_words, "n_targets": len(targets_60)},
    ))

    # ------------------------------------------------------------------
    # QC-03: Silent linear fake-frame fallback when T < min_frames
    # ------------------------------------------------------------------
    qc03_issues: List[str] = []
    lps_tiny = mse._log_softmax_np(np.zeros((2, V2), dtype=np.float32))
    tiny_targets = [eng2.vocab["p"], eng2.vocab["æ"], eng2.vocab["t"], eng2.vocab["s"]]
    tiny_frames = eng2._run_global_ctc_forced_align(lps_tiny, tiny_targets)
    if all(len(fl) > 0 for fl in tiny_frames):
        qc03_issues.append(
            f"`_run_global_ctc_forced_align` silently returned fabricated linear frames {tiny_frames} "
            "for T=2 < min_frames=4 instead of empty/ALIGN_DEGRADED."
        )
    results.append(GateResult(
        id="QC-03_NO_SILENT_FAKE_FRAMES",
        layer="code",
        severity="P0",
        status="FAIL" if qc03_issues else "PASS",
        summary="Silent linear fake-frame fallback active on T < min_frames" if qc03_issues else "T < min_frames handled explicitly without fake frames",
        target="No silent linear fake frames when T < min_frames",
        value=tiny_frames,
        details={"issues": qc03_issues},
    ))

    # ------------------------------------------------------------------
    # QC-04: `_calibrated_phoneme_accuracy` continuity, toss-up & inflation check
    # ------------------------------------------------------------------
    qc04_issues: List[str] = []
    max_cliff = 0.0
    cliff_at_lp = None
    for lp in (0.0, -0.3, -0.7, -1.4, -2.3, -3.0, -5.0):
        s_pos = mse._calibrated_phoneme_accuracy(lp, 0.0001)
        s_neg = mse._calibrated_phoneme_accuracy(lp, -0.0001)
        jump = abs(s_pos - s_neg)
        if jump > max_cliff:
            max_cliff = jump
            cliff_at_lp = lp
    if max_cliff > 0.5:
        qc04_issues.append(
            f"Hard discontinuity at `pp_af_gop=0.0`: jump = {max_cliff:.2f} pts (at lp={cliff_at_lp})."
        )
    tossup_score = mse._calibrated_phoneme_accuracy(-0.693, 0.0)
    losing_score = mse._calibrated_phoneme_accuracy(-1.386, -1.0)
    raw25_lp_only = mse._calibrated_phoneme_accuracy(-1.386, None)
    if tossup_score > 60.0:
        qc04_issues.append(f"50/50 toss-up (lp=-0.69, pp_af=0.0) inflated to {tossup_score:.1f}% (> 60%).")
    if losing_score > 45.0:
        qc04_issues.append(f"Losing phoneme (lp=-1.39, pp_af=-1.0) inflated to {losing_score:.1f}% (> 45%).")
    if raw25_lp_only > 45.0:
        qc04_issues.append(f"Raw p=25% (lp=-1.39, pp_af=None) power-law inflated to {raw25_lp_only:.1f}% (> 45%).")

    results.append(GateResult(
        id="QC-04_CALIBRATION_MATH_INVARIANTS",
        layer="code",
        severity="P0",
        status="FAIL" if qc04_issues else "PASS",
        summary=f"{len(qc04_issues)} calibration curve flag(s) (max cliff {max_cliff:.1f} pts, toss-up {tossup_score:.1f}%)" if qc04_issues else "Calibration curve continuous and un-inflated",
        target="Cliff <= 0.5 pts, toss-up <= 60%, losing <= 45%, raw25 <= 45%",
        value={"max_cliff": round(max_cliff, 2), "tossup": round(tossup_score, 1), "losing": round(losing_score, 1), "raw25_none": round(raw25_lp_only, 1)},
        details={"issues": qc04_issues},
    ))

    # ------------------------------------------------------------------
    # QC-05: Survivorship bias & hot-path volume commit & margin_penalty AST checks
    # ------------------------------------------------------------------
    qc05_issues: List[str] = []
    mse_path = src_dir / "modal_speech_engine.py"
    mse_src = mse_path.read_text(encoding="utf-8")
    tree = ast.parse(mse_src)

    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "commit" and isinstance(node.func.value, ast.Name) and node.func.value.id == "model_cache":
                qc05_issues.append(f"Hot-path `model_cache.commit()` found at line {node.lineno}.")

    if re.search(r"accuracy_score.*and\s+not\s+is_low_conf", mse_src):
        qc05_issues.append(
            "Survivorship bias in `analyze_audio_bytes`: `low_asr_conf` words are excluded from `word_scores` (`acc_avg`), "
            "contradicting the docstring and inflating Band 5 accuracy."
        )

    analyze_src = inspect.getsource(mse.IeltsSpeechEngine.analyze_audio_bytes)
    m_hlc = re.search(r"hfl_low_conf\s*=\s*bool\((.*?)\)", analyze_src, flags=re.S)
    if m_hlc and "low_conf_rate" not in m_hlc.group(1):
        qc05_issues.append(
            "`hfl_low_conf` does not check `low_conf_rate` (an utterance with 50% low-conf words can report `hfl_low_confidence=False`)."
        )

    if "min(96.0, min(55.0," in analyze_src and "40.0 if prom_space" in analyze_src:
        qc05_issues.append("`prosody_score` clamp ceiling 96.0 is mathematically unreachable (max sum 55 + 40 = 95.0).")

    results.append(GateResult(
        id="QC-05_AGGREGATION_AND_GUARD_AUDIT",
        layer="code",
        severity="P0",
        status="FAIL" if qc05_issues else "PASS",
        summary=f"{len(qc05_issues)} aggregation/guardrail defect(s) detected" if qc05_issues else "Aggregation & guardrails clean",
        target="0 survivorship-bias drops, low_conf_rate gated, 0 volume commits",
        value=len(qc05_issues),
        details={"issues": qc05_issues},
    ))

    # ------------------------------------------------------------------
    # QC-06: Semantic HFL Collision Audit (`_get_equiv_vocab_ids`, `AU_ACCENT_LFL_PAIRS`, `R35`, `R33`)
    # ------------------------------------------------------------------
    qc06_issues: List[str] = []
    all_phones: Set[str] = set()
    for pair in csl.HFL_CONTRAST_PAIRS | csl.LFL_CONTRAST_PAIRS | getattr(csl, "AU_ACCENT_LFL_PAIRS", set()):
        all_phones.update(pair)
    for k, vs in csl.ALLOPHONE_EQUIV.items():
        all_phones.add(k)
        all_phones.update(vs)
    all_phones.update({"iː", "i", "ɪ", "eɪ", "e", "aɪ", "a", "aʊ", "ɔɪ", "ɔ", "oʊ", "əʊ", "o", "ɑː", "ɑ", "ʌ", "æ", "ɛ", "ʔ", "t", "ɾ", "θ", "ŋ", "n"})
    eng_ph = make_test_engine(mse, sorted(all_phones))

    equiv_hfl_leaks: List[str] = []
    for accent in ("en-US", "en-GB", "en-AU"):
        for ph in sorted(all_phones):
            eq_ids = eng_ph._get_equiv_vocab_ids(ph, accent_profile=accent)
            eq_syms = [eng_ph.inv_vocab[i] for i in eq_ids]
            for eq in eq_syms:
                if eq != ph and frozenset({ph, eq}) in csl.HFL_CONTRAST_PAIRS:
                    equiv_hfl_leaks.append(f"{accent}: {ph} <-> {eq}")
    if equiv_hfl_leaks:
        qc06_issues.append(f"`_get_equiv_vocab_ids` collapses HFL contrast pairs: {sorted(set(equiv_hfl_leaks))}")

    lfl_hfl_overlap = [sorted(p) for p in (csl.LFL_CONTRAST_PAIRS & csl.HFL_CONTRAST_PAIRS)]
    au_hfl_overlap = [sorted(p) for p in (getattr(csl, "AU_ACCENT_LFL_PAIRS", set()) & csl.HFL_CONTRAST_PAIRS)]
    if lfl_hfl_overlap:
        qc06_issues.append(f"`LFL_CONTRAST_PAIRS ∩ HFL_CONTRAST_PAIRS` non-empty: {lfl_hfl_overlap}")
    if au_hfl_overlap:
        qc06_issues.append(f"`AU_ACCENT_LFL_PAIRS ∩ HFL_CONTRAST_PAIRS` non-empty (and LFL wins ordering): {au_hfl_overlap}")

    diph_leaks = []
    for diph, mono in (("eɪ", "e"), ("aɪ", "a"), ("aʊ", "a"), ("ɔɪ", "ɔ")):
        if mono in csl.ALLOPHONE_EQUIV.get(diph, []):
            diph_leaks.append(f"{diph}->{mono}")
    if diph_leaks:
        qc06_issues.append(f"`ALLOPHONE_EQUIV` excuses diphthong monophthongization globally: {diph_leaks}")

    comp_us = csl.ConnectedSpeechLatticeCompiler(accent_profile="en-US")
    r35_false_triggers = []
    for root_w, root_ipa in (("thing", ["θ", "ɪ", "ŋ"]), ("bring", ["b", "ɹ", "ɪ", "ŋ"]), ("spring", ["s", "p", "ɹ", "ɪ", "ŋ"])):
        cands = comp_us.build_word_candidates(root_w, root_ipa)
        if any("R35_ing_alveolar" in c.rules_applied for c in cands):
            r35_false_triggers.append(root_w)
    if r35_false_triggers:
        qc06_issues.append(f"`R35_ing_alveolar` triggers on non-suffix root words: {r35_false_triggers}")

    if csl.classify_contrast_pair_load("ʔ", "k", "en-US") == "NEUTRAL":
        qc06_issues.append("`classify_contrast_pair_load('ʔ', 'k')` returns NEUTRAL (silent coda-/t/ loophole with R33).")

    gb_strict_subset = True
    for ph in ("iː", "oʊ", "əʊ", "ɑː"):
        gb_set = set(eng_ph._get_equiv_vocab_ids(ph, accent_profile="en-GB"))
        au_set = set(eng_ph._get_equiv_vocab_ids(ph, accent_profile="en-AU"))
        if not gb_set.issubset(au_set):
            gb_strict_subset = False
    if gb_strict_subset and any(
        len(eng_ph._get_equiv_vocab_ids(ph, accent_profile="en-AU")) > len(eng_ph._get_equiv_vocab_ids(ph, accent_profile="en-GB"))
        for ph in ("iː", "oʊ", "əʊ", "ɑː")
    ):
        qc06_issues.append(
            "`en-AU` is a strict equivalence superset of `en-GB` on the identical `en-gb` eSpeak voice, "
            "causing auto-selection to bias toward `en-AU` whenever `gb_sc >= us_sc - 0.12`."
        )

    results.append(GateResult(
        id="QC-06_PHONOLOGY_HFL_GUARD",
        layer="code",
        severity="P0",
        status="FAIL" if qc06_issues else "PASS",
        summary=f"{len(qc06_issues)} phonological HFL/accent-bias leak(s) found" if qc06_issues else "All HFL, diphthong, R35, and accent-profile invariants passed",
        target="0 HFL equivalence leaks, 0 LFL∩HFL overlaps, 0 root R35 triggers",
        value=len(qc06_issues),
        details={"issues": qc06_issues},
    ))

    # ------------------------------------------------------------------
    # QC-07: Lexicon OOV & Stratum-1 truncation cap check
    # ------------------------------------------------------------------
    qc07_issues: List[str] = []
    known_oov = {"ən", "m̩", "ɝ"}
    real_vocab: Optional[Set[str]] = None
    effective_vocab_json = vocab_json
    if effective_vocab_json is None:
        default_vj = src_dir / "wav2vec2_vocab.json"
        if default_vj.exists():
            effective_vocab_json = default_vj
    if effective_vocab_json and effective_vocab_json.exists():
        real_vocab = set(json.loads(effective_vocab_json.read_text(encoding="utf-8")).keys())

    lexicon_dicts = [
        ("WEAK_FORM_LEXICON", csl.WEAK_FORM_LEXICON),
        ("HETERONYM_AND_VARIANT_LEXICON", getattr(csl, "HETERONYM_AND_VARIANT_LEXICON", {})),
        ("SYNCOPE_LEXICON", csl.SYNCOPE_LEXICON),
        ("POST_NASAL_T_LEXICON", csl.POST_NASAL_T_LEXICON),
        ("INTERNAL_YOD_COALESCENCE_LEXICON", csl.INTERNAL_YOD_COALESCENCE_LEXICON),
        ("COMPLEX_CODA_MEDIAL_DROP", csl.COMPLEX_CODA_MEDIAL_DROP),
        ("RHOTIC_HAPLOLOGY_LEXICON", csl.RHOTIC_HAPLOLOGY_LEXICON),
        ("RESONANT_SCHWA_EPENTHESIS", csl.RESONANT_SCHWA_EPENTHESIS),
    ]
    oov_hits: List[str] = []
    for lname, ldict in lexicon_dicts:
        for word_k, val in ldict.items():
            seqs = val if (val and isinstance(val[0], list)) else [val]
            for seq in seqs:
                for tok in seq:
                    if tok in known_oov or (real_vocab is not None and tok not in real_vocab):
                        oov_hits.append(f"{lname}[{word_k}]:{tok}")
    if oov_hits:
        qc07_issues.append(f"OOV tokens in lexicons: {oov_hits[:10]}")

    s1_ceiling_words = []
    for w_k in set(csl.WEAK_FORM_LEXICON) | set(getattr(csl, "HETERONYM_AND_VARIANT_LEXICON", {})):
        n_s1 = 1 + len(csl.WEAK_FORM_LEXICON.get(w_k, [])) + len(getattr(csl, "HETERONYM_AND_VARIANT_LEXICON", {}).get(w_k, []))
        if n_s1 >= 6:
            s1_ceiling_words.append((w_k, n_s1))
    if s1_ceiling_words:
        qc07_issues.append(f"Words at/over `stratum1[:6]` truncation cap: {sorted(s1_ceiling_words)}")

    results.append(GateResult(
        id="QC-07_LEXICON_OOV_AND_CAP",
        layer="code",
        severity="P2" if (not oov_hits and s1_ceiling_words) else "P1",
        status="FAIL" if oov_hits else ("WARN" if s1_ceiling_words else "PASS"),
        summary=(
            f"{len(oov_hits)} OOV lexicon token(s)" if oov_hits
            else (f"0 OOV tokens; {len(s1_ceiling_words)} word(s) at stratum1[:6] cap" if s1_ceiling_words else "0 OOV tokens, Stratum-1 headroom OK")
        ),
        target="0 OOV tokens; headroom below stratum1[:6]",
        value={"oov_count": len(oov_hits), "at_cap": sorted(s1_ceiling_words)},
        details={"issues": qc07_issues, "checked_real_vocab": real_vocab is not None},
    ))

    # ------------------------------------------------------------------
    # QC-08: `_normalize_token_for_espeak` numeric & punctuation matrix
    # ------------------------------------------------------------------
    norm_cases = [
        ("1st", "first"),
        ("2nd", "second"),
        ("3rd", "third"),
        ("11th", "eleventh"),
        ("12th", "twelfth"),
        ("13th", "thirteenth"),
        ("21st", "twenty first"),
        ("50%", "fifty percent"),
        ("$1,200", "one thousand two hundred dollars"),
        ("80s", "eighties"),
        ("1990s", "nineteen nineties"),
        ("2026", "twenty twenty six"),
        ("100-year-old", "one hundred year old"),
        ("20-30", "twenty thirty"),
        ("7/11", "seven eleven"),
        ("-5", "minus five"),
        ("£50", "fifty pounds"),
        ("€100", "one hundred euros"),
        ("3pm", "three pm"),
        ("1,000,000", "one million"),
    ]
    norm_failures = []
    for raw_tok, expected_hint in norm_cases:
        got = mse._normalize_token_for_espeak(raw_tok)
        is_bad = (
            not got
            or got in ("-", "/", "pm", "am")
            or got.startswith("-")
            or "zero zero zero zero" in got
            or (raw_tok == "100-year-old" and "hundred" not in got)
            or (raw_tok == "20-30" and "twenty" not in got)
            or (raw_tok == "7/11" and "seven" not in got)
            or (raw_tok == "-5" and "minus" not in got)
            or (raw_tok == "3pm" and "three" not in got)
        )
        if is_bad:
            norm_failures.append({"input": raw_tok, "got": got, "expected_like": expected_hint})

    results.append(GateResult(
        id="QC-08_NUMERIC_TOKEN_NORMALIZER",
        layer="code",
        severity="P0",
        status="FAIL" if norm_failures else "PASS",
        summary=f"{len(norm_failures)}/{len(norm_cases)} numeric token(s) destroyed by `_normalize_token_for_espeak`" if norm_failures else f"All {len(norm_cases)} numeric token cases normalized cleanly",
        target="0 destroyed/empty numeric tokens",
        value=len(norm_failures),
        details={"failures": norm_failures},
    ))

    # ------------------------------------------------------------------
    # QC-09: Margin-penalty vs word_score & non-canonical pp_af_gop symmetry
    # ------------------------------------------------------------------
    qc09_issues: List[str] = []
    eng9 = make_test_engine(mse, ["k", "æ", "t", "ʔ", "p", "ə"])
    V9 = len(eng9.vocab)
    logits9 = np.full((12, V9), -4.0, dtype=np.float32)
    logits9[:, 0] = 0.0
    logits9[2, eng9.vocab["k"]] = 8.0
    logits9[5, eng9.vocab["æ"]] = 8.0
    logits9[8, eng9.vocab["t"]] = 8.0
    lps9 = mse._log_softmax_np(logits9)
    sc_no_pen, ml_no_pen, _, _ = eng9._score_word_span_unsmoothed(logits9, lps9, ["k", "æ", "t"], margin_penalty=0.0)
    sc_hi_pen, ml_hi_pen, _, _ = eng9._score_word_span_unsmoothed(logits9, lps9, ["k", "æ", "t"], margin_penalty=1.10)
    if sc_hi_pen == sc_no_pen:
        qc09_issues.append(
            f"`_score_word_span_unsmoothed` ignores `margin_penalty=1.10` in `word_score` "
            f"(word_score={sc_hi_pen} == {sc_no_pen}, while eff_max_logit dropped {ml_no_pen} -> {ml_hi_pen})."
        )
    utt_src = inspect.getsource(mse.IeltsSpeechEngine._score_utterance_v2_global)
    if 'best_rules == ["canonical"]' in utt_src:
        qc09_issues.append(
            "`is_canonical_aligned` checks `best_rules == ['canonical']` strictly, disabling `pp_af_gop` "
            "for `canonical_coupled`, `R00_heteronym_variant`, and `R31_syllabic_*`."
        )
    results.append(GateResult(
        id="QC-09_LATTICE_SCORE_CONSISTENCY",
        layer="code",
        severity="P1",
        status="FAIL" if qc09_issues else "PASS",
        summary=f"{len(qc09_issues)} lattice-to-score consistency defect(s)" if qc09_issues else "Lattice penalty & pp_af_gop alignment consistent",
        target="margin_penalty reflected consistently; canonical_coupled retains pp_af_gop",
        value=len(qc09_issues),
        details={"issues": qc09_issues},
    ))

    # ------------------------------------------------------------------
    # QC-10: Cross-File Contract (`modal_speech_engine` <-> `examiner_backend`)
    # ------------------------------------------------------------------
    qc10_issues: List[str] = []
    st_idx = mse_src.find('"speaking_telemetry": {')
    st_block = mse_src[st_idx : st_idx + 2500] if st_idx != -1 else ""
    if '"snr_db"' not in st_block:
        qc10_issues.append("`speaking_telemetry` in `modal_speech_engine.py` omits `snr_db` (disables examiner LOW_SNR gates).")
    if '"audio_qa"' not in st_block:
        qc10_issues.append("`speaking_telemetry` in `modal_speech_engine.py` omits `audio_qa` (disables examiner AUDIO_QA_FAIL gate).")
    if "[(0.0, None)] * len(global_targets)" in mse_src:
        qc10_issues.append("`pp_af_global` initializes to `(0.0, None)` instead of `(None, None)`, fabricating 50% toss-up on skipped IPUs.")
    chunk_src = inspect.getsource(mse.IeltsSpeechEngine._run_chunked_ctc_forced_align)
    if "prev_max_frame" not in chunk_src:
        qc10_issues.append("`_run_chunked_ctc_forced_align` does not clamp `f0` against `prev_max_frame` across adjacent chunks.")

    eb_path = src_dir / "examiner_backend.py"
    eb_checked = False
    if eb_path.exists():
        eb_checked = True
        eb_src = eb_path.read_text(encoding="utf-8")
        if 'if isinstance(pla, dict) and pla.get("hfl_low_confidence"):' in eb_src:
            qc10_issues.append("`examiner_backend.py` reads stale `pla` instead of updated `pla_clean`/`pla_out` in `dsp_warnings`.")
        if '"mimeType": audio_mime or "audio/webm"' in eb_src:
            qc10_issues.append("`call_aistudio_json` passes raw `audio_mime` without `_normalize_audio_mime(...)`.")
        # Functional sync check on evaluate_hfl_confidence
        try:
            import importlib.util
            if "httpx" not in sys.modules:
                try:
                    __import__("httpx")
                except ImportError:
                    sys.modules["httpx"] = types.ModuleType("httpx")
            spec_eb = importlib.util.spec_from_file_location("_qc_examiner_backend", eb_path)
            eb_mod = importlib.util.module_from_spec(spec_eb)  # type: ignore[arg-type]
            spec_eb.loader.exec_module(eb_mod)  # type: ignore[union-attr]
            if not eb_mod.evaluate_hfl_confidence({"hfl_phoneme_count": 50, "hfl_error_rate": 0.1, "low_conf_rate": 0.30})[0]:
                qc10_issues.append("`evaluate_hfl_confidence` failed to flag `low_conf_rate > 0.25`.")
            if not eb_mod.evaluate_hfl_confidence({"hfl_phoneme_count": 50, "hfl_error_rate": 0.1}, snr_db=9.0)[0]:
                qc10_issues.append("`evaluate_hfl_confidence` failed to flag `snr_db < 10.0`.")
            if not eb_mod.evaluate_hfl_confidence({"hfl_phoneme_count": 50, "hfl_error_rate": 0.1}, audio_qa_status="FAIL")[0]:
                qc10_issues.append("`evaluate_hfl_confidence` failed to flag `audio_qa_status == 'FAIL'`.")
            # Phase 3 checks: P quote==correction, HFL low-conf hiding count/rate, SNR<=0.0 gate, zero metadata leakage, Flex lock
            p_clean = eb_mod._validate_and_clean_mistakes(
                [
                    {"criterion": "P", "error_type": "p_consonant_clarity", "quote": "savory soups", "correction": "savory soups", "why": "The /v/ sound is devoiced toward /f/.", "severity_rank": 7},
                    {"criterion": "P", "error_type": "p_consonant_clarity", "quote": "she", "correction": "she", "why": "", "severity_rank": 6},
                ],
                "I love savory soups and she agrees.",
                6.0,
            )
            if len(p_clean) != 1:
                qc10_issues.append(f"Phase 3 P-card cleaner expected 1 valid card (dropped empty-why no-op), got {len(p_clean)}.")
            elif re.sub(r"[^a-z0-9 ]+", "", p_clean[0]["quote"].lower()).strip() == re.sub(r"[^a-z0-9 ]+", "", p_clean[0]["correction"].lower()).strip():
                qc10_issues.append("Phase 3 P-card cleaner still emitted identical quote == correction.")
            comp_tel, _ = eb_mod._prepare_speaking_telemetry_for_gemini(
                {
                    "snr_db": 12.0,
                    "l1_group": "vi",
                    "speaker_name": "Nguyen",
                    "gender": "female",
                    "official_band_label": "band 5",
                    "calibration_features": {"hfl_error_rate": 0.42, "pp_af_mean": 1.2},
                    "phonetic_load_analysis": {"hfl_phoneme_count": 60, "hfl_error_count": 25, "hfl_error_rate": 0.42, "top_hfl_errors": [{"word": "test"}]},
                },
                "part2",
            )
            pla_c = comp_tel.get("phonetic_load_analysis") or {}
            if not pla_c.get("hfl_low_confidence") or pla_c.get("hfl_error_count") is not None or pla_c.get("hfl_error_rate") is not None or pla_c.get("top_hfl_errors"):
                qc10_issues.append("Phase 3 HFL low-confidence gate failed to suppress hfl_error_count/hfl_error_rate/top_hfl_errors.")
            if (comp_tel.get("calibration_features") or {}).get("hfl_error_rate") is not None:
                qc10_issues.append("Phase 3 HFL low-confidence gate leaked hfl_error_rate inside calibration_features.")
            for leak_k in ("l1_group", "speaker_name", "gender", "official_band_label"):
                if leak_k in comp_tel:
                    qc10_issues.append(f"Phase 3 metadata leak: `{leak_k}` survived in compact_telemetry.")
            # Path A + P0 #3 checks: GPU band/accuracy anchors stripped + strict AND band_3_4_listener_strain_audit
            tel_hit, _ = eb_mod._prepare_speaking_telemetry_for_gemini(
                {
                    "snr_db": 26.4,
                    "azure_raw_averages": {"accuracy": 31.5, "raw_word_accuracy": 47.6, "fluency": 50.0},
                    "calibration_features": {
                        "hfl_error_rate": 0.435, "raw_word_accuracy": 47.6,
                        "calibrated_pron_acc_0_100": 31.5, "calibrated_pron_band": 3.5, "pp_af_mean": 1.2,
                    },
                    "phonetic_load_analysis": {"hfl_phoneme_count": 80, "hfl_error_count": 35, "hfl_error_rate": 0.435, "top_hfl_errors": []},
                },
                "part3",
            )
            az_out = tel_hit.get("azure_raw_averages") or {}
            cf_out = tel_hit.get("calibration_features") or {}
            if any(k in az_out for k in ("accuracy", "raw_word_accuracy", "prosody")):
                qc10_issues.append(f"P0 #3 check failed: GPU score anchor leaked in azure_raw_averages: {list(az_out.keys())}")
            if any(k in cf_out for k in ("calibrated_pron_band", "calibrated_pron_acc_0_100", "raw_word_accuracy")):
                qc10_issues.append(f"P0 #3 check failed: GPU band anchor leaked in calibration_features: {list(cf_out.keys())}")
            if not (tel_hit.get("phonetic_load_analysis") or {}).get("band_3_4_listener_strain_audit"):
                qc10_issues.append("Path A check failed: `band_3_4_listener_strain_audit` did not trigger on clean acc=31.5 & hfl=43.5%.")
            tel_b6, _ = eb_mod._prepare_speaking_telemetry_for_gemini(
                {
                    "snr_db": 25.9,
                    "azure_raw_averages": {"accuracy": 75.3, "raw_word_accuracy": 81.0},
                    "phonetic_load_analysis": {"hfl_phoneme_count": 80, "hfl_error_count": 16, "hfl_error_rate": 0.205, "top_hfl_errors": []},
                },
                "part3",
            )
            if (tel_b6.get("phonetic_load_analysis") or {}).get("band_3_4_listener_strain_audit"):
                qc10_issues.append("Path A check failed: `band_3_4_listener_strain_audit` falsely triggered on Band 6 (acc=75.3, hfl=20.5%).")
            # P0 #2 check: HOLD_FOR_REVIEW redacts scores server-side
            held_resp = eb_mod._build_speaking_response(
                model_used="aistudio-paid:gemini-helium", audio_attached=True, audio_note="ok",
                quality_gate={"status": "HOLD_FOR_REVIEW", "reasons": ["LOW_SNR"], "warnings": [], "student_message": "Held."},
                audited={"criteria": {"FC": 6, "LR": 6, "GRA": 6, "P": 6}, "raw_average": 6.0, "overall_band": 6.0, "borderline_flag": False, "gates_applied": []},
                rationale={"P": "leaked"}, teacher_review_flags=[], mistakes=[{"quote": "a", "correction": "b"}],
                upgraded_model_snippet="leaked", raw_gemini_output={"raw_scores": {"P": 6}}, compact_telemetry={},
            )
            if held_resp["audited"]["overall_band"] is not None or any(v is not None for v in held_resp["audited"]["criteria"].values()) or held_resp["mistakes"] or held_resp["rationale"] or held_resp["rawGeminiOutput"] is not None:
                qc10_issues.append("P0 #2 check failed: HOLD_FOR_REVIEW leaked unverified scores/mistakes/rationale.")
            # P1 short Part 1 EMPTY_TRANSCRIPT check (5 words in 15s should PASS; 2 words in 10s should HOLD)
            qg_p1_ok = eb_mod._evaluate_speaking_quality_gate(
                telemetry={"snr_db": 24.0}, compact_telemetry={"snr_db": 24.0}, part="part1",
                transcript="I really like playing football", dur_val=15.0,
                audited={"criteria": {"FC": 4, "LR": 4, "GRA": 4, "P": 4}, "overall_band": 4.0},
                audio_bytes=b"x" * 2048, audio_attached=True,
            )
            if "EMPTY_TRANSCRIPT" in qg_p1_ok.get("reasons", []):
                qc10_issues.append("P1 check failed: valid 5-word 15s Part 1 answer wrongly hit EMPTY_TRANSCRIPT.")
            qg_empty = eb_mod._evaluate_speaking_quality_gate(
                telemetry={"snr_db": 24.0}, compact_telemetry={"snr_db": 24.0}, part="part1",
                transcript="uh yes", dur_val=10.0,
                audited={"criteria": {"FC": 4, "LR": 4, "GRA": 4, "P": 4}, "overall_band": 4.0},
                audio_bytes=b"x" * 2048, audio_attached=True,
            )
            if "EMPTY_TRANSCRIPT" not in qg_empty.get("reasons", []):
                qc10_issues.append("P1 check failed: 2-word 10s clip missed EMPTY_TRANSCRIPT.")
            # P0 #1 async non-blocking check on modal_speech_engine.py
            if "asyncio.to_thread" not in mse_src:
                qc10_issues.append("P0 #1 check failed: `modal_speech_engine.py` /grade/* endpoints do not offload blocking LLM calls via `asyncio.to_thread`.")
            # GRA guide checks: 64k MP3, coaching_polish does NOT trigger GRA_BAND9_CEILING, low_conf_asr_words & text_telemetry emitted
            if '"-b:a", "64k"' not in eb_src:
                qc10_issues.append("GRA check failed: `_convert_bytes_to_light_mp3` must use 64k bitrate (not 32k).")
            if '"low_conf_asr_words"' not in mse_src or '"text_telemetry"' not in mse_src:
                qc10_issues.append("GRA check failed: `modal_speech_engine.py` must emit `low_conf_asr_words` and `text_telemetry`.")
            g9_polish = eb_mod.apply_speaking_band_gates(
                {"FC": 9, "LR": 9, "GRA": 9, "P": 9},
                {"duration_sec": 60.0},
                {"hasNonNativeGraError": True},
                validated_mistakes=[{"criterion": "GRA", "severity_rank": 4, "impact_tier": "coaching_polish"}],
            )
            if g9_polish["criteria"]["GRA"] != 9:
                qc10_issues.append("GRA check failed: `coaching_polish` (sev<=5) triggered GRA_BAND9_CEILING.")
            g9_real = eb_mod.apply_speaking_band_gates(
                {"FC": 9, "LR": 9, "GRA": 9, "P": 9},
                {"duration_sec": 60.0},
                {"hasNonNativeGraError": True},
                validated_mistakes=[{"criterion": "GRA", "severity_rank": 7, "impact_tier": "band_limiting"}],
            )
            if g9_real["criteria"]["GRA"] != 8:
                qc10_issues.append("GRA check failed: validated `band_limiting` (sev>=6) GRA error failed to trigger GRA_BAND9_CEILING.")
            tel_gra, _ = eb_mod._prepare_speaking_telemetry_for_gemini(
                {
                    "duration_sec": 45.0,
                    "word_heatmap": [{"word": "probably", "asr_prob": 0.42}, {"word": "hello", "asr_prob": 0.98}],
                },
                "part2",
                transcript="Although I love reading, I rarely have enough time during the week.",
            )
            if not tel_gra.get("low_conf_asr_words") or tel_gra["low_conf_asr_words"][0]["word"] != "probably":
                qc10_issues.append("GRA check failed: `_prepare_speaking_telemetry_for_gemini` did not extract `low_conf_asr_words`.")
            if not (tel_gra.get("text_telemetry") or {}).get("fluency_text_signals", {}).get("estimated_clause_count"):
                qc10_issues.append("GRA check failed: `_prepare_speaking_telemetry_for_gemini` did not populate fallback `text_telemetry`.")
            if "GRA/LR" not in str(tel_gra.get("short_clip_note") or ""):
                qc10_issues.append("GRA check failed: `short_clip_note` missing GRA/LR sample-window caveat.")
            q_san = eb_mod._sanitize_question_for_examiner("[Batch Benchmark: x viet 5 probably band 6.mp3] Official IELTS PART2 Speaking Recording", "part2")
            if "viet" in q_san.lower() or "band 6" in q_san.lower() or ".mp3" in q_san.lower():
                qc10_issues.append(f"Phase 3 question sanitizer leaked benchmark filename/L1/band: {q_san!r}")
            for bad_snr in (0.0, -3.5):
                qg_bad = eb_mod._evaluate_speaking_quality_gate(
                    telemetry={"snr_db": bad_snr}, compact_telemetry={"snr_db": bad_snr}, part="part2",
                    transcript="word " * 40, dur_val=30.0, audited={"criteria": {"FC": 6, "LR": 6, "GRA": 6, "P": 6}, "overall_band": 6.0},
                    audio_bytes=b"x" * 2048, audio_attached=True,
                )
                if "LOW_SNR" not in qg_bad.get("reasons", []):
                    qc10_issues.append(f"Phase 3 quality gate missed LOW_SNR on extreme noise snr_db={bad_snr}.")
            if "Flex busy - fell back to Standard" in eb_src:
                qc10_issues.append("`examiner_backend.py` still contains a silent Flex -> Standard fallback.")
        except Exception as exc:
            qc10_issues.append(f"Failed to import/test `examiner_backend.py`: {exc}")

    results.append(GateResult(
        id="QC-10_CROSS_FILE_CONTRACT",
        layer="code",
        severity="P0",
        status="FAIL" if qc10_issues else "PASS",
        summary=f"{len(qc10_issues)} cross-file contract defect(s) found" if qc10_issues else "Cross-file engine/examiner contract & chunk clamp verified",
        target="speaking_telemetry carries snr_db/audio_qa, pp_af_global=(None,None), chunk clamp, live pla_out",
        value=len(qc10_issues),
        details={"issues": qc10_issues, "examiner_backend_checked": eb_checked},
    ))

    return results


# ============================================================================
# LAYER 2: LIVE TELEMETRY JSON AUDIT MODE (`--telemetry-dir`)
# ============================================================================

def _safe_float(x: Any) -> Tuple[Optional[float], bool]:
    if x is None or isinstance(x, bool):
        return None, False
    if isinstance(x, (int, float)):
        v = float(x)
        if math.isnan(v) or math.isinf(v):
            return None, True
        return v, False
    return None, False


def _scan_nonfinite(obj: Any, path: str = "") -> List[str]:
    hits: List[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            hits.extend(_scan_nonfinite(v, f"{path}.{k}" if path else str(k)))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            hits.extend(_scan_nonfinite(v, f"{path}[{i}]"))
    elif isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        hits.append(f"{path}={obj}")
    return hits


def load_telemetry_file(path: Path) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    try:
        raw = path.read_text(encoding="utf-8-sig").strip()
        if not raw.startswith("{"):
            return None, "NOT_JSON_OBJECT"
        data = json.loads(raw)
        if not isinstance(data, dict) or "speaking_telemetry" not in data:
            return None, "MISSING_SPEAKING_TELEMETRY"
        return data, None
    except Exception as exc:
        return None, f"PARSE_ERROR: {exc}"


def run_telemetry_audit(
    telemetry_dir: Path,
    expected_schema: str = EXPECTED_SCHEMA_VERSION,
    manifest_varieties: Optional[Dict[str, str]] = None,
) -> Tuple[List[GateResult], Dict[str, Any]]:
    candidates = sorted([p for p in telemetry_dir.rglob("*") if p.is_file() and p.suffix.lower() in (".json", ".txt")])
    parsed: List[Tuple[str, Dict[str, Any]]] = []
    skipped: List[Dict[str, str]] = []

    for p in candidates:
        data, err = load_telemetry_file(p)
        if err is not None:
            skipped.append({"file": p.name, "reason": err})
        else:
            parsed.append((p.name, data))  # type: ignore[arg-type]

    meta = {
        "n_files_scanned": len(candidates),
        "n_files_parsed": len(parsed),
        "n_files_skipped": len(skipped),
        "skipped": skipped[:20],
    }
    if not parsed:
        return [GateResult(
            id="T00_TELEMETRY_INPUT",
            layer="telemetry",
            severity="P1",
            status="SKIP_NO_INPUT",
            summary=f"No valid Modal telemetry JSONs found in {telemetry_dir}",
            n_evaluated=0,
            details=meta,
        )], meta

    t01_hits, t02_hits, t03_hits, t04_hits, t05_hits, t06_hits, t07_hits, t08_hits = ([] for _ in range(8))
    t04_variety_mismatches: List[Dict[str, Any]] = []
    t04_native_checked = 0

    for fname, d in parsed:
        st = d.get("speaking_telemetry") or {}
        wh = st.get("word_heatmap") or []
        avg = st.get("azure_raw_averages") or {}
        pla = st.get("phonetic_load_analysis") or {}
        transcript = str(d.get("transcript") or "")
        dur, _ = _safe_float(d.get("duration_sec") or st.get("duration_sec"))

        nf = _scan_nonfinite(d)
        acc_rep, _ = _safe_float(avg.get("accuracy"))
        pros_rep, _ = _safe_float(avg.get("prosody"))
        bounds_bad = []
        if acc_rep is not None and not (0.0 <= acc_rep <= 100.0):
            bounds_bad.append(f"accuracy={acc_rep}")
        if pros_rep is not None and not (0.0 <= pros_rep <= 100.0):
            bounds_bad.append(f"prosody={pros_rep}")
        if nf or bounds_bad:
            t06_hits.append({"clip": fname, "nonfinite": nf[:5], "bounds": bounds_bad})

        scored_all = [float(w["accuracy_score"]) for w in wh if w.get("accuracy_score") is not None]
        scored_hi = [float(w["accuracy_score"]) for w in wh if w.get("accuracy_score") is not None and not w.get("low_asr_conf")]
        n_low_conf = sum(1 for w in wh if w.get("low_asr_conf"))
        low_conf_rate = n_low_conf / max(1, len(scored_all))
        if scored_all and scored_hi:
            delta = float(np.mean(scored_hi) - np.mean(scored_all))
            if delta > 3.0 or low_conf_rate >= 0.35:
                t01_hits.append({
                    "clip": fname,
                    "acc_all": round(float(np.mean(scored_all)), 2),
                    "acc_hi_only": round(float(np.mean(scored_hi)), 2),
                    "reported": acc_rep,
                    "delta_pp": round(delta, 2),
                    "low_conf_rate": round(low_conf_rate, 3),
                })

        all_phs = [p for w in wh for p in (w.get("phonemes") or [])]
        n_none_pp = sum(1 for p in all_phs if p.get("pp_af_gop") is None)
        none_share = n_none_pp / max(1, len(all_phs))
        wf_accs, content_accs = [], []
        for w in wh:
            if w.get("accuracy_score") is None:
                continue
            w_clean = re.sub(r"[^a-z']", "", str(w.get("word", "")).lower())
            rules = w.get("lattice_rules") or []
            if w_clean in WEAK_FORMS_SET or any("weak_form" in str(r) for r in rules):
                wf_accs.append(float(w["accuracy_score"]))
            else:
                content_accs.append(float(w["accuracy_score"]))
        wf_gap = (float(np.mean(wf_accs)) - float(np.mean(content_accs))) if (wf_accs and content_accs) else 0.0
        if none_share > 0.25 or abs(wf_gap) > 12.0:
            t02_hits.append({
                "clip": fname,
                "none_pp_share": round(none_share, 3),
                "wf_mean": round(float(np.mean(wf_accs)), 1) if wf_accs else None,
                "content_mean": round(float(np.mean(content_accs)), 1) if content_accs else None,
                "wf_minus_content": round(wf_gap, 1),
            })

        diar = d.get("diarization_summary")
        cue_hit = bool(EXAMINER_CUE_RE.search(transcript))
        q_marks = transcript.count("?")
        if diar is None and (cue_hit or (dur is not None and dur >= 90.0 and q_marks >= 2)):
            t03_hits.append({
                "clip": fname,
                "duration_sec": dur,
                "diarization_enabled": bool(diar),
                "examiner_cue_hit": cue_hit,
                "question_marks": q_marks,
            })

        locked = d.get("locked_accent_profile") or st.get("locked_accent_profile")
        hfl_cnt = int(pla.get("hfl_error_count") or 0)
        lfl_cnt = int(pla.get("lfl_accent_only_count") or 0)
        acc_ratio = lfl_cnt / max(1, hfl_cnt + lfl_cnt)
        if locked not in ("en-US", "en-GB", "en-AU") or (acc_ratio > 0.65 and lfl_cnt >= 3):
            t04_hits.append({"clip": fname, "locked": locked, "hfl_err": hfl_cnt, "lfl_err": lfl_cnt, "lfl_ratio": round(acc_ratio, 3)})
        if manifest_varieties:
            exp_var = manifest_varieties.get(fname)
            if exp_var in ("en-US", "en-GB", "en-AU"):
                t04_native_checked += 1
                if locked != exp_var:
                    t04_variety_mismatches.append({"clip": fname, "expected": exp_var, "locked": locked})

        ph_scores = [float(p["accuracy_score"]) for p in all_phs if p.get("accuracy_score") is not None]
        if ph_scores:
            sat_share = sum(1 for s in ph_scores if s >= 90.0) / len(ph_scores)
            floor_share = sum(1 for s in ph_scores if s <= 10.0) / len(ph_scores)
            if sat_share > 0.80 or floor_share > 0.50:
                t05_hits.append({"clip": fname, "pct_ge_90": round(sat_share, 3), "pct_le_10": round(floor_share, 3), "acc": acc_rep})

        no_ctc_cnt = sum(1 for w in wh if w.get("gated_reason") == "NO_CTC_FRAMES")
        no_ctc_rate = no_ctc_cnt / max(1, len(wh))
        hfl_low_conf = pla.get("hfl_low_confidence")
        if (low_conf_rate >= 0.35 or no_ctc_rate >= 0.25) and (hfl_low_conf is False or hfl_low_conf is None):
            t07_hits.append({"clip": fname, "low_conf_rate": round(low_conf_rate, 3), "no_ctc_rate": round(no_ctc_rate, 3), "hfl_low_confidence": hfl_low_conf})

        t_words = len(transcript.split())
        drop_ratio = len(wh) / max(1, t_words) if t_words >= 10 else 1.0
        schema_v = d.get("schema_version")
        if drop_ratio < 0.70 or schema_v != expected_schema:
            t08_hits.append({"clip": fname, "schema_version": schema_v, "heatmap_vs_transcript_ratio": round(drop_ratio, 3)})

    n_eval = len(parsed)
    gates = [
        GateResult("T01_SURVIVORSHIP_BIAS", "telemetry", "P0",
                   "FAIL" if any(h["delta_pp"] > 6.0 or h["low_conf_rate"] >= 0.35 for h in t01_hits) else ("WARN" if t01_hits else "PASS"),
                   f"{len(t01_hits)}/{n_eval} clip(s) flagged for low_asr_conf survivorship bias",
                   "delta <= 3.0 pp (FAIL > 6.0), low_conf_rate < 0.35", len(t01_hits), n_evaluated=n_eval, details={"hits": t01_hits[:10]}),
        GateResult("T02_WEAK_FORM_DILUTION", "telemetry", "P1",
                   "FAIL" if any(h["none_pp_share"] > 0.45 or abs(h["wf_minus_content"]) > 20.0 for h in t02_hits) else ("WARN" if t02_hits else "PASS"),
                   f"{len(t02_hits)}/{n_eval} clip(s) flagged for weak-form / pp_af=None dilution",
                   "none_pp <= 0.25 (FAIL > 0.45), |wf-content| <= 12 pp", len(t02_hits), n_evaluated=n_eval, details={"hits": t02_hits[:10]}),
        GateResult("T03_MULTISPEAKER_CONTAM", "telemetry", "P1",
                   "WARN" if t03_hits else "PASS",
                   f"{len(t03_hits)}/{n_eval} clip(s) show un-diarized examiner contamination risk",
                   "0 un-diarized multi-speaker clips", len(t03_hits), n_evaluated=n_eval, details={"hits": t03_hits[:10]}),
        GateResult("T04_ACCENT_LOCK_ANOMALY", "telemetry", "P1",
                   "FAIL" if (t04_native_checked > 0 and (len(t04_variety_mismatches) / t04_native_checked) > 0.25) else ("WARN" if (t04_hits or t04_variety_mismatches) else "PASS"),
                   (
                       f"{len(t04_hits)}/{n_eval} LFL anomaly; {len(t04_variety_mismatches)}/{t04_native_checked} native variety mismatch(es)"
                       if t04_native_checked > 0
                       else f"{len(t04_hits)}/{n_eval} clip(s) flagged for accent-lock / high LFL ratio"
                   ),
                   "valid accent, lfl_ratio <= 0.65, native variety mismatch <= 25%",
                   {"lfl_anomalies": len(t04_hits), "native_checked": t04_native_checked, "native_mismatches": len(t04_variety_mismatches)},
                   n_evaluated=n_eval,
                   details={"hits": t04_hits[:10], "variety_mismatches": t04_variety_mismatches[:15]}),
        GateResult("T05_SCORE_SATURATION", "telemetry", "P0",
                   "FAIL" if t05_hits else "PASS",
                   f"{len(t05_hits)}/{n_eval} clip(s) hit >80% ceiling or >50% floor phoneme saturation",
                   "pct_ge_90 <= 0.80 & pct_le_10 <= 0.50", len(t05_hits), n_evaluated=n_eval, details={"hits": t05_hits[:10]}),
        GateResult("T06_NONFINITE_AND_BOUNDS", "telemetry", "P0",
                   "FAIL" if t06_hits else "PASS",
                   f"{len(t06_hits)}/{n_eval} clip(s) contain NaN/Inf or out-of-bounds scores",
                   "0 NaN/Inf, all scores in [0, 100]", len(t06_hits), n_evaluated=n_eval, details={"hits": t06_hits[:10]}),
        GateResult("T07_CONFIDENCE_FLAG_CONFLICT", "telemetry", "P0",
                   "FAIL" if t07_hits else "PASS",
                   f"{len(t07_hits)}/{n_eval} clip(s) have high low_conf/NO_CTC with hfl_low_confidence=False",
                   "0 confidence-flag contradictions", len(t07_hits), n_evaluated=n_eval, details={"hits": t07_hits[:10]}),
        GateResult("T08_SCHEMA_AND_WORD_DROP", "telemetry", "P2",
                   "WARN" if t08_hits else "PASS",
                   f"{len(t08_hits)}/{n_eval} clip(s) had schema != {expected_schema} or word-drop < 0.70",
                   f"schema == {expected_schema} & word_ratio >= 0.70", len(t08_hits), n_evaluated=n_eval, details={"hits": t08_hits[:10]}),
    ]
    return gates, meta


# ============================================================================
# LAYER 3: GOLD-SET PSYCHOMETRIC REGRESSION (`--gold-manifest`)
# ============================================================================

def qwk_half_band(y_true_band: Sequence[float], y_pred_band: Sequence[float], min_band: float = 0.0, max_band: float = 9.0) -> float:
    scale = 2
    n_min, n_max = int(round(min_band * scale)), int(round(max_band * scale))
    k = n_max - n_min + 1
    yt = np.clip(np.rint(np.asarray(y_true_band, float) * scale).astype(int), n_min, n_max) - n_min
    yp = np.clip(np.rint(np.asarray(y_pred_band, float) * scale).astype(int), n_min, n_max) - n_min
    n = len(yt)
    if n == 0:
        return float("nan")
    O = np.zeros((k, k), dtype=float)
    np.add.at(O, (yt, yp), 1.0)
    E = np.outer(O.sum(axis=1), O.sum(axis=0)) / n
    idx = np.arange(k, dtype=float)
    W = ((idx[:, None] - idx[None, :]) ** 2) / ((k - 1) ** 2)
    denom = float(np.sum(W * E))
    return 0.0 if denom == 0.0 else float(1.0 - np.sum(W * O) / denom)


def calibration_ols(y_true: Sequence[float], y_pred: Sequence[float]) -> Tuple[float, float]:
    yt, yp = np.asarray(y_true, float), np.asarray(y_pred, float)
    if len(yt) < 2 or float(np.var(yp)) == 0.0:
        return float("nan"), float("nan")
    res = stats.linregress(yp, yt)
    return float(res.intercept), float(res.slope)


def speaker_cluster_bootstrap(
    rows: List[Dict[str, Any]],
    metric_fn: Callable[[List[Dict[str, Any]]], Optional[float]],
    n_boot: int = 1000,
    seed: int = 42,
) -> Optional[List[float]]:
    by_spk: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        by_spk.setdefault(str(r["speaker_id"]), []).append(r)
    speakers = sorted(by_spk.keys())
    s = len(speakers)
    if s < 2:
        return None
    rng = np.random.default_rng(seed)
    vals: List[float] = []
    for _ in range(n_boot):
        picked = rng.integers(0, s, size=s)
        sample = [row for idx in picked for row in by_spk[speakers[idx]]]
        v = metric_fn(sample)
        if v is not None and math.isfinite(v):
            vals.append(float(v))
    if len(vals) < 50:
        return None
    lo, hi = np.percentile(vals, [2.5, 97.5])
    return [round(float(lo), 4), round(float(hi), 4)]


def _load_manifest(manifest_path: Path) -> List[Dict[str, Any]]:
    raw = manifest_path.read_text(encoding="utf-8-sig").strip()
    if manifest_path.suffix.lower() == ".json":
        data = json.loads(raw)
        if not isinstance(data, list):
            raise ValueError("JSON manifest must be a list of clip objects")
        return data
    with manifest_path.open("r", encoding="utf-8-sig", newline="") as fh:
        return list(csv.DictReader(fh))


def _default_acc_to_band(acc: float) -> float:
    return round(max(1.0, min(9.0, 1.0 + (acc / 100.0) * 8.0)) * 2.0) / 2.0


_IPA_NORM_MAP: Dict[str, str] = {
    "i": "iː",
    "u": "uː",
    "ɑ": "ɑː",
    "ɔ": "ɔː",
    "ɜ": "ɜː",
    "g": "ɡ",
    "r": "ɹ",
    "e": "ɛ",
    "<del>": "<DEL>",
    "del": "<DEL>",
}


def _norm_ipa_symbol(sym: str) -> str:
    s = str(sym or "").strip()
    if not s:
        return ""
    low = s.lower()
    if low in _IPA_NORM_MAP:
        return _IPA_NORM_MAP[low]
    return _IPA_NORM_MAP.get(s, s)


def _norm_ipa_tag(tag: str) -> str:
    raw = str(tag or "").strip()
    if "->" not in raw:
        return _norm_ipa_symbol(raw)
    lhs, rhs = raw.split("->", 1)
    return f"{_norm_ipa_symbol(lhs)}->{_norm_ipa_symbol(rhs)}"


def _extract_all_hfl_tags(st: Dict[str, Any], pla: Dict[str, Any]) -> Set[str]:
    """Scan ALL HFL phoneme errors across full `word_heatmap` (not truncated top_hfl_errors[:10])."""
    tags: Set[str] = set()
    for e in (pla.get("top_hfl_errors") or []):
        t, r = e.get("target", ""), e.get("realized", "")
        if t and r:
            tags.add(_norm_ipa_tag(f"{t}->{r}"))
    for w in (st.get("word_heatmap") or []):
        for p in (w.get("phonemes") or []):
            load = str(p.get("load") or p.get("fl_tier") or "")
            if not load.startswith("HFL"):
                continue
            target = str(p.get("phoneme") or "").strip()
            heard = p.get("heard")
            if target and heard is not None:
                heard_s = str(heard).strip()
                if heard_s and _norm_ipa_symbol(heard_s) != _norm_ipa_symbol(target):
                    tags.add(_norm_ipa_tag(f"{target}->{heard_s}"))
            elif target and p.get("pp_af_gop") is not None and float(p["pp_af_gop"]) < 0.0 and p.get("pp_af_alt"):
                alt_s = str(p["pp_af_alt"]).strip()
                if alt_s and _norm_ipa_symbol(alt_s) != _norm_ipa_symbol(target):
                    tags.add(_norm_ipa_tag(f"{target}->{alt_s}"))
    return tags


def _word_4grams(norm_text: str) -> Set[Tuple[str, ...]]:
    toks = norm_text.split()
    if len(toks) < 4:
        return set()
    return {tuple(toks[i : i + 4]) for i in range(len(toks) - 3)}


SLOW_NATIVE_CANARY_FLOORS: Dict[str, float] = {
    "au_aussie_3": 86.9,
    "gb_x_bre_2": 88.5,
    "l2_IELTS_SPEAKING_Mock_Exam_Band_9_Pippa_from_Australia": 80.7,
    "l2_Band_8_IELTS_Speaking_test_sample_Part_3_Kopi": 81.0,
}


def run_gold_regression(
    manifest_path: Path,
    n_boot: int = 1000,
    cv_mode: bool = False,
) -> Tuple[List[GateResult], Dict[str, Any]]:
    raw_rows = _load_manifest(manifest_path)
    base_dir = manifest_path.parent
    enriched: List[Dict[str, Any]] = []
    parse_errors: List[str] = []
    seen_ids: Set[str] = set()
    dup_ids: List[str] = []

    for row in raw_rows:
        cid = str(row.get("clip_id") or "").strip()
        if cid in seen_ids:
            dup_ids.append(cid)
        seen_ids.add(cid)

        jpath = Path(str(row.get("json_path") or ""))
        if not jpath.is_absolute():
            jpath = base_dir / jpath
        data, err = load_telemetry_file(jpath)
        if err or data is None:
            parse_errors.append(f"{cid}: {err}")
            continue

        st = data.get("speaking_telemetry") or {}
        avg = st.get("azure_raw_averages") or {}
        pla = st.get("phonetic_load_analysis") or {}
        fm = st.get("fluency_metrics") or {}

        pred_acc, nf = _safe_float(avg.get("accuracy"))
        human_acc, _ = _safe_float(float(row["human_acc_0_100"]) if row.get("human_acc_0_100") not in (None, "") else None)
        human_band, _ = _safe_float(float(row["human_pron_band"]) if row.get("human_pron_band") not in (None, "") else None)
        if pred_acc is None or nf or human_acc is None or human_band is None:
            parse_errors.append(f"{cid}: missing/non-finite numeric fields")
            continue

        pred_band = row.get("pred_pron_band")
        if pred_band in (None, ""):
            pred_band_f = _default_acc_to_band(pred_acc)
        else:
            pred_band_f = float(pred_band)

        sr_val = row.get("syllables_per_min")
        spm = float(sr_val) if sr_val not in (None, "") else float(fm.get("AR_syll_per_min") or fm.get("SR_syll_per_min") or 0.0)
        mp_raw = row.get("minimal_pair_expected") or ""
        mp_expected = [_norm_ipa_tag(x) for x in (mp_raw if isinstance(mp_raw, list) else str(mp_raw).split(";")) if str(x).strip()]
        detected_tags = _extract_all_hfl_tags(st, pla)
        snr_val, _ = _safe_float(data.get("snr_db") if data.get("snr_db") is not None else st.get("snr_db"))

        enriched.append({
            "clip_id": cid,
            "speaker_id": str(row.get("speaker_id") or "").strip(),
            "split": str(row.get("split") or "test").strip().lower(),
            "l1_group": str(row.get("l1_group") or "").strip().lower(),
            "variety": str(row.get("variety") or "").strip(),
            "speech_style": str(row.get("speech_style") or "").strip().lower(),
            "speech_rate_tier": str(row.get("speech_rate_tier") or "").strip().lower(),
            "syllables_per_min": spm,
            "snr_db": snr_val,
            "human_pron_band": human_band,
            "human_acc": human_acc,
            "pred_acc": pred_acc,
            "pred_band": pred_band_f,
            "hfl_error_count": int(pla.get("hfl_error_count") or 0),
            "hfl_error_rate": float(pla.get("hfl_error_rate") or 0.0),
            "transcript_norm": re.sub(r"[^a-z0-9 ]+", " ", str(data.get("transcript") or "").lower()).strip(),
            "minimal_pair_expected": mp_expected,
            "detected_tags": detected_tags,
        })

    cal_spks = {r["speaker_id"] for r in enriched if r["split"] == "calibration"}
    test_rows = [r for r in enriched if r["split"] != "calibration"]
    test_spks = {r["speaker_id"] for r in test_rows}
    overlap = sorted(cal_spks & test_spks)

    # Track within-test shared speakers (multi-clip clusters)
    spk_clip_counts: Dict[str, int] = {}
    for r in test_rows:
        spk_clip_counts[r["speaker_id"]] = spk_clip_counts.get(r["speaker_id"], 0) + 1
    shared_test_speakers = {s: c for s, c in spk_clip_counts.items() if c > 1}

    gates: List[GateResult] = []
    transcript_dups: List[str] = []
    ngrams_list = [_word_4grams(r["transcript_norm"]) for r in enriched]
    for i_a in range(len(enriched)):
        nga = ngrams_list[i_a]
        if len(nga) < 8:
            continue
        for i_b in range(i_a + 1, len(enriched)):
            # Allow intentional same-speaker multi-excerpt clusters already marked with identical speaker_id
            if enriched[i_a]["speaker_id"] == enriched[i_b]["speaker_id"]:
                continue
            ngb = ngrams_list[i_b]
            if len(ngb) < 8:
                continue
            cont = len(nga & ngb) / min(len(nga), len(ngb))
            if cont >= 0.40:
                transcript_dups.append(f"{enriched[i_a]['clip_id']}~={enriched[i_b]['clip_id']}({cont:.2f})")

    missing_cal_split = (not cv_mode) and (len(cal_spks) == 0)
    g01_bad = bool(overlap or dup_ids or parse_errors or transcript_dups or missing_cal_split)
    gates.append(GateResult(
        id="G01_SPEAKER_DISJOINT_INTEGRITY",
        layer="gold",
        severity="P0",
        status="FAIL" if g01_bad else "PASS",
        summary=(
            f"cal_spks={len(cal_spks)}, overlaps={len(overlap)}, dup_clips={len(dup_ids)}, "
            f"cross_spk_dups={len(transcript_dups)}, shared_test_spks={len(shared_test_speakers)}, parse_errors={len(parse_errors)}"
            + (" [NO_CALIBRATION_SPLIT]" if missing_cal_split else (" [CV_MODE]" if cv_mode else ""))
        ),
        target="non-empty calibration split (or --cv-mode), 0 overlaps, 0 cross-speaker 4-gram dups (>=0.40)",
        value={
            "cal_speakers": len(cal_spks),
            "cv_mode": cv_mode,
            "missing_calibration_split": missing_cal_split,
            "overlap_speakers": overlap,
            "dup_ids": dup_ids,
            "dup_transcripts": transcript_dups[:5],
            "within_test_shared_speakers": shared_test_speakers,
            "parse_errors": parse_errors[:5],
        },
        n_evaluated=len(test_rows),
        n_speakers=len(test_spks),
    ))

    n_test = len(test_rows)
    n_spk = len(test_spks)

    def _eval_global_metric(
        gid: str,
        sev: str,
        target_str: str,
        fn: Callable[[List[Dict[str, Any]]], Optional[float]],
        pass_pred: Callable[[float], bool],
        min_n: int = 30,
        subset: Optional[List[Dict[str, Any]]] = None,
    ) -> GateResult:
        rows_use = test_rows if subset is None else subset
        spks_use = len({r["speaker_id"] for r in rows_use})
        val = fn(rows_use) if rows_use else None
        ci = speaker_cluster_bootstrap(rows_use, fn, n_boot=n_boot) if len(rows_use) >= 4 else None
        if len(rows_use) < min_n:
            st = "INSUFFICIENT_N"
        elif val is None or not math.isfinite(val):
            st = "FAIL"
        else:
            st = "PASS" if pass_pred(val) else "FAIL"
        return GateResult(
            id=gid, layer="gold", severity=sev, status=st,
            summary=f"val={round(val, 4) if (val is not None and math.isfinite(val)) else 'NaN'} (N={len(rows_use)}, spk={spks_use})",
            target=f"{target_str} (min N={min_n})",
            value=round(val, 4) if (val is not None and math.isfinite(val)) else None,
            ci_95=ci, n_evaluated=len(rows_use), n_speakers=spks_use,
        )

    def _pearson(rs: List[Dict[str, Any]]) -> Optional[float]:
        if len(rs) < 3:
            return None
        yt = [r["human_acc"] for r in rs]
        yp = [r["pred_acc"] for r in rs]
        if np.std(yt) == 0 or np.std(yp) == 0:
            return None
        return float(stats.pearsonr(yt, yp).statistic)

    def _spearman(rs: List[Dict[str, Any]]) -> Optional[float]:
        if len(rs) < 3:
            return None
        yt = [r["human_acc"] for r in rs]
        yp = [r["pred_acc"] for r in rs]
        if np.std(yt) == 0 or np.std(yp) == 0:
            return None
        return float(stats.spearmanr(yt, yp).statistic)

    def _qwk(rs: List[Dict[str, Any]]) -> Optional[float]:
        if len(rs) < 3:
            return None
        return qwk_half_band([r["human_pron_band"] for r in rs], [r["pred_band"] for r in rs])

    def _intercept(rs: List[Dict[str, Any]]) -> Optional[float]:
        a, _ = calibration_ols([r["human_acc"] for r in rs], [r["pred_acc"] for r in rs])
        return a if math.isfinite(a) else None

    def _slope(rs: List[Dict[str, Any]]) -> Optional[float]:
        _, b = calibration_ols([r["human_acc"] for r in rs], [r["pred_acc"] for r in rs])
        return b if math.isfinite(b) else None

    def _mae(rs: List[Dict[str, Any]]) -> Optional[float]:
        if not rs:
            return None
        return float(np.mean([abs(r["pred_acc"] - r["human_acc"]) for r in rs]))

    gates.append(_eval_global_metric("G03_PEARSON_R", "P0", "r >= 0.70", _pearson, lambda v: v >= 0.70))
    gates.append(_eval_global_metric("G04_SPEARMAN_RHO", "P0", "rho >= 0.70", _spearman, lambda v: v >= 0.70))
    gates.append(_eval_global_metric("G05_QWK_HALF_BAND", "P0", "QWK >= 0.70", _qwk, lambda v: v >= 0.70))
    gates.append(_eval_global_metric("G06_CAL_INTERCEPT", "P0", "|a| <= 5.0", _intercept, lambda v: abs(v) <= 5.0))
    gates.append(_eval_global_metric("G07_CAL_SLOPE", "P0", "0.80 <= b <= 1.25", _slope, lambda v: 0.80 <= v <= 1.25))

    # Anti-range-extension sub-gates: L2-only & Core Mid-Band (4.0-7.0)
    l2_rows = [r for r in test_rows if r["l1_group"] != "native"]
    midband_rows = [r for r in l2_rows if 4.0 <= r["human_pron_band"] <= 7.0]
    gates.append(_eval_global_metric("G03b_L2_PEARSON_R", "P0", "L2 r >= 0.80", _pearson, lambda v: v >= 0.80, min_n=30, subset=l2_rows))
    gates.append(_eval_global_metric("G04b_L2_SPEARMAN_RHO", "P0", "L2 rho >= 0.78", _spearman, lambda v: v >= 0.78, min_n=30, subset=l2_rows))
    gates.append(_eval_global_metric("G05b_L2_QWK_HALF_BAND", "P0", "L2 QWK >= 0.72", _qwk, lambda v: v >= 0.72, min_n=30, subset=l2_rows))
    gates.append(_eval_global_metric("G07b_L2_CAL_SLOPE", "P1", "0.75 <= L2 b <= 1.25", _slope, lambda v: 0.75 <= v <= 1.25, min_n=30, subset=l2_rows))
    gates.append(_eval_global_metric("G03c_MIDBAND_PEARSON_R", "P1", "B4-7 r >= 0.65", _pearson, lambda v: v >= 0.65, min_n=20, subset=midband_rows))
    gates.append(_eval_global_metric("G04c_MIDBAND_SPEARMAN_RHO", "P1", "B4-7 rho >= 0.65", _spearman, lambda v: v >= 0.65, min_n=20, subset=midband_rows))
    gates.append(_eval_global_metric("G05c_MIDBAND_QWK_HALF_BAND", "P1", "B4-7 QWK >= 0.55", _qwk, lambda v: v >= 0.55, min_n=20, subset=midband_rows))
    gates.append(_eval_global_metric("G07c_MIDBAND_CAL_SLOPE", "P1", "0.70 <= B4-7 b <= 1.30", _slope, lambda v: 0.70 <= v <= 1.30, min_n=20, subset=midband_rows))

    low_band_rows = [r for r in test_rows if r["human_pron_band"] <= 5.5]
    g08_res = _eval_global_metric("G08_MAE_LOW_BAND", "P0", "GPU acoustic MAE_low <= 10.0", _mae, lambda v: v <= 10.0, min_n=20, subset=low_band_rows)
    vi_low_rows = [r for r in low_band_rows if r["l1_group"] == "vi"]
    g08_res.details["mae_low_vi_only"] = round(_mae(vi_low_rows), 2) if vi_low_rows else None
    g08_res.details["n_vi_low"] = len(vi_low_rows)
    gates.append(g08_res)

    def _native_gate(gid: str, rows_sub: List[Dict[str, Any]], p05_min: float, fp_max: float) -> GateResult:
        n_s = len(rows_sub)
        spks = len({r["speaker_id"] for r in rows_sub})
        p05 = float(np.percentile([r["pred_acc"] for r in rows_sub], 5)) if n_s else None
        fp_rate = float(np.mean([1.0 if r.get("hfl_error_rate", 0.0) > 0.15 else 0.0 for r in rows_sub])) if n_s else None
        clean_sub = [r for r in rows_sub if r.get("snr_db") is not None and float(r["snr_db"]) >= 18.0]
        p05_clean = float(np.percentile([r["pred_acc"] for r in clean_sub], 5)) if clean_sub else None
        if n_s < 20:
            st = "INSUFFICIENT_N"
        else:
            st = "PASS" if (p05 is not None and p05 >= p05_min and fp_rate is not None and fp_rate <= fp_max) else "FAIL"
        return GateResult(
            id=gid, layer="gold", severity="P1", status=st,
            summary=f"p05={round(p05,1) if p05 is not None else None}, fp_hfl={round(fp_rate,3) if fp_rate is not None else None} (N={n_s}, cleanSNR={len(clean_sub)})",
            target=f"p05 >= {p05_min}, fp_hfl <= {fp_max} (min N=20)",
            value={"p05": round(p05, 2) if p05 is not None else None, "fp_hfl_rate": round(fp_rate, 4) if fp_rate is not None else None},
            n_evaluated=n_s, n_speakers=spks,
            details={"n_clean_snr_ge_18": len(clean_sub), "p05_clean_snr": round(p05_clean, 2) if p05_clean is not None else None},
        )

    gates.append(_native_gate("G09_NATIVE_P05_EN_US", [r for r in test_rows if r["l1_group"] == "native" and r["variety"] == "en-US"], 82.0, 0.15))
    gates.append(_native_gate("G10_NATIVE_P05_EN_GB", [r for r in test_rows if r["l1_group"] == "native" and r["variety"] == "en-GB"], 80.0, 0.18))
    gates.append(_native_gate("G11_NATIVE_P05_EN_AU", [r for r in test_rows if r["l1_group"] == "native" and r["variety"] == "en-AU"], 78.0, 0.20))
    fast_native = [r for r in test_rows if r["l1_group"] == "native" and r["speech_style"] != "read" and (r["speech_rate_tier"] == "fast" or r["syllables_per_min"] > 300.0)]
    gates.append(_native_gate("G12_FAST_SPONT_SAFETY", fast_native, 75.0, 0.25))

    nat_rows = [r for r in test_rows if r["l1_group"] == "native"]
    if len(nat_rows) >= 20 and len(low_band_rows) >= 20:
        gap = float(np.mean([r["pred_acc"] for r in nat_rows]) - np.mean([r["pred_acc"] for r in low_band_rows]))
        g13_st = "PASS" if gap >= 15.0 else "FAIL"
    else:
        gap = (float(np.mean([r["pred_acc"] for r in nat_rows]) - np.mean([r["pred_acc"] for r in low_band_rows])) if (nat_rows and low_band_rows) else None)
        g13_st = "INSUFFICIENT_N"
    gates.append(GateResult(
        id="G13_L2_SEPARATION_GAP", layer="gold", severity="P1", status=g13_st,
        summary=f"gap={round(gap, 2) if gap is not None else None} pp (N_nat={len(nat_rows)}, N_low={len(low_band_rows)})",
        target="gap >= 15.0 pp (min N=20 each)",
        value=round(gap, 2) if gap is not None else None,
        n_evaluated=len(nat_rows) + len(low_band_rows),
    ))

    vi_pairs_total = vi_pairs_hit = 0
    for r in test_rows:
        if r["l1_group"] == "vi" and r["minimal_pair_expected"]:
            for tag in r["minimal_pair_expected"]:
                vi_pairs_total += 1
                if _norm_ipa_tag(tag) in r["detected_tags"]:
                    vi_pairs_hit += 1
    vi_rec = (vi_pairs_hit / vi_pairs_total) if vi_pairs_total > 0 else None
    g14_st = "INSUFFICIENT_N" if vi_pairs_total < 20 else ("PASS" if (vi_rec is not None and vi_rec >= 0.65) else "FAIL")
    gates.append(GateResult(
        id="G14_VI_MINIMAL_PAIR_RECALL", layer="gold", severity="P1", status=g14_st,
        summary=f"recall={round(vi_rec, 3) if vi_rec is not None else None} ({vi_pairs_hit}/{vi_pairs_total} pairs, full heatmap + IPA norm)",
        target="recall >= 0.65 (min N=20 pairs)",
        value=round(vi_rec, 4) if vi_rec is not None else None,
        n_evaluated=vi_pairs_total,
    ))

    # G15: Slow Thoughtful Band 8-9 Canary (prevents Fluency-into-Pronunciation contamination)
    by_cid = {r["clip_id"]: r["pred_acc"] for r in enriched}
    canary_obs: Dict[str, Any] = {}
    canary_drops: List[str] = []
    for cid_k, floor_v in SLOW_NATIVE_CANARY_FLOORS.items():
        if cid_k in by_cid:
            got_v = round(float(by_cid[cid_k]), 2)
            canary_obs[cid_k] = {"acc": got_v, "floor": floor_v}
            if got_v < floor_v:
                canary_drops.append(f"{cid_k}={got_v}<{floor_v}")
    gates.append(GateResult(
        id="G15_SLOW_NATIVE_CANARY", layer="gold", severity="P1",
        status="FAIL" if canary_drops else ("PASS" if canary_obs else "SKIP_NO_INPUT"),
        summary=(
            f"{len(canary_drops)} canary regression(s): {', '.join(canary_drops)}"
            if canary_drops
            else f"{len(canary_obs)}/4 slow Band 8-9 canaries above golden floor"
        ),
        target="au_aussie_3>=86.9, gb_x_bre_2>=88.5, Pippa>=80.7, Kopi>=81.0 (<=3pt drop vs v2.3)",
        value=canary_obs,
        n_evaluated=len(canary_obs),
    ))

    meta = {"manifest_rows": len(raw_rows), "test_rows": n_test, "test_speakers": n_spk, "speaker_overlap_count": len(overlap)}
    return gates, meta


def run_hybrid_gemini_audit(examiner_bank_path: Path, manifest_path: Optional[Path] = None) -> List[GateResult]:
    """Tier-2 End-to-End Hybrid Gemini Pronunciation audit (MAE <= 0.50 band, Band <= 4.5 bias, P quote==correction)."""
    raw = json.loads(examiner_bank_path.read_text(encoding="utf-8-sig"))
    sessions = raw if isinstance(raw, list) else (raw.get("sessions") or raw.get("entries") or [])
    p_errs: List[float] = []
    p_exact = p_within1 = 0
    low_biases: List[float] = []
    dup_p_mistakes = 0

    for s in sessions:
        if not isinstance(s, dict):
            continue
        for m in (s.get("mistakes") or []):
            if isinstance(m, dict) and str(m.get("criterion") or "").upper() == "P":
                q = re.sub(r"[^a-z0-9 ]+", "", str(m.get("quote") or "").lower()).strip()
                c = re.sub(r"[^a-z0-9 ]+", "", str(m.get("correction") or "").lower()).strip()
                if q and c and q == c:
                    dup_p_mistakes += 1
        lbl = str(s.get("official_band_label") or "")
        m_b = re.search(r"\b(?:band\s*)?([3-9](?:\.5)?)\b", lbl, re.I)
        p_band = (s.get("criteria") or {}).get("P")
        if m_b and p_band is not None:
            gt = float(m_b.group(1))
            pred = float(p_band)
            err = abs(pred - gt)
            p_errs.append(err)
            if err <= 0.25:
                p_exact += 1
            if err <= 1.0:
                p_within1 += 1
            if gt <= 4.5:
                low_biases.append(pred - gt)

    n_p = len(p_errs)
    mae_p = float(np.mean(p_errs)) if p_errs else None
    low_bias = float(np.mean(low_biases)) if low_biases else None
    st_g08b = "INSUFFICIENT_N" if n_p < 20 else ("PASS" if (mae_p is not None and mae_p <= 0.50) else "FAIL")
    return [
        GateResult(
            id="G08b_HYBRID_GEMINI_MAE",
            layer="gold",
            severity="P0",
            status=st_g08b,
            summary=(
                f"MAE={round(mae_p, 3) if mae_p is not None else None} band, "
                f"exact={p_exact}/{n_p}, within1={p_within1}/{n_p}, "
                f"low<=4.5_bias={round(low_bias, 2) if low_bias is not None else None}, dup_P_cards={dup_p_mistakes}"
            ),
            target="End-to-End Gemini P MAE <= 0.50 band (min N=20)",
            value={"mae_band": round(mae_p, 4) if mae_p is not None else None, "exact": p_exact, "within_1": p_within1, "n": n_p, "low_bias": round(low_bias, 3) if low_bias is not None else None, "dup_p_mistakes": dup_p_mistakes},
            n_evaluated=n_p,
        )
    ]


# ============================================================================
# REPORTING & CLI ENTRYPOINT
# ============================================================================

def compute_exit_code(gates: List[GateResult], strict: bool) -> int:
    has_p01_fail = any(g.status == "FAIL" and g.severity in ("P0", "P1") for g in gates)
    if has_p01_fail:
        return 1
    has_insufficient = any(g.status in ("INSUFFICIENT_N", "SKIP_NO_INPUT") for g in gates)
    if strict and has_insufficient:
        return 2
    return 0


def print_summary_table(gates: List[GateResult], exit_code: int) -> None:
    hdr = f"{'GATE / DETECTOR':32s} {'LAYER':9s} {'SEV':3s} {'STATUS':14s} {'SUMMARY'}"
    print(hdr)
    print("-" * 112)
    for g in gates:
        print(f"{g.id:32s} {g.layer:9s} {g.severity:3s} {g.status:14s} {g.summary}")
    print("-" * 112)
    counts = {
        "P0_FAIL": sum(1 for g in gates if g.severity == "P0" and g.status == "FAIL"),
        "P1_FAIL": sum(1 for g in gates if g.severity == "P1" and g.status == "FAIL"),
        "WARN": sum(1 for g in gates if g.status == "WARN"),
        "INSUFFICIENT_N": sum(1 for g in gates if g.status == "INSUFFICIENT_N"),
        "PASS": sum(1 for g in gates if g.status == "PASS"),
    }
    print(
        f"SUMMARY: P0_FAIL={counts['P0_FAIL']}  P1_FAIL={counts['P1_FAIL']}  "
        f"WARN={counts['WARN']}  INSUFFICIENT_N={counts['INSUFFICIENT_N']}  "
        f"PASS={counts['PASS']}  EXIT_CODE={exit_code}"
    )


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Mandy 2027 Speech Engine Automated QC & Release-Gate Harness")
    ap.add_argument("--src-dir", type=Path, default=Path("."), help="Directory containing modal_speech_engine.py & connected_speech_lattice.py")
    ap.add_argument("--vocab-json", type=Path, default=None, help="Optional path to real wav2vec2 vocab.json for exhaustive OOV verification")
    ap.add_argument("--telemetry-dir", type=Path, default=None, help="Optional directory of saved Modal JSON/TXT outputs to audit")
    ap.add_argument("--gold-manifest", type=Path, default=None, help="Optional CSV/JSON gold-set manifest for psychometric regression gates")
    ap.add_argument("--examiner-bank", type=Path, default=None, help="Optional exported Gemini examiner performance bank JSON for Tier-2 hybrid audit")
    ap.add_argument("--report-json", type=Path, default=None, help="Write structured machine-readable JSON QC report to this path")
    ap.add_argument("--bootstrap-iters", type=int, default=1000, help="Speaker-clustered bootstrap iterations for gold-set 95%% CIs")
    ap.add_argument("--cv-mode", action="store_true", help="Explicitly allow G01 when manifest has 0 calibration rows (cross-validation audit mode)")
    ap.add_argument("--strict", action="store_true", help="Exit 2 on INSUFFICIENT_N or missing optional inputs (CI release mode)")
    args = ap.parse_args(argv)

    all_gates: List[GateResult] = []
    report: Dict[str, Any] = {
        "tool": "qc_audit_harness",
        "schema_version_expected": EXPECTED_SCHEMA_VERSION,
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "strict": bool(args.strict),
        "cv_mode": bool(args.cv_mode),
    }

    try:
        csl, mse, used_stub = load_engine_modules(args.src_dir)
        report["modal_stub_used"] = used_stub
        all_gates.extend(run_code_gates(csl, mse, args.src_dir, vocab_json=args.vocab_json))
    except Exception as exc:
        all_gates.append(GateResult(
            id="QC-00_MODULE_IMPORT", layer="code", severity="P0", status="FAIL",
            summary=f"Failed to import engine modules from {args.src_dir}: {exc}",
        ))

    manifest_varieties: Optional[Dict[str, str]] = None
    if args.gold_manifest is not None and args.gold_manifest.exists():
        try:
            m_rows = _load_manifest(args.gold_manifest)
            manifest_varieties = {
                Path(str(r.get("json_path") or "")).name: str(r.get("variety") or "").strip()
                for r in m_rows
                if r.get("json_path") and str(r.get("l1_group") or "").strip().lower() == "native"
            }
        except Exception:
            manifest_varieties = None

    if args.telemetry_dir is not None:
        t_gates, t_meta = run_telemetry_audit(args.telemetry_dir, manifest_varieties=manifest_varieties)
        all_gates.extend(t_gates)
        report["telemetry_audit"] = t_meta

    if args.gold_manifest is not None:
        try:
            g_gates, g_meta = run_gold_regression(args.gold_manifest, n_boot=args.bootstrap_iters, cv_mode=bool(args.cv_mode))
            all_gates.extend(g_gates)
            report["gold_regression"] = g_meta
        except Exception as exc:
            all_gates.append(GateResult(
                id="G00_MANIFEST_LOAD", layer="gold", severity="P0", status="FAIL",
                summary=f"Failed to load gold manifest {args.gold_manifest}: {exc}",
            ))

    if args.examiner_bank is not None and args.examiner_bank.exists():
        try:
            all_gates.extend(run_hybrid_gemini_audit(args.examiner_bank, manifest_path=args.gold_manifest))
        except Exception as exc:
            all_gates.append(GateResult(
                id="G08b_HYBRID_GEMINI_MAE", layer="gold", severity="P0", status="FAIL",
                summary=f"Failed to audit examiner bank {args.examiner_bank}: {exc}",
            ))

    exit_code = compute_exit_code(all_gates, strict=args.strict)
    report["exit_code"] = exit_code
    report["gates"] = [asdict(g) for g in all_gates]

    print_summary_table(all_gates, exit_code)

    if args.report_json is not None:
        args.report_json.parent.mkdir(parents=True, exist_ok=True)
        args.report_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(f"Wrote JSON report -> {args.report_json}")

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
