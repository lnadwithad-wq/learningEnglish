"""
calibrate_pronunciation.py

Research-grounded batch extraction & speaker-grouped cross-validation calibration
for Mandy's 2027 IELTS Speaking GPU engine (modal_speech_engine.py v2.1+).

Zero magic constants · Zero speaker leakage · Pure NumPy + SciPy (no sklearn required).

Usage:
  1. Prepare a manifest CSV with columns:
       clip_id,speaker_id,audio_path,human_band[,elsa_pct,override_transcript,accent,part]
  2. Extract features from your deployed Modal endpoint (cached to JSONL):
       python3 calibrate_pronunciation.py --extract \
         --manifest ielts_clips.csv \
         --modal-url https://<your-modal-app>.modal.run \
         --cache features_cache.jsonl
  3. Fit & cross-validate Ridge + Ordinal Logistic calibration models:
       python3 calibrate_pronunciation.py --fit \
         --cache features_cache.jsonl \
         --target human_band \
         --out pronunciation_calibration_v1.json
  4. Verify locally with synthetic data:
       python3 calibrate_pronunciation.py --self-test
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from scipy import optimize, stats

# Core segmental + intelligibility + rhythm feature set emitted by modal_speech_engine.py v2.1
DEFAULT_PRON_FEATURES: List[str] = [
    "gop_max_logit_mean",
    "gop_max_logit_p10",
    "gop_ctc_align_mean",
    "gop_ctc_align_p10",
    "pp_af_mean",
    "pp_af_p10",
    "pp_af_neg_rate",
    "hfl_error_rate",
    "low_conf_rate",
    "varco_v",
    "varco_c",
    "npvi_v",
    "npvi_c",
    "pct_v",
    "semitone_span_p05_p95",
]

# Compact segmental-only subset (recommended when N < 60 to avoid overfitting)
COMPACT_SEGMENTAL_FEATURES: List[str] = [
    "gop_max_logit_p10",
    "gop_ctc_align_mean",
    "pp_af_p10",
    "pp_af_neg_rate",
    "hfl_error_rate",
    "varco_v",
    "varco_c",
]

RIDGE_ALPHAS: List[float] = [0.1, 0.5, 1.0, 2.0, 5.0, 10.0, 25.0, 50.0, 100.0]


# ============================================================================
# METRICS & SPEAKER-GROUPED CROSS-VALIDATION
# ============================================================================

def round_to_half_band(val: np.ndarray) -> np.ndarray:
    return np.clip(np.round(val * 2.0) / 2.0, 1.0, 9.0)


def quadratic_weighted_kappa(y_true: np.ndarray, y_pred: np.ndarray, step: float = 0.5) -> float:
    """Compute exact Quadratic Weighted Kappa (QWK) on discrete IELTS band steps (0.5 or 1.0)."""
    yt = np.round(y_true / step).astype(int)
    yp = np.round(y_pred / step).astype(int)
    lo = int(min(yt.min(), yp.min()))
    hi = int(max(yt.max(), yp.max()))
    k = hi - lo + 1
    if k <= 1:
        return 0.0

    O = np.zeros((k, k), dtype=np.float64)
    for a, b in zip(yt - lo, yp - lo):
        O[a, b] += 1.0
    n = float(len(yt))
    hist_t = O.sum(axis=1)
    hist_p = O.sum(axis=0)
    E = np.outer(hist_t, hist_p) / max(1.0, n)

    idx = np.arange(k, dtype=np.float64)
    W = ((idx[:, None] - idx[None, :]) ** 2) / float((k - 1) ** 2)
    denom = float(np.sum(W * E))
    if denom <= 1e-12:
        return 0.0
    return float(1.0 - float(np.sum(W * O)) / denom)


def make_speaker_group_folds(speaker_ids: List[str], n_splits: int = 5) -> List[Tuple[np.ndarray, np.ndarray]]:
    """
    Deterministic greedy balanced GroupKFold by speaker_id.
    Guarantees zero speaker overlap between training and validation folds.
    """
    counts: Dict[str, List[int]] = {}
    for idx, spk in enumerate(speaker_ids):
        counts.setdefault(str(spk), []).append(idx)

    n_unique = len(counts)
    k = min(n_splits, n_unique)
    if k < 2:
        raise ValueError(f"Need at least 2 unique speakers for grouped CV; got {n_unique}")

    sorted_spks = sorted(counts.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    fold_buckets: List[List[int]] = [[] for _ in range(k)]
    for _spk, idxs in sorted_spks:
        smallest = min(range(k), key=lambda f: len(fold_buckets[f]))
        fold_buckets[smallest].extend(idxs)

    all_idx = set(range(len(speaker_ids)))
    folds: List[Tuple[np.ndarray, np.ndarray]] = []
    for f in range(k):
        val_idx = np.array(sorted(fold_buckets[f]), dtype=int)
        tr_idx = np.array(sorted(all_idx - set(fold_buckets[f])), dtype=int)
        folds.append((tr_idx, val_idx))
    return folds


def _standardize_fit(X: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Fit column median-imputation + z-score scaler strictly on training fold."""
    medians = np.nanmedian(X, axis=0)
    medians = np.where(np.isnan(medians), 0.0, medians)
    X_imp = np.where(np.isnan(X), medians[None, :], X)
    means = np.mean(X_imp, axis=0)
    stds = np.std(X_imp, axis=0)
    stds = np.where(stds < 1e-8, 1.0, stds)
    return medians, means, stds


def _standardize_transform(X: np.ndarray, medians: np.ndarray, means: np.ndarray, stds: np.ndarray) -> np.ndarray:
    X_imp = np.where(np.isnan(X), medians[None, :], X)
    return (X_imp - means[None, :]) / stds[None, :]


# ============================================================================
# MODELS: REGULARIZED RIDGE & CUMULATIVE-LINK ORDINAL LOGISTIC
# ============================================================================

def fit_ridge(X_std: np.ndarray, y: np.ndarray, alpha: float) -> Tuple[np.ndarray, float]:
    """Closed-form L2-regularized linear regression (intercept unpenalized)."""
    n, d = X_std.shape
    y_mean = float(np.mean(y))
    y_c = y - y_mean
    A = X_std.T @ X_std + float(alpha) * np.eye(d, dtype=np.float64)
    w = np.linalg.solve(A, X_std.T @ y_c)
    return w, y_mean


def predict_ridge(X_std: np.ndarray, w: np.ndarray, intercept: float) -> np.ndarray:
    return X_std @ w + intercept


def fit_ordinal_logistic(
    X_std: np.ndarray,
    y_classes: np.ndarray,
    class_values: np.ndarray,
    l2_reg: float = 1.0,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Cumulative-link (proportional odds) ordinal logistic regression with L2 penalty on weights.
    Parameterizes thresholds as tau_0, tau_0 + exp(d_1), ... to guarantee strict monotonicity.
    """
    n, d = X_std.shape
    K = len(class_values)
    if K < 2:
        return np.zeros(d), np.array([])

    val_to_idx = {float(v): i for i, v in enumerate(class_values)}
    y_idx = np.array([val_to_idx[float(v)] for v in y_classes], dtype=int)

    def _unpack(params: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        w = params[:d]
        t0 = params[d]
        if K == 2:
            taus = np.array([t0], dtype=np.float64)
        else:
            gaps = np.exp(np.clip(params[d + 1 :], -10.0, 10.0))
            taus = np.concatenate([[t0], t0 + np.cumsum(gaps)])
        return w, taus

    def _sigmoid(z: np.ndarray) -> np.ndarray:
        z_c = np.clip(z, -30.0, 30.0)
        return 1.0 / (1.0 + np.exp(-z_c))

    def _nll(params: np.ndarray) -> float:
        w, taus = _unpack(params)
        eta = X_std @ w
        cum_probs = _sigmoid(taus[None, :] - eta[:, None])
        p_first = cum_probs[:, :1]
        p_mid = np.diff(cum_probs, axis=1) if K > 2 else np.empty((n, 0))
        p_last = 1.0 - cum_probs[:, -1:]
        probs = np.hstack([p_first, p_mid, p_last])
        p_true = np.clip(probs[np.arange(n), y_idx], 1e-12, 1.0)
        loss = -float(np.mean(np.log(p_true))) + 0.5 * float(l2_reg) * float(np.sum(w ** 2)) / max(1, n)
        return loss

    init = np.zeros(d + (K - 1), dtype=np.float64)
    cum_emp = np.cumsum(np.bincount(y_idx, minlength=K)[:-1]) / max(1.0, float(n))
    cum_emp = np.clip(cum_emp, 0.02, 0.98)
    init_taus = np.log(cum_emp / (1.0 - cum_emp))
    init[d] = init_taus[0]
    if K > 2:
        diffs = np.maximum(0.05, np.diff(init_taus))
        init[d + 1 :] = np.log(diffs)

    res = optimize.minimize(_nll, init, method="L-BFGS-B", options={"maxiter": 400})
    return _unpack(res.x)


def predict_ordinal_expected(X_std: np.ndarray, w: np.ndarray, taus: np.ndarray, class_values: np.ndarray) -> np.ndarray:
    """Expected IELTS band E[Y | x] = sum_k class_values[k] * P(Y = k | x)."""
    n = X_std.shape[0]
    K = len(class_values)
    eta = X_std @ w
    z = np.clip(taus[None, :] - eta[:, None], -30.0, 30.0)
    cum_probs = 1.0 / (1.0 + np.exp(-z))
    p_first = cum_probs[:, :1]
    p_mid = np.diff(cum_probs, axis=1) if K > 2 else np.empty((n, 0))
    p_last = 1.0 - cum_probs[:, -1:]
    probs = np.hstack([p_first, p_mid, p_last])
    return probs @ class_values


# ============================================================================
# EXTRACTION & EVALUATION PIPELINE
# ============================================================================

def extract_batch_from_modal(manifest_path: Path, modal_url: str, cache_path: Path, timeout_sec: float = 120.0) -> None:
    import httpx

    existing: Dict[str, Dict[str, Any]] = {}
    if cache_path.exists():
        for line in cache_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                existing[str(rec["clip_id"])] = rec

    url = modal_url.rstrip("/") + "/analyze"
    with manifest_path.open("r", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))

    print(f"[extract] {len(rows)} clips in manifest; {len(existing)} already cached in {cache_path}")
    added = 0
    with cache_path.open("a", encoding="utf-8") as out_fh, httpx.Client(timeout=timeout_sec) as client:
        for row in rows:
            cid = str(row["clip_id"]).strip()
            if cid in existing:
                continue
            audio_p = Path(row["audio_path"]).expanduser()
            if not audio_p.exists():
                print(f"  [SKIP] missing audio: {audio_p}", file=sys.stderr)
                continue
            data: Dict[str, str] = {
                "part": row.get("part") or "part2",
                "accent": row.get("accent") or "auto",
                "mode": "free_speech",
            }
            if row.get("override_transcript"):
                data["override_transcript"] = row["override_transcript"]

            with audio_p.open("rb") as af:
                files = {"audio": (audio_p.name, af, "application/octet-stream")}
                resp = client.post(url, data=data, files=files)
                resp.raise_for_status()
                payload = resp.json()

            cal = (payload.get("speaking_telemetry") or {}).get("calibration_features") or {}
            record = {
                "clip_id": cid,
                "speaker_id": str(row.get("speaker_id") or cid).strip(),
                "human_band": float(row["human_band"]) if row.get("human_band") not in (None, "") else None,
                "elsa_pct": float(row["elsa_pct"]) if row.get("elsa_pct") not in (None, "") else None,
                "schema_version": payload.get("schema_version"),
                "vocab_sha256": payload.get("vocab_sha256"),
                "locked_accent_profile": payload.get("locked_accent_profile"),
                "calibration_features": cal,
            }
            out_fh.write(json.dumps(record, ensure_ascii=False) + "\n")
            out_fh.flush()
            added += 1
            print(f"  [OK] {cid} (speaker={record['speaker_id']}, band={record['human_band']}, pp_af_p10={cal.get('pp_af_p10')})")
    print(f"[extract] Done. Added {added} new clips.")


def evaluate_metrics(y_true: np.ndarray, y_pred: np.ndarray, is_band: bool = True) -> Dict[str, float]:
    r_val = float(stats.pearsonr(y_true, y_pred)[0]) if len(y_true) >= 3 and np.std(y_pred) > 1e-8 else 0.0
    rho_val = float(stats.spearmanr(y_true, y_pred)[0]) if len(y_true) >= 3 and np.std(y_pred) > 1e-8 else 0.0
    mae = float(np.mean(np.abs(y_true - y_pred)))
    rmse = float(np.sqrt(np.mean((y_true - y_pred) ** 2)))
    out = {
        "pearson_r": round(r_val, 4),
        "spearman_rho": round(rho_val, 4),
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
    }
    if is_band:
        y_half = round_to_half_band(y_pred)
        out["qwk_half_band"] = round(quadratic_weighted_kappa(y_true, y_half, step=0.5), 4)
        out["within_0_5_band_pct"] = round(100.0 * float(np.mean(np.abs(y_true - y_pred) <= 0.5)), 1)
    return out


def run_calibration_fit(
    records: List[Dict[str, Any]],
    target_key: str = "human_band",
    feature_names: Optional[List[str]] = None,
    n_splits: int = 5,
) -> Dict[str, Any]:
    valid = [r for r in records if r.get(target_key) is not None and isinstance(r.get("calibration_features"), dict)]
    if len(valid) < 6:
        raise ValueError(f"Need at least 6 labeled clips to run CV; got {len(valid)}")

    vocab_hashes = {r.get("vocab_sha256") for r in valid if r.get("vocab_sha256")}
    if len(vocab_hashes) > 1:
        raise ValueError(f"Mixed vocab_sha256 detected in cache: {sorted(vocab_hashes)}. Re-extract with a single acoustic model!")

    speakers = [str(r.get("speaker_id") or r["clip_id"]) for r in valid]
    n_unique_speakers = len(set(speakers))
    if n_unique_speakers < 30:
        print(
            f"[WARNING] Only {n_unique_speakers} unique speakers ({len(valid)} clips). "
            f"Reliable IELTS calibration requires N=60-90 unique speakers across Bands 4-9; "
            f"using compact feature subset to limit overfitting.",
            file=sys.stderr,
        )

    if feature_names is None:
        feature_names = COMPACT_SEGMENTAL_FEATURES if n_unique_speakers < 50 else DEFAULT_PRON_FEATURES

    raw_X = np.array(
        [
            [
                float(r["calibration_features"][f])
                if r["calibration_features"].get(f) is not None
                else np.nan
                for f in feature_names
            ]
            for r in valid
        ],
        dtype=np.float64,
    )
    keep_mask = [not np.all(np.isnan(raw_X[:, j])) for j in range(raw_X.shape[1])]
    feature_names = [f for f, keep in zip(feature_names, keep_mask) if keep]
    X = raw_X[:, keep_mask]
    y = np.array([float(r[target_key]) for r in valid], dtype=np.float64)
    is_band = (target_key == "human_band")

    univariate: Dict[str, Dict[str, float]] = {}
    for j, fname in enumerate(feature_names):
        col = X[:, j]
        ok = ~np.isnan(col)
        if np.sum(ok) >= 3 and np.std(col[ok]) > 1e-8:
            pr = float(stats.pearsonr(col[ok], y[ok])[0])
            sr = float(stats.spearmanr(col[ok], y[ok])[0])
        else:
            pr, sr = 0.0, 0.0
        univariate[fname] = {"pearson_r": round(pr, 4), "spearman_rho": round(sr, 4), "n_valid": int(np.sum(ok))}

    folds = make_speaker_group_folds(speakers, n_splits=n_splits)

    best_alpha, best_ridge_rmse, best_ridge_oof = RIDGE_ALPHAS[0], float("inf"), np.zeros_like(y)
    for alpha in RIDGE_ALPHAS:
        oof = np.zeros_like(y)
        for tr_idx, val_idx in folds:
            med, mu, sd = _standardize_fit(X[tr_idx])
            X_tr = _standardize_transform(X[tr_idx], med, mu, sd)
            X_va = _standardize_transform(X[val_idx], med, mu, sd)
            w, b = fit_ridge(X_tr, y[tr_idx], alpha=alpha)
            oof[val_idx] = predict_ridge(X_va, w, b)
        rmse = float(np.sqrt(np.mean((y - oof) ** 2)))
        if rmse < best_ridge_rmse:
            best_ridge_rmse, best_alpha, best_ridge_oof = rmse, alpha, oof

    ridge_cv_metrics = evaluate_metrics(y, best_ridge_oof, is_band=is_band)

    med_full, mu_full, sd_full = _standardize_fit(X)
    X_full_std = _standardize_transform(X, med_full, mu_full, sd_full)
    ridge_w, ridge_b = fit_ridge(X_full_std, y, alpha=best_alpha)

    ordinal_result: Optional[Dict[str, Any]] = None
    if is_band:
        class_vals = np.sort(np.unique(round_to_half_band(y)))
        if len(class_vals) >= 3:
            best_l2, best_ord_rmse, best_ord_oof = 1.0, float("inf"), np.zeros_like(y)
            for l2 in (0.5, 1.0, 2.0, 5.0, 10.0):
                oof_ord = np.zeros_like(y)
                for tr_idx, val_idx in folds:
                    med, mu, sd = _standardize_fit(X[tr_idx])
                    X_tr = _standardize_transform(X[tr_idx], med, mu, sd)
                    X_va = _standardize_transform(X[val_idx], med, mu, sd)
                    tr_classes = np.sort(np.unique(round_to_half_band(y[tr_idx])))
                    w_o, taus_o = fit_ordinal_logistic(X_tr, round_to_half_band(y[tr_idx]), tr_classes, l2_reg=l2)
                    oof_ord[val_idx] = predict_ordinal_expected(X_va, w_o, taus_o, tr_classes)
                rmse_o = float(np.sqrt(np.mean((y - oof_ord) ** 2)))
                if rmse_o < best_ord_rmse:
                    best_ord_rmse, best_l2, best_ord_oof = rmse_o, l2, oof_ord

            ord_cv_metrics = evaluate_metrics(y, best_ord_oof, is_band=True)
            w_ord_full, taus_ord_full = fit_ordinal_logistic(X_full_std, round_to_half_band(y), class_vals, l2_reg=best_l2)
            ordinal_result = {
                "l2_reg": best_l2,
                "cv_metrics": ord_cv_metrics,
                "class_values": [float(v) for v in class_vals],
                "weights": {f: round(float(w), 6) for f, w in zip(feature_names, w_ord_full)},
                "thresholds": [round(float(t), 6) for t in taus_ord_full],
            }

    winner = "ridge"
    if ordinal_result and ordinal_result["cv_metrics"]["mae"] < ridge_cv_metrics["mae"]:
        winner = "ordinal_logistic"

    return {
        "artifact_version": "2027.2.1-cal",
        "target": target_key,
        "recommended_model": winner,
        "n_clips": len(valid),
        "n_unique_speakers": n_unique_speakers,
        "cv_folds": len(folds),
        "vocab_sha256": next(iter(vocab_hashes)) if vocab_hashes else None,
        "feature_names": feature_names,
        "scaler": {
            "medians": {f: round(float(v), 6) for f, v in zip(feature_names, med_full)},
            "means": {f: round(float(v), 6) for f, v in zip(feature_names, mu_full)},
            "stds": {f: round(float(v), 6) for f, v in zip(feature_names, sd_full)},
        },
        "univariate_audit": univariate,
        "ridge": {
            "alpha": best_alpha,
            "cv_metrics": ridge_cv_metrics,
            "intercept": round(float(ridge_b), 6),
            "weights": {f: round(float(w), 6) for f, w in zip(feature_names, ridge_w)},
        },
        "ordinal_logistic": ordinal_result,
    }


def _run_self_test() -> None:
    rng = np.random.default_rng(42)
    records: List[Dict[str, Any]] = []
    for s in range(60):
        band = float(round(rng.uniform(4.5, 9.0) * 2.0) / 2.0)
        z = (band - 6.75) / 1.3
        records.append({
            "clip_id": f"clip_{s:03d}",
            "speaker_id": f"spk_{s:03d}",
            "human_band": band,
            "vocab_sha256": "400648fa107de6a1",
            "calibration_features": {
                "gop_max_logit_mean": 9.1 + 0.3 * z + rng.normal(0, 0.25),
                "gop_max_logit_p10": 6.5 + 1.1 * z + rng.normal(0, 0.4),
                "gop_ctc_align_mean": -0.52 + 0.16 * z + rng.normal(0, 0.08),
                "gop_ctc_align_p10": -1.6 + 0.45 * z + rng.normal(0, 0.2),
                "pp_af_mean": 3.5 + 0.55 * z + rng.normal(0, 0.3),
                "pp_af_p10": 0.0 + 1.2 * z + rng.normal(0, 0.45),
                "pp_af_neg_rate": max(0.0, 0.10 - 0.045 * z + rng.normal(0, 0.02)),
                "hfl_error_rate": max(0.0, 0.06 - 0.04 * z + rng.normal(0, 0.015)),
                "low_conf_rate": max(0.0, 0.015 - 0.012 * z + rng.normal(0, 0.01)),
                "varco_v": 72.0 + 10.0 * z + rng.normal(0, 6.0),
                "varco_c": 95.0 + 12.0 * z + rng.normal(0, 8.0),
                "npvi_v": 54.0 + 3.0 * z + rng.normal(0, 5.0),
                "npvi_c": 57.0 + 5.0 * z + rng.normal(0, 4.0),
                "pct_v": 41.5 - 1.0 * z + rng.normal(0, 2.0),
                "semitone_span_p05_p95": 8.0 + 1.2 * z + rng.normal(0, 1.5),
            },
        })
    artifact = run_calibration_fit(records, target_key="human_band", n_splits=5)
    print(json.dumps({
        "recommended_model": artifact["recommended_model"],
        "ridge_cv": artifact["ridge"]["cv_metrics"],
        "ordinal_cv": artifact["ordinal_logistic"]["cv_metrics"],
    }, indent=2))
    assert artifact["ridge"]["cv_metrics"]["pearson_r"] > 0.85
    assert artifact["ordinal_logistic"]["cv_metrics"]["pearson_r"] > 0.85
    print("CALIBRATION_SELF_TEST_PASS")


def main() -> None:
    parser = argparse.ArgumentParser(description="IELTS Pronunciation Calibration Runner (v2.1)")
    parser.add_argument("--extract", action="store_true", help="Call Modal /analyze on manifest clips into JSONL cache")
    parser.add_argument("--fit", action="store_true", help="Fit speaker-grouped CV Ridge & Ordinal models from cache")
    parser.add_argument("--self-test", action="store_true", help="Run synthetic 60-speaker verification")
    parser.add_argument("--manifest", type=Path, help="CSV manifest path")
    parser.add_argument("--modal-url", type=str, help="Deployed Modal web_api base URL")
    parser.add_argument("--cache", type=Path, default=Path("features_cache.jsonl"), help="JSONL feature cache path")
    parser.add_argument("--target", type=str, default="human_band", choices=["human_band", "elsa_pct"])
    parser.add_argument("--out", type=Path, default=Path("pronunciation_calibration_v1.json"), help="Output artifact JSON")
    parser.add_argument("--folds", type=int, default=5, help="Speaker-grouped CV folds")
    args = parser.parse_args()

    if args.self_test:
        _run_self_test()
        return

    if args.extract:
        if not args.manifest or not args.modal_url:
            parser.error("--extract requires --manifest and --modal-url")
        extract_batch_from_modal(args.manifest, args.modal_url, args.cache)

    if args.fit:
        if not args.cache.exists():
            parser.error(f"Cache file not found: {args.cache}")
        records = [json.loads(line) for line in args.cache.read_text(encoding="utf-8").splitlines() if line.strip()]
        artifact = run_calibration_fit(records, target_key=args.target, n_splits=args.folds)
        args.out.write_text(json.dumps(artifact, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\n[fit] Saved calibration artifact -> {args.out}")
        print(f"  Recommended model : {artifact['recommended_model']}")
        print(f"  Ridge CV          : {artifact['ridge']['cv_metrics']} (alpha={artifact['ridge']['alpha']})")
        if artifact.get("ordinal_logistic"):
            print(f"  Ordinal CV        : {artifact['ordinal_logistic']['cv_metrics']} (l2={artifact['ordinal_logistic']['l2_reg']})")
        print("\n  Top Univariate Correlations:")
        ranked = sorted(artifact["univariate_audit"].items(), key=lambda kv: abs(kv[1]["pearson_r"]), reverse=True)
        for fname, stats_d in ranked[:8]:
            print(f"    {fname:26s}  r={stats_d['pearson_r']:+.4f}  rho={stats_d['spearman_rho']:+.4f}")


if __name__ == "__main__":
    main()
