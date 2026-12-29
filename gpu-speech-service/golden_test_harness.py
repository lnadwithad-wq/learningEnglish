"""
golden_test_harness.py

Mandy 2027 "Beat Azure & ELSA" Golden Test Set Manifest Builder,
Speaker-Disjointness & SHA-256 Runtime Validator, and Statistical Benchmark Suite.

Patched with all P0/P1 QC fixes:
  - Fixed `speaker_clustered_paired_bootstrap` signature: `metric_fn(y_true, y_pred)`
    receives identically-resampled paired ground-truth & prediction vectors!
  - Hardened `williams_test_dependent_corr`: guards n <= 3, zero-variance, det_r < 0,
    denom <= 1e-12; adds explicit `alternative` ("two-sided"/"greater"/"less") and `method` ("pearson"/"spearman")
  - Added `verify_manifest_checksums` for runtime SHA-256 audio integrity
  - Extended `evaluate_ship_gates` with operational latency, error-rate, HFL trigger-rate,
    and acoustic stress-test drift gates
"""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

import numpy as np
from scipy import stats


# ============================================================================
# 1. V1 72-CLIP GOLDEN TEST SET MANIFEST BUILDER & INTEGRITY GUARDS
# ============================================================================

def build_v1_golden_manifest_template() -> Dict[str, Any]:
    """
    Generate the 72-clip stratified v1 smoke/regression manifest.
    NOTE: 15 VN speakers (5 per band tier) is a v1 smoke harness (C(9,5)=126 multisets/tier).
    Expand to 30-50+ independent VN speakers for sub-slice p < 0.05 superiority claims.
    """
    clips: List[Dict[str, Any]] = []
    cid = 1

    for accent in ("en-US", "en-GB", "en-AU"):
        for spk_num in range(1, 6):
            clips.append({
                "clip_id": f"G72_{cid:03d}",
                "split": "native_control",
                "speaker_id": f"NAT_{accent.replace('-', '')}_{spk_num:02d}",
                "accent": accent,
                "mode": "scripted" if spk_num <= 3 else "free_speech",
                "band_tier": "native",
                "target_phenomena": [
                    "nasal_assimilation", "flapping", "dark_l", "weak_forms", "cluster_td_elision"
                ],
                "audio_path": "",
                "audio_sha256": "",
                "reference_text": "",
                "human_gold": {"utt_overall_100": 95.0, "word_error_flags": [], "phoneme_scores_012": []},
            })
            cid += 1

    tiers = [("low_4.0_5.5", 5), ("mid_6.0_7.0", 5), ("high_7.5_8.5", 5)]
    modes = ("scripted", "shadowing", "free_speech")
    for tier_name, n_spk in tiers:
        for s_idx in range(1, n_spk + 1):
            spk_id = f"VN_{tier_name}_{s_idx:02d}"
            for mode in modes:
                clips.append({
                    "clip_id": f"G72_{cid:03d}",
                    "split": "vn_l2_core",
                    "speaker_id": spk_id,
                    "accent": "auto",
                    "mode": mode,
                    "band_tier": tier_name,
                    "target_vn_errors": [
                        "coda_omission", "cluster_reduction", "dental_fricative", "final_voicing", "vowel_length"
                    ],
                    "audio_path": "",
                    "audio_sha256": "",
                    "reference_text": "",
                    "human_gold": {"utt_overall_100": None, "ielts_p_band": None, "word_error_flags": [], "phoneme_scores_012": []},
                })
                cid += 1

    stress_conditions = [
        "phone_mic_20cm", "room_reverb", "hanoi_ac_fan_noise",
        "low_snr_5_10db", "fast_slow_rate", "mild_clipping",
    ]
    for cond in stress_conditions:
        for idx in range(1, 3):
            clips.append({
                "clip_id": f"G72_{cid:03d}",
                "split": "acoustic_stress",
                "speaker_id": f"STRESS_{cond}_{idx:02d}",
                "stress_condition": cond,
                "accent": "auto",
                "mode": "scripted" if idx == 1 else "free_speech",
                "band_tier": "mid_6.0_7.0",
                "audio_path": "",
                "audio_sha256": "",
                "reference_text": "",
                "human_gold": {"utt_overall_100": None, "word_error_flags": []},
            })
            cid += 1

    return {
        "manifest_version": "golden_test_v1.0",
        "power_tier": "v1_smoke_regression (expand to 30-50+ VN speakers for sub-slice p<0.05)",
        "total_clips": len(clips),
        "splits": {"native_control": 15, "vn_l2_core": 45, "acoustic_stress": 12},
        "clips": clips,
    }


def verify_speaker_disjointness(
    train_speaker_ids: Sequence[str],
    dev_speaker_ids: Sequence[str],
    golden_speaker_ids: Sequence[str],
) -> Dict[str, Any]:
    tr, dv, gt = set(train_speaker_ids), set(dev_speaker_ids), set(golden_speaker_ids)
    leaks = {
        "train_x_golden": sorted(tr & gt),
        "dev_x_golden": sorted(dv & gt),
        "train_x_dev": sorted(tr & dv),
    }
    return {"passed": not any(leaks.values()), "leaks": leaks}


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_manifest_checksums(manifest: Dict[str, Any]) -> Dict[str, Any]:
    """Verify every populated clip's SHA-256 matches disk before running evaluation."""
    mismatches: List[Dict[str, str]] = []
    missing: List[str] = []
    checked = 0
    for clip in manifest.get("clips") or []:
        ap = (clip.get("audio_path") or "").strip()
        expected = (clip.get("audio_sha256") or "").strip().lower()
        if not ap:
            continue
        p = Path(ap)
        if not p.exists():
            missing.append(clip["clip_id"])
            continue
        actual = sha256_file(str(p)).lower()
        checked += 1
        if expected and actual != expected:
            mismatches.append({"clip_id": clip["clip_id"], "expected": expected, "actual": actual})
    return {
        "passed": not mismatches and not missing,
        "checked": checked,
        "missing": missing,
        "mismatches": mismatches,
    }


# ============================================================================
# 2. STANDARD PAIRED METRIC HELPERS
# ============================================================================

def metric_mae(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.mean(np.abs(y_pred - y_true)))


def metric_mbe(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.mean(y_pred - y_true))


def metric_f1(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    yt = np.asarray(y_true, dtype=bool)
    yp = np.asarray(y_pred, dtype=bool)
    tp = int(np.sum(yt & yp))
    fp = int(np.sum((~yt) & yp))
    fn = int(np.sum(yt & (~yp)))
    denom = 2 * tp + fp + fn
    return float((2 * tp) / denom) if denom > 0 else 0.0


def metric_far(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """False Alarm Rate: fraction of truly correct items (y_true==0) falsely flagged (y_pred==1)."""
    yt = np.asarray(y_true, dtype=bool)
    yp = np.asarray(y_pred, dtype=bool)
    neg = int(np.sum(~yt))
    return float(np.sum((~yt) & yp) / neg) if neg > 0 else 0.0


# ============================================================================
# 3. STATISTICAL SIGNIFICANCE TESTS (HARDENED)
# ============================================================================

def williams_test_dependent_corr(
    y_human: Sequence[float],
    y_ours: Sequence[float],
    y_baseline: Sequence[float],
    alternative: str = "two-sided",
    method: str = "pearson",
) -> Dict[str, Any]:
    """
    Hardened Williams' t-test (Steiger 1980) for dependent overlapping correlations
    r_12 = corr(human, ours) vs r_13 = corr(human, baseline).
    """
    yh = np.asarray(y_human, dtype=np.float64)
    yo = np.asarray(y_ours, dtype=np.float64)
    yb = np.asarray(y_baseline, dtype=np.float64)
    n = len(yh)
    if n <= 3:
        return {"n": int(n), "r_ours": None, "r_baseline": None, "delta_r": None, "t_stat": None, "p_value": None, "reason": "N_LE_3"}
    if np.std(yh) == 0.0 or np.std(yo) == 0.0 or np.std(yb) == 0.0:
        return {"n": int(n), "r_ours": None, "r_baseline": None, "delta_r": None, "t_stat": None, "p_value": None, "reason": "ZERO_VARIANCE"}

    if method == "spearman":
        r12 = float(stats.spearmanr(yh, yo).statistic)
        r13 = float(stats.spearmanr(yh, yb).statistic)
        r23 = float(stats.spearmanr(yo, yb).statistic)
    else:
        r12 = float(np.corrcoef(yh, yo)[0, 1])
        r13 = float(np.corrcoef(yh, yb)[0, 1])
        r23 = float(np.corrcoef(yo, yb)[0, 1])

    det_r = 1.0 - r12**2 - r13**2 - r23**2 + 2.0 * r12 * r13 * r23
    if det_r < 0.0:
        return {"n": int(n), "r_ours": round(r12, 4), "r_baseline": round(r13, 4), "delta_r": round(r12 - r13, 4), "t_stat": None, "p_value": None, "reason": "NEGATIVE_DET_R"}

    r_bar = 0.5 * (r12 + r13)
    denom_inner = (2.0 * (n - 1.0) / (n - 3.0)) * det_r + (r_bar**2) * ((1.0 - r23) ** 3)
    if denom_inner <= 1e-12:
        return {"n": int(n), "r_ours": round(r12, 4), "r_baseline": round(r13, 4), "delta_r": round(r12 - r13, 4), "t_stat": 0.0, "p_value": 1.0, "reason": "DEGENERATE_DENOM"}

    t_stat = float((r12 - r13) * math.sqrt(((n - 1.0) * (1.0 + r23)) / denom_inner))
    df = n - 3
    if alternative == "greater":
        p_val = float(1.0 - stats.t.cdf(t_stat, df=df))
    elif alternative == "less":
        p_val = float(stats.t.cdf(t_stat, df=df))
    else:
        p_val = float(2.0 * (1.0 - stats.t.cdf(abs(t_stat), df=df)))

    return {
        "n": int(n),
        "method": method,
        "alternative": alternative,
        "r_ours": round(r12, 4),
        "r_baseline": round(r13, 4),
        "delta_r": round(r12 - r13, 4),
        "t_stat": round(t_stat, 4),
        "p_value": round(p_val, 6),
        "reason": "OK",
    }


def exact_mcnemar_test(ours_correct: Sequence[bool], baseline_correct: Sequence[bool]) -> Dict[str, Any]:
    oc = np.asarray(ours_correct, dtype=bool)
    bc = np.asarray(baseline_correct, dtype=bool)
    b = int(np.sum(oc & (~bc)))
    c = int(np.sum((~oc) & bc))
    n_disc = b + c
    p_val = 1.0 if n_disc == 0 else float(stats.binomtest(min(b, c), n=n_disc, p=0.5, alternative="two-sided").pvalue)
    return {"ours_right_baseline_wrong": b, "ours_wrong_baseline_right": c, "p_two_sided": round(p_val, 6)}


def speaker_clustered_paired_bootstrap(
    speaker_ids: Sequence[str],
    y_human: Sequence[float],
    ours_preds: Sequence[float],
    baseline_preds: Sequence[float],
    metric_fn: Callable[[np.ndarray, np.ndarray], float],
    n_resamples: int = 10000,
    seed: int = 2027,
) -> Dict[str, Any]:
    """
    P0 FIXED: Draws ONE speaker-cluster index vector per replicate and applies it
    identically to `y_human`, `ours_preds`, and `baseline_preds`.
    `metric_fn(y_true_boot, y_pred_boot)` supports MAE, MBE, RMSE, F1_DW, FAR, ECE, QWK!
    """
    rng = np.random.default_rng(seed)
    spk_arr = np.asarray(speaker_ids)
    unique_spks = np.unique(spk_arr)
    idx_by_spk = {s: np.where(spk_arr == s)[0] for s in unique_spks}
    yh = np.asarray(y_human, dtype=np.float64)
    op = np.asarray(ours_preds, dtype=np.float64)
    bp = np.asarray(baseline_preds, dtype=np.float64)

    obs_ours = float(metric_fn(yh, op))
    obs_base = float(metric_fn(yh, bp))
    obs_delta = obs_ours - obs_base
    deltas = np.empty(n_resamples, dtype=np.float64)
    n_spk = len(unique_spks)
    for k in range(n_resamples):
        drawn = rng.choice(unique_spks, size=n_spk, replace=True)
        idxs = np.concatenate([idx_by_spk[s] for s in drawn])
        deltas[k] = float(metric_fn(yh[idxs], op[idxs]) - metric_fn(yh[idxs], bp[idxs]))

    ci_lo, ci_hi = np.percentile(deltas, [2.5, 97.5])
    return {
        "n_speakers": int(n_spk),
        "ours_metric": round(obs_ours, 4),
        "baseline_metric": round(obs_base, 4),
        "observed_delta": round(obs_delta, 4),
        "ci_95_low": round(float(ci_lo), 4),
        "ci_95_high": round(float(ci_hi), 4),
        "excludes_zero": bool(ci_lo > 0.0 or ci_hi < 0.0),
    }


def benjamini_hochberg_fdr(p_values: Sequence[float], q: float = 0.05) -> List[Dict[str, Any]]:
    m = len(p_values)
    if m == 0:
        return []
    indexed = sorted(enumerate(p_values), key=lambda x: x[1])
    max_pass_rank = 0
    for rank, (_, p) in enumerate(indexed, start=1):
        if p <= (rank / m) * q:
            max_pass_rank = rank
    passed = {indexed[r - 1][0] for r in range(1, max_pass_rank + 1)}
    return [{"index": i, "p_value": round(float(p), 6), "fdr_significant": i in passed} for i, p in enumerate(p_values)]


def compute_ece(probs: Sequence[float], labels: Sequence[int], n_bins: int = 10) -> float:
    p = np.clip(np.asarray(probs, dtype=np.float64), 0.0, 1.0)
    y = np.asarray(labels, dtype=np.float64)
    if len(p) == 0:
        return 0.0
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        mask = (p >= bins[i]) & (p < bins[i + 1] if i < n_bins - 1 else p <= bins[i + 1])
        if np.any(mask):
            ece += (np.sum(mask) / len(p)) * abs(float(np.mean(y[mask])) - float(np.mean(p[mask])))
    return round(float(ece), 4)


# ============================================================================
# 4. CI/CD "BEAT AZURE" SHIP GATES (ACCURACY + OPS + STRESS DRIFT + HFL HEALTH)
# ============================================================================

@dataclass
class BenchmarkMetrics:
    native_word_far: float
    scripted_mdd_f1: float
    free_speech_precision: float
    azure_free_speech_precision: float
    phone_pcc: float
    word_acc_pcc: float
    utt_overall_pcc: float
    mbe_100: float
    smd: float
    low_band_mae: float
    ece: float
    p95_latency_sec: float = 1.5
    error_rate: float = 0.0
    hfl_low_conf_rate_low_band: float = 0.0
    stress_max_abs_utt_delta: float = 0.0
    stress_max_far_delta: float = 0.0


def evaluate_ship_gates(m: BenchmarkMetrics, stage: str = "production") -> Dict[str, Any]:
    if stage == "v1":
        checks = {
            "native_word_far <= 0.050": m.native_word_far <= 0.050,
            "scripted_mdd_f1 >= 0.750": m.scripted_mdd_f1 >= 0.750,
            "phone_pcc >= 0.58": m.phone_pcc >= 0.58,
            "word_acc_pcc >= 0.58": m.word_acc_pcc >= 0.58,
            "utt_overall_pcc >= 0.78": m.utt_overall_pcc >= 0.78,
            "|mbe_100| <= 5.0": abs(m.mbe_100) <= 5.0,
            "low_band_mae <= 15.0": m.low_band_mae <= 15.0,
            "ece <= 0.06": m.ece <= 0.06,
            "p95_latency_sec <= 2.5": m.p95_latency_sec <= 2.5,
            "error_rate <= 0.005": m.error_rate <= 0.005,
            "hfl_low_conf_rate_low_band <= 0.15": m.hfl_low_conf_rate_low_band <= 0.15,
            "stress_max_abs_utt_delta <= 5.0": m.stress_max_abs_utt_delta <= 5.0,
            "stress_max_far_delta <= 0.02": m.stress_max_far_delta <= 0.02,
        }
    else:
        checks = {
            "native_word_far <= 0.035": m.native_word_far <= 0.035,
            "scripted_mdd_f1 >= 0.750": m.scripted_mdd_f1 >= 0.750,
            "free_speech_prec >= 2x Azure": m.free_speech_precision >= 2.0 * max(1e-6, m.azure_free_speech_precision),
            "phone_pcc >= 0.63": m.phone_pcc >= 0.63,
            "word_acc_pcc >= 0.62": m.word_acc_pcc >= 0.62,
            "utt_overall_pcc >= 0.80": m.utt_overall_pcc >= 0.80,
            "|mbe_100| <= 3.5": abs(m.mbe_100) <= 3.5,
            "|smd| < 0.20": abs(m.smd) < 0.20,
            "low_band_mae <= 15.0": m.low_band_mae <= 15.0,
            "ece <= 0.04": m.ece <= 0.04,
            "p95_latency_sec <= 2.0": m.p95_latency_sec <= 2.0,
            "error_rate <= 0.001": m.error_rate <= 0.001,
            "hfl_low_conf_rate_low_band <= 0.10": m.hfl_low_conf_rate_low_band <= 0.10,
            "stress_max_abs_utt_delta <= 5.0": m.stress_max_abs_utt_delta <= 5.0,
            "stress_max_far_delta <= 0.02": m.stress_max_far_delta <= 0.02,
        }
    return {
        "stage": stage,
        "all_passed": all(checks.values()),
        "passed_count": sum(1 for v in checks.values() if v),
        "total_gates": len(checks),
        "gates": checks,
    }


if __name__ == "__main__":
    manifest = build_v1_golden_manifest_template()
    out_path = Path("golden_test_v1_manifest.json")
    out_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Generated {out_path} with {manifest['total_clips']} stratified clips.")
