"""
IELTS Speaking ASA — Reference Mathematical Scoring, Normalization & Calibration Engine (v2.0)

Implements the core mathematical primitives specified in:
- 05_p_pronunciation_phonetics_spec.md (Lobanov/Nearey/Semitone/ERB normalization, rhythm metrics)
- 06_psychometrics_scoring_calibration_math.md (Conjunctive gating, CORN/EMD ordinal losses,
  Pronunciation odd-band bridging, Band 0-3 hard floor, variance matching, psychometric QA metrics)
"""

from __future__ import annotations
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple
import math
import numpy as np


# ==============================================================================
# 1. SPEAKER ACOUSTIC NORMALIZATION (LOBANOV, NEAREY-1, SEMITONES, ERB)
# ==============================================================================

def lobanov_normalize(formant_hz: np.ndarray) -> np.ndarray:
    """Lobanov (1971) vowel-extrinsic, formant-intrinsic z-score normalization."""
    arr = np.asarray(formant_hz, dtype=np.float64)
    if arr.size < 2:
        raise ValueError("Lobanov normalization requires >= 2 vowel tokens pooled per speaker.")
    std = np.std(arr, ddof=1)
    if std < 1e-8:
        return np.zeros_like(arr)
    return (arr - np.mean(arr)) / std


def nearey1_normalize(formant_hz: np.ndarray) -> np.ndarray:
    """Nearey-1 (1977) log-mean formant-intrinsic normalization."""
    arr = np.asarray(formant_hz, dtype=np.float64)
    if np.any(arr <= 0):
        raise ValueError("Formant frequencies must be strictly positive (Hz).")
    log_f = np.log(arr)
    return log_f - np.mean(log_f)


def hz_to_semitones(f0_hz: np.ndarray, f_ref: float = 100.0) -> np.ndarray:
    """Nolan (2003) semitone pitch scale relative to reference frequency f_ref."""
    arr = np.asarray(f0_hz, dtype=np.float64)
    if np.any(arr <= 0) or f_ref <= 0:
        raise ValueError("Frequencies and f_ref must be strictly positive.")
    return 12.0 * np.log2(arr / f_ref)


def hz_to_erb_rate(f0_hz: np.ndarray) -> np.ndarray:
    """Moore & Glasberg / Hermes & van Gestel ERB-rate scale."""
    arr = np.asarray(f0_hz, dtype=np.float64)
    if np.any(arr <= 0):
        raise ValueError("Frequencies must be strictly positive.")
    return 11.17 * np.log((arr + 312.0) / (arr + 14680.0)) + 43.0


# ==============================================================================
# 2. SPEECH RHYTHM METRICS (%V, VarcoV, nPVI-V) — WHITE & MATTYS (2007)
# ==============================================================================

def compute_rhythm_metrics(
    vocalic_durations_ms: np.ndarray,
    consonantal_durations_ms: np.ndarray,
) -> Dict[str, float]:
    """Computes rate-safe rhythm metrics (%V, VarcoV, nPVI-V)."""
    v = np.asarray(vocalic_durations_ms, dtype=np.float64)
    c = np.asarray(consonantal_durations_ms, dtype=np.float64)
    if v.size < 2 or c.size < 1:
        raise ValueError("Need >= 2 vocalic intervals and >= 1 consonantal interval.")

    pct_v = 100.0 * np.sum(v) / (np.sum(v) + np.sum(c))
    varco_v = 100.0 * (np.std(v, ddof=1) / np.mean(v))
    diffs = np.abs(v[:-1] - v[1:])
    means = 0.5 * (v[:-1] + v[1:])
    npvi_v = 100.0 * float(np.mean(diffs / np.maximum(means, 1e-8)))

    return {"pct_v": float(pct_v), "varco_v": float(varco_v), "npvi_v": npvi_v}


# ==============================================================================
# 3. DIFFERENTIABLE CONJUNCTIVE GATING (OFFICIAL IELTS NOTE i)
# ==============================================================================

def generalized_power_mean(
    scores: np.ndarray,
    weights: Optional[np.ndarray] = None,
    p: float = -4.0,
    eps: float = 1e-4,
) -> float:
    """
    Generalized Power Mean M_p(s; w) = (sum w_k * s_k^p)^(1/p).
    p < 0 enforces conjunctive bottleneck gating (Note i).
    """
    s = np.clip(np.asarray(scores, dtype=np.float64), eps, 1.0)
    if weights is None:
        w = np.full(s.shape, 1.0 / s.size, dtype=np.float64)
    else:
        w = np.asarray(weights, dtype=np.float64)
        w = w / np.sum(w)
    if abs(p) < 1e-6:
        return float(np.exp(np.sum(w * np.log(s))))
    return float(np.power(np.sum(w * np.power(s, p)), 1.0 / p))


def soft_min(values: np.ndarray, tau: float = 0.5) -> float:
    """Log-sum-exp smooth minimum for continuous band sub-scores."""
    v = np.asarray(values, dtype=np.float64)
    m = np.min(v)
    return float(m - tau * np.log(np.mean(np.exp(-(v - m) / tau))))


# ==============================================================================
# 4. ORDINAL REGRESSION LOSSES (CORN & 1D EARTH MOVER'S DISTANCE)
# ==============================================================================

def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -40.0, 40.0)))


def corn_loss_and_expected_band(
    logits: np.ndarray,
    targets: np.ndarray,
    num_classes: int = 10,
) -> Tuple[float, np.ndarray]:
    """
    CORN (Shi, Cao & Raschka, 2023) conditional ordinal loss & expected band score.
    logits: shape (N, K-1) representing P(y > r_k | y > r_{k-1}).
    targets: integer bands in {0, ..., K-1}, shape (N,).
    """
    N, K_minus_1 = logits.shape
    assert K_minus_1 == num_classes - 1
    probs_cond = _sigmoid(logits)

    total_loss = 0.0
    total_count = 0
    for k in range(K_minus_1):
        # Conditional subset S_k: y > k - 1 (i.e. y >= k)
        mask = targets >= k
        if not np.any(mask):
            continue
        y_bin = (targets[mask] > k).astype(np.float64)
        p_k = np.clip(probs_cond[mask, k], 1e-7, 1.0 - 1e-7)
        bce = -(y_bin * np.log(p_k) + (1.0 - y_bin) * np.log(1.0 - p_k))
        total_loss += float(np.sum(bce))
        total_count += int(np.sum(mask))

    loss = total_loss / max(total_count, 1)
    # Chain rule: P(y > k) = prod_{j=0..k} P(y > j | y > j-1)
    uncond_gt = np.cumprod(probs_cond, axis=1)
    expected_band = np.sum(uncond_gt, axis=1)
    return loss, expected_band


def emd_1d_loss(pred_probs: np.ndarray, target_probs: np.ndarray, q: int = 2) -> float:
    """1D Earth Mover's Distance (CDF L_q distance) over ordered band classes."""
    cdf_pred = np.cumsum(pred_probs, axis=-1)[..., :-1]
    cdf_true = np.cumsum(target_probs, axis=-1)[..., :-1]
    return float(np.mean(np.sum(np.abs(cdf_pred - cdf_true) ** q, axis=-1)))


# ==============================================================================
# 5. BAND 0-3 FLOOR GATE & PRONUNCIATION ODD-BAND BRIDGING STATE MACHINE
# ==============================================================================

@dataclass
class FloorGateInput:
    candidate_speech_sec: float
    non_memorized_intelligible_word_types: int
    memorized_ratio: float
    non_memorized_finite_as_units: int


def evaluate_band_0_to_3_cap(inp: FloorGateInput) -> Optional[int]:
    """Returns a hard upper-band cap (0, 1, or 2) if non-scorable / Band 0-2 triggers."""
    if inp.candidate_speech_sec <= 0.1:
        return 0
    if inp.non_memorized_intelligible_word_types < 5 or inp.memorized_ratio >= 0.90:
        return 1
    if inp.non_memorized_finite_as_units == 0:
        return 2
    return None


def pronunciation_odd_band_bridging(
    feature_satisfactions: Dict[int, List[float]],
    tau_full: float = 0.75,
    gamma_feature: float = 0.65,
    theta_partial: float = 0.40,
) -> int:
    """
    Implements official IELTS Pronunciation conjunctive odd-band bridging (Bands 3, 5, 7).
    feature_satisfactions maps band {2, 4, 6, 8, 9} -> list of positive-feature probabilities in [0, 1].
    """
    def fits_all(band: int) -> bool:
        vals = feature_satisfactions.get(band, [0.0])
        return generalized_power_mean(np.array(vals), p=-4.0) >= tau_full

    def partial_ratio(band: int) -> float:
        vals = feature_satisfactions.get(band, [0.0])
        return float(np.mean([1.0 if v >= gamma_feature else 0.0 for v in vals]))

    if fits_all(9):
        return 9
    if fits_all(8):
        return 8
    if fits_all(6):
        return 7 if partial_ratio(8) >= theta_partial else 6
    if fits_all(4):
        return 5 if partial_ratio(6) >= theta_partial else 4
    if partial_ratio(2) >= theta_partial and partial_ratio(4) >= theta_partial:
        return 3
    if partial_ratio(2) >= theta_partial:
        return 2
    return 1


def aggregate_speaking_band(
    fc: int,
    lr: int,
    gra: int,
    p: int,
    rounding_mode: str = "half_up_nearest_half",
) -> float:
    """
    Aggregates 4 integer analytic criterion bands into a Speaking band score.
    NOTE: Official ielts.org publishes .25/.75 rounding for Overall 4-skill only;
    criterion-to-Speaking rounding is exposed here as a configurable policy.
    """
    mean_val = (fc + lr + gra + p) / 4.0
    if rounding_mode == "half_up_nearest_half":
        return math.floor(mean_val * 2.0 + 0.5) / 2.0
    if rounding_mode == "floor_half":
        return math.floor(mean_val * 2.0) / 2.0
    if rounding_mode == "nearest_integer":
        return float(math.floor(mean_val + 0.5))
    raise ValueError(f"Unknown rounding_mode: {rounding_mode}")


# ==============================================================================
# 6. POST-HOC CALIBRATION & PSYCHOMETRIC RELEASE-GATE EVALUATOR
# ==============================================================================

def variance_match_calibrate(
    raw_preds: np.ndarray,
    human_cal_mean: float,
    human_cal_std: float,
    pred_cal_mean: float,
    pred_cal_std: float,
) -> np.ndarray:
    """Affine variance matching to fix regression-to-the-mean ICC compression."""
    scale = human_cal_std / max(pred_cal_std, 1e-8)
    return np.clip(human_cal_mean + scale * (raw_preds - pred_cal_mean), 0.0, 9.0)


def quadratic_weighted_kappa(y_true: np.ndarray, y_pred: np.ndarray, min_band: int = 0, max_band: int = 9) -> float:
    """Computes Quadratically Weighted Kappa (QWK) on integer-rounded bands."""
    yt = np.rint(y_true).astype(int)
    yp = np.rint(y_pred).astype(int)
    n_classes = max_band - min_band + 1
    O = np.zeros((n_classes, n_classes), dtype=np.float64)
    for t, p in zip(yt, yp):
        O[t - min_band, p - min_band] += 1.0
    hist_t = np.sum(O, axis=1)
    hist_p = np.sum(O, axis=0)
    E = np.outer(hist_t, hist_p) / max(np.sum(O), 1.0)
    idx = np.arange(n_classes)
    W = ((idx[:, None] - idx[None, :]) ** 2) / float((n_classes - 1) ** 2)
    denom = float(np.sum(W * E))
    return 1.0 - (float(np.sum(W * O)) / denom) if denom > 0 else 0.0


def icc_2_1_absolute(y_human: np.ndarray, y_machine: np.ndarray) -> float:
    """Two-way random, single-measure, absolute-agreement ICC(2,1)."""
    X = np.column_stack([y_human, y_machine]).astype(np.float64)
    n, k = X.shape
    mean_total = np.mean(X)
    row_means = np.mean(X, axis=1)
    col_means = np.mean(X, axis=0)

    ss_rows = k * np.sum((row_means - mean_total) ** 2)
    ss_cols = n * np.sum((col_means - mean_total) ** 2)
    ss_total = np.sum((X - mean_total) ** 2)
    ss_err = ss_total - ss_rows - ss_cols

    ms_r = ss_rows / max(n - 1, 1)
    ms_c = ss_cols / max(k - 1, 1)
    ms_e = ss_err / max((n - 1) * (k - 1), 1)
    denom = ms_r + (k - 1) * ms_e + k * (ms_c - ms_e) / n
    return float((ms_r - ms_e) / denom) if denom > 0 else 0.0


def psychometric_release_audit(y_human: np.ndarray, y_machine: np.ndarray) -> Dict[str, object]:
    """Evaluates Williamson et al. (2012) & Wang & von Davier (2014) ship-gate criteria."""
    yh = np.asarray(y_human, dtype=np.float64)
    ym = np.asarray(y_machine, dtype=np.float64)
    r = float(np.corrcoef(yh, ym)[0, 1])
    qwk = quadratic_weighted_kappa(yh, ym)
    icc = icc_2_1_absolute(yh, ym)
    sd_h = float(np.std(yh, ddof=1))
    sd_m = float(np.std(ym, ddof=1))
    sd_ratio = sd_h / max(sd_m, 1e-8)
    pooled_sd = math.sqrt(0.5 * (sd_h ** 2 + sd_m ** 2))
    smd = float((np.mean(ym) - np.mean(yh)) / max(pooled_sd, 1e-8))
    mae = float(np.mean(np.abs(ym - yh)))

    return {
        "pearson_r": round(r, 4),
        "qwk": round(qwk, 4),
        "icc_2_1_absolute": round(icc, 4),
        "sd_ratio_human_over_as": round(sd_ratio, 4),
        "smd": round(smd, 4),
        "mae": round(mae, 4),
        "passes_ship_gates": bool(
            r >= 0.70
            and qwk >= 0.70
            and (2.0 / 3.0) <= sd_ratio <= 1.50
            and abs(smd) <= 0.15
        ),
    }


if __name__ == "__main__":
    # Self-test suite verifying all mathematical primitives
    assert np.allclose(np.mean(lobanov_normalize(np.array([300, 450, 700]))), 0.0)
    assert np.allclose(hz_to_semitones(np.array([100.0, 200.0]), f_ref=100.0), [0.0, 12.0])
    rhythm = compute_rhythm_metrics(np.array([60, 140, 55, 150]), np.array([80, 90, 85]))
    assert 35.0 < rhythm["pct_v"] < 70.0 and rhythm["varco_v"] > 40.0

    # Conjunctive gating: one low feature drags down power mean far more than arithmetic mean
    arith = float(np.mean([0.95, 0.92, 0.30]))
    conj = generalized_power_mean(np.array([0.95, 0.92, 0.30]), p=-4.0)
    assert conj < 0.45 < arith

    # CORN ordinal loss & expected band
    rng = np.random.default_rng(42)
    logits = rng.normal(0.0, 1.0, size=(16, 9))
    targets = rng.integers(0, 10, size=16)
    loss, exp_bands = corn_loss_and_expected_band(logits, targets)
    assert loss > 0.0 and exp_bands.shape == (16,)

    # Pronunciation Band 7 bridging (all Band 6 + partial Band 8)
    p_band = pronunciation_odd_band_bridging({
        2: [0.95, 0.95],
        4: [0.90, 0.92],
        6: [0.85, 0.88, 0.82],
        8: [0.80, 0.75, 0.30, 0.25],
        9: [0.20, 0.15],
    })
    assert p_band == 7

    # Psychometric release audit
    yh = np.array([4, 5, 5, 6, 6, 7, 7, 8, 8, 9], dtype=float)
    ym_compressed = np.array([5.5, 5.8, 6.0, 6.1, 6.3, 6.6, 6.8, 7.0, 7.2, 7.4])
    ym_cal = variance_match_calibrate(
        ym_compressed, np.mean(yh), np.std(yh, ddof=1),
        np.mean(ym_compressed), np.std(ym_compressed, ddof=1),
    )
    audit_raw = psychometric_release_audit(yh, ym_compressed)
    audit_cal = psychometric_release_audit(yh, ym_cal)
    assert not audit_raw["passes_ship_gates"]
    assert audit_cal["passes_ship_gates"]
    print("ALL SELF-TESTS PASSED:", {"raw": audit_raw, "calibrated": audit_cal})