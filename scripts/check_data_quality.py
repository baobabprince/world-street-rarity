#!/usr/bin/env python3
"""Automated, deterministic data-quality anomaly checks for World Street Rarity (#38).

Coordinated with:
- Issue #8 (urban-core geometry scoping, vast_territory flag, street lengths)
- Issue #34 (data/city_quality.json profile consistency and warn-caveat rates)
- Issue #37 (data/manifest.json and data/manifests/ snapshot history)

Uses Python stdlib only. Produces a byte-deterministic machine-readable JSON
report (no wall-clock timestamps) and a concise Markdown CI summary. Severe
findings ("error") fail with exit code 1; warnings ("warn") do not block
releases by default unless --fail-on-warn is passed.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import json
import math
import os
from pathlib import Path
import sys
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from build_city_quality import (  # noqa: E402
    CAVEAT_CODES,
    CAVEAT_DEFINITIONS,
    DIMENSION_ORDER,
    PROFILE_VERSION,
    STATUS_TABLES,
    build_country_context,
    evaluate_city_quality,
    list_logical_json,
    read_json_or_parts,
)

DATA_DIR = ROOT / "data"
CONFIG_DIR = ROOT / "config"
DEFAULT_BASELINE_NAME = "qa_baseline.json"
DEFAULT_EXCEPTIONS_NAME = "qa_exceptions.json"

REPORT_VERSION = 1
BASELINE_VERSION = 1

SEVERITY_RANK: dict[str, int] = {
    "error": 0,
    "warn": 1,
    "info": 2,
}

CATEGORY_ORDER: list[str] = [
    "schema",
    "duplicates",
    "count_changes",
    "rarity",
    "geometry",
    "coverage",
]

CHECK_CATEGORIES: dict[str, str] = {
    # schema
    "schema.missing_artifact": "schema",
    "schema.missing_summary_fields": "schema",
    "schema.missing_city_fields": "schema",
    "schema.cross_file_mismatch": "schema",
    "schema.missing_optional_metadata_spike": "schema",
    "schema.exception_expired": "schema",
    # duplicates
    "duplicates.country_code": "duplicates",
    "duplicates.city_id": "duplicates",
    "duplicates.search_index_duplicate_city": "duplicates",
    "duplicates.exact_coordinate": "duplicates",
    "duplicates.close_city_name": "duplicates",
    # count_changes
    "count_changes.country_missing": "count_changes",
    "count_changes.country_added": "count_changes",
    "count_changes.global_cities": "count_changes",
    "count_changes.global_streets": "count_changes",
    "count_changes.country_cities": "count_changes",
    "count_changes.country_streets": "count_changes",
    # rarity
    "rarity.bounds_violation": "rarity",
    "rarity.country_median_shift": "rarity",
    "rarity.country_cliche_gap_shift": "rarity",
    # geometry (#8 coordination)
    "geometry.built_exceeds_muni": "geometry",
    "geometry.vast_territory_flag_mismatch": "geometry",
    "geometry.country_median_street_length_high": "geometry",
    "geometry.city_median_street_length_high": "geometry",
    "geometry.country_median_street_length_shift": "geometry",
    "geometry.road_width_invariants": "geometry",
    "geometry.road_width_outlier": "geometry",
    # coverage (#34 coordination)
    "coverage.normalization_incomplete": "coverage",
    "coverage.zero_width_country": "coverage",
    "coverage.enrichment_coverage_drop": "coverage",
    "coverage.quality_warn_spike": "coverage",
}

ALL_CHECK_IDS: frozenset[str] = frozenset(CHECK_CATEGORIES.keys())

DEFAULT_THRESHOLDS: dict[str, float | int] = {
    # Missing optional metadata
    "global_missing_pop_warn_pct": 2.5,
    "global_missing_pop_error_pct": 10.0,
    "global_missing_region_warn_pct": 2.5,
    "global_missing_region_error_pct": 10.0,
    "country_missing_pop_min_cities": 20,
    "country_missing_pop_warn_pct": 20.0,
    "country_missing_pop_error_pct": 50.0,
    "country_missing_region_min_cities": 20,
    "country_missing_region_warn_pct": 25.0,
    "country_missing_region_error_pct": 60.0,
    # Duplicates
    "exact_coord_precision": 4,
    "close_name_km": 2.0,
    # Count changes vs baseline
    "global_cities_warn_pct": 2.0,
    "global_cities_error_pct": 10.0,
    "global_streets_warn_pct": 3.0,
    "global_streets_error_pct": 12.0,
    "country_cities_warn_pct": 10.0,
    "country_cities_warn_abs": 3,
    "country_cities_small_warn_pct": 50.0,
    "country_cities_small_warn_abs": 2,
    "country_cities_error_pct": 25.0,
    "country_cities_error_abs": 5,
    "country_streets_warn_pct": 15.0,
    "country_streets_warn_abs": 200,
    "country_streets_small_warn_pct": 30.0,
    "country_streets_error_pct": 35.0,
    "country_streets_error_abs": 500,
    "country_streets_small_error_pct": 60.0,
    # Rarity shifts vs baseline
    "country_rarity_min_cities": 5,
    "country_rarity_warn_pts": 3.0,
    "country_rarity_error_pts": 8.0,
    "country_cliche_gap_min_cities": 10,
    "country_cliche_gap_warn_pts": 3.0,
    "country_cliche_gap_error_pts": 8.0,
    # Geometry & road width (#8 coordination)
    "vast_muni_km2": 25_000.0,
    "vast_share_missing_lt": 0.19,
    "vast_share_spurious_ge": 0.25,
    "country_median_street_m_warn": 1200.0,
    "country_median_street_m_error": 2500.0,
    "city_median_street_m_warn": 5000.0,
    "city_median_street_m_error": 12000.0,
    "country_median_street_m_shift_warn_pct": 20.0,
    "country_median_street_m_shift_warn_abs": 80.0,
    "country_median_street_m_shift_error_pct": 50.0,
    "country_median_street_m_shift_error_abs": 250.0,
    "road_width_min_error": 2.0,
    "road_width_max_error": 45.0,
    "road_width_min_segs": 10,
    "road_width_min_warn": 3.0,
    "road_width_max_warn": 25.0,
    # Coverage & #34 city_quality.json coordination
    "global_enrichment_drop_warn_pts": 3.0,
    "global_enrichment_drop_error_pts": 10.0,
    "country_enrichment_min_cities": 10,
    "country_enrichment_drop_warn_pts": 10.0,
    "country_enrichment_drop_error_pts": 25.0,
    "global_quality_warn_spike_warn_pts": 3.0,
    "global_quality_warn_spike_error_pts": 10.0,
    "country_quality_warn_min_cities": 10,
    "country_quality_warn_spike_warn_pts": 15.0,
    "country_quality_warn_spike_error_pts": 30.0,
}

REQUIRED_SUMMARY_KEYS: tuple[str, ...] = (
    "updated_at",
    "overture_release",
    "total_countries",
    "total_cities",
    "total_city_streets",
    "countries",
)

REQUIRED_CITY_FIELDS: tuple[str, ...] = (
    "id",
    "country",
    "name",
    "lat",
    "lon",
    "streets",
    "pure_exclusive",
    "exclusive_pct",
    "numbered_pct",
    "rarity_mean_sqrt",
    "rarity_len_sqrt",
    "rarity_sum_sqrt",
    "rarity_mean_idf",
    "rarity_mean_log",
    "total_street_km",
    "median_street_m",
    "mean_street_m",
    "built_area_km2",
    "muni_area_km2",
    "built_share_pct",
)

ALLOWED_SCOPE_KEYS: frozenset[str] = frozenset({"country", "city_id", "city_name", "metric"})

_WARN_CAVEAT_INDICES: set[int] = {
    i
    for i, code in enumerate(CAVEAT_CODES)
    if CAVEAT_DEFINITIONS[code]["severity"] == "warn"
}
_STATUS_INDEX: dict[str, dict[str, int]] = {
    dim: {st: idx for idx, st in enumerate(statuses)}
    for dim, statuses in STATUS_TABLES.items()
}
_CAVEAT_INDEX: dict[str, int] = {code: idx for idx, code in enumerate(CAVEAT_CODES)}

FI_CNN_GUARD_CITIES: frozenset[str] = frozenset({"Kajaani", "Muurame"})
FI_CNN_MEAN_LIMIT_M = 12.0
FI_CNN_MEDIAN_LIMIT_M = 15.0


def _is_finite_num(value: Any) -> bool:
    if value is None or isinstance(value, bool):
        return False
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def _as_float(value: Any) -> float | None:
    if not _is_finite_num(value):
        return None
    return float(value)


def _nonempty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _round_or_none(value: float | None, ndigits: int = 2) -> float | None:
    if value is None or not math.isfinite(value):
        return None
    return round(value, ndigits)


def _pct(part: float, whole: float) -> float | None:
    if whole <= 0:
        return None
    return round(100.0 * part / whole, 1)


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    mean_lat_rad = math.radians((lat1 + lat2) / 2.0)
    dlat = (lat1 - lat2) * 111.0
    dlon = (lon1 - lon2) * 111.0 * math.cos(mean_lat_rad)
    return math.hypot(dlat, dlon)


def _has_json_or_parts(path: Path) -> bool:
    if path.exists():
        return True
    prefix = f"{path.name}.part"
    if not path.parent.exists():
        return False
    return any(
        entry.is_file()
        and entry.name.startswith(prefix)
        and entry.name[len(prefix) :].isdigit()
        for entry in path.parent.iterdir()
    )


def _make_finding(
    check_id: str,
    severity: str,
    scope: str,
    metric: str,
    message: str,
    *,
    country: str | None = None,
    city_id: str | None = None,
    city_name: str | None = None,
    value: Any = None,
    threshold: Any = None,
    baseline_value: Any = None,
    delta: Any = None,
    delta_pct: Any = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if check_id not in CHECK_CATEGORIES:
        raise ValueError(f"Unknown check_id: {check_id}")
    if severity not in SEVERITY_RANK:
        raise ValueError(f"Unknown severity: {severity}")
    finding: dict[str, Any] = {
        "check_id": check_id,
        "category": CHECK_CATEGORIES[check_id],
        "severity": severity,
        "scope": scope,
        "country": country,
        "city_id": city_id,
        "city_name": city_name,
        "metric": metric,
        "value": value,
        "threshold": threshold,
        "baseline_value": baseline_value,
        "delta": delta,
        "delta_pct": delta_pct,
        "message": message,
    }
    if details is not None:
        finding["details"] = details
    return finding


def _finding_sort_key(finding: dict[str, Any]) -> tuple[Any, ...]:
    return (
        SEVERITY_RANK[finding["severity"]],
        finding["check_id"],
        finding["country"] or "",
        finding["city_id"] or "",
        finding["city_name"] or "",
        finding["metric"],
        finding["message"],
    )


def _compute_dataset_version(
    summary: dict[str, Any] | None,
    manifest: dict[str, Any] | None,
) -> str:
    if isinstance(manifest, dict) and _nonempty_str(manifest.get("dataset_version")):
        return str(manifest["dataset_version"])
    if isinstance(summary, dict):
        return f"{summary.get('updated_at')}+overture.{summary.get('overture_release')}"
    return "unknown"


def _release_date_prefix(release: str | None) -> str | None:
    if not _nonempty_str(release):
        return None
    text = str(release).strip()
    # Overture releases follow YYYY-MM-DD.N (lexicographically comparable by prefix).
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    return text


def _is_release_expired(expires_after: str | None, current_release: str | None) -> bool:
    exp_p = _release_date_prefix(expires_after)
    cur_p = _release_date_prefix(current_release)
    if not exp_p or not cur_p:
        return False
    return exp_p < cur_p


# ---------------------------------------------------------------------------
# Baseline building & loading (supports qa_baseline, summary, and manifest)
# ---------------------------------------------------------------------------

def build_baseline(
    data_dir: Path = DATA_DIR,
    config_dir: Path = CONFIG_DIR,
) -> dict[str, Any]:
    """Build a compact, byte-deterministic baseline snapshot for future diffs."""
    summary = read_json_or_parts(data_dir / "summary.json")
    manifest_path = data_dir / "manifest.json"
    manifest = (
        json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest_path.exists()
        else None
    )
    cq_path = data_dir / "city_quality.json"
    city_quality = (
        json.loads(cq_path.read_text(encoding="utf-8")) if cq_path.exists() else None
    )

    country_dir = data_dir / "countries"
    missing_pop_by_cc: dict[str, int] = {}
    missing_reg_by_cc: dict[str, int] = {}
    for fname in list_logical_json(country_dir):
        cc = fname[:-5]
        clist = read_json_or_parts(country_dir / fname)
        missing_pop_by_cc[cc] = sum(
            1 for c in clist if not (_as_float(c.get("population")) or 0.0) > 0.0
        )
        missing_reg_by_cc[cc] = sum(1 for c in clist if not _nonempty_str(c.get("region")))

    warn_by_cc: dict[str, int] = {}
    global_warn: int | None = None
    global_no_caveats: int | None = None
    if isinstance(city_quality, dict):
        g = city_quality.get("global") or {}
        if _is_finite_num(g.get("cities_with_warn_caveats")):
            global_warn = int(g["cities_with_warn_caveats"])
        if _is_finite_num(g.get("cities_without_caveats")):
            global_no_caveats = int(g["cities_without_caveats"])
        c_warn_indices = {
            idx
            for idx, code in enumerate(city_quality.get("caveat_codes", []))
            if (city_quality.get("caveat_definitions", {}).get(code) or {}).get("severity")
            == "warn"
        }
        counts: Counter[str] = Counter()
        for row in (city_quality.get("cities") or {}).get("rows", []):
            if len(row) >= 3 and any(ci in c_warn_indices for ci in row[-1]):
                counts[str(row[0])] += 1
        warn_by_cc = dict(counts)

    total_cities = int(summary.get("total_cities") or 0)
    founded_total = (
        int(summary["total_with_founded_year"])
        if _is_finite_num(summary.get("total_with_founded_year"))
        else None
    )
    width_total = (
        int(summary["total_with_road_width"])
        if _is_finite_num(summary.get("total_with_road_width"))
        else None
    )

    countries_out: dict[str, dict[str, Any]] = {}
    for cs in sorted(summary.get("countries", []), key=lambda item: str(item.get("code", ""))):
        cc = str(cs["code"])
        n_cities = int(cs.get("cities_count") or 0)
        warn_n = warn_by_cc.get(cc, 0) if isinstance(city_quality, dict) else None
        countries_out[cc] = {
            "cities_count": n_cities,
            "total_city_streets": int(cs.get("total_city_streets") or 0),
            "unique_norm_streets": int(cs.get("unique_norm_streets") or 0),
            "vast_territory_cities": int(cs.get("vast_territory_cities") or 0),
            "median_rarity_sqrt": cs.get("median_rarity_sqrt"),
            "mean_rarity_sqrt": cs.get("mean_rarity_sqrt"),
            "median_rarity_len_sqrt": cs.get("median_rarity_len_sqrt"),
            "median_cliche_gap": cs.get("median_cliche_gap"),
            "mean_exclusive_pct": cs.get("mean_exclusive_pct"),
            "mean_numbered_pct": cs.get("mean_numbered_pct"),
            "median_street_m": cs.get("median_street_m"),
            "mean_street_m": cs.get("mean_street_m"),
            "median_built_area_km2": cs.get("median_built_area_km2"),
            "median_built_share_pct": cs.get("median_built_share_pct"),
            "founded_coverage_pct": cs.get("founded_coverage_pct"),
            "width_coverage_pct": cs.get("width_coverage_pct"),
            "median_mean_width_m": cs.get("median_mean_width_m"),
            "warn_caveat_cities": warn_n,
            "warn_caveat_pct": _pct(warn_n, n_cities) if warn_n is not None else None,
            "missing_pop_cities": missing_pop_by_cc.get(cc, 0),
            "missing_region_cities": missing_reg_by_cc.get(cc, 0),
        }

    return {
        "baseline_version": BASELINE_VERSION,
        "dataset_version": _compute_dataset_version(summary, manifest),
        "schema_version": manifest.get("schema_version") if isinstance(manifest, dict) else None,
        "metric_version": manifest.get("metric_version") if isinstance(manifest, dict) else None,
        "snapshot_date": summary.get("updated_at"),
        "overture_release": summary.get("overture_release"),
        "global": {
            "countries": int(summary.get("total_countries") or 0),
            "cities": total_cities,
            "city_street_incidences": int(summary.get("total_city_streets") or 0),
            "cities_with_founded_year": founded_total,
            "cities_with_founded_year_pct": (
                _pct(founded_total, total_cities) if founded_total is not None else None
            ),
            "cities_with_road_width": width_total,
            "cities_with_road_width_pct": (
                _pct(width_total, total_cities) if width_total is not None else None
            ),
            "cities_with_warn_caveats": global_warn,
            "cities_with_warn_caveats_pct": (
                _pct(global_warn, total_cities) if global_warn is not None else None
            ),
            "cities_without_caveats": global_no_caveats,
        },
        "countries": countries_out,
    }


def write_baseline(
    data_dir: Path = DATA_DIR,
    config_dir: Path = CONFIG_DIR,
    out_path: Path | None = None,
) -> dict[str, Any]:
    """Write a compact, byte-deterministic QA baseline JSON file."""
    target = out_path or (data_dir / DEFAULT_BASELINE_NAME)
    baseline = build_baseline(data_dir=data_dir, config_dir=config_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        json.dumps(baseline, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    return baseline


def load_baseline(path: Path) -> dict[str, Any]:
    """Load qa_baseline.json, summary.json, or manifest.json into normalized form."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError(f"Baseline file {path} must contain a JSON object")

    if "baseline_version" in raw:
        return {
            "source_format": "qa_baseline",
            "source_path": str(path),
            "dataset_version": raw.get("dataset_version"),
            "schema_version": raw.get("schema_version"),
            "metric_version": raw.get("metric_version"),
            "snapshot_date": raw.get("snapshot_date"),
            "overture_release": raw.get("overture_release"),
            "global": raw.get("global") or {},
            "countries": raw.get("countries") or {},
        }

    if isinstance(raw.get("countries"), list) and "total_cities" in raw:
        total_cities = int(raw.get("total_cities") or 0)
        founded_total = (
            int(raw["total_with_founded_year"])
            if _is_finite_num(raw.get("total_with_founded_year"))
            else None
        )
        width_total = (
            int(raw["total_with_road_width"])
            if _is_finite_num(raw.get("total_with_road_width"))
            else None
        )
        countries_map: dict[str, dict[str, Any]] = {}
        for cs in raw["countries"]:
            if not isinstance(cs, dict) or "code" not in cs:
                continue
            cc = str(cs["code"])
            countries_map[cc] = {
                "cities_count": int(cs.get("cities_count") or 0),
                "total_city_streets": int(cs.get("total_city_streets") or 0),
                "unique_norm_streets": cs.get("unique_norm_streets"),
                "vast_territory_cities": cs.get("vast_territory_cities"),
                "median_rarity_sqrt": cs.get("median_rarity_sqrt"),
                "mean_rarity_sqrt": cs.get("mean_rarity_sqrt"),
                "median_rarity_len_sqrt": cs.get("median_rarity_len_sqrt"),
                "median_cliche_gap": cs.get("median_cliche_gap"),
                "mean_exclusive_pct": cs.get("mean_exclusive_pct"),
                "mean_numbered_pct": cs.get("mean_numbered_pct"),
                "median_street_m": cs.get("median_street_m"),
                "mean_street_m": cs.get("mean_street_m"),
                "median_built_area_km2": cs.get("median_built_area_km2"),
                "median_built_share_pct": cs.get("median_built_share_pct"),
                "founded_coverage_pct": cs.get("founded_coverage_pct"),
                "width_coverage_pct": cs.get("width_coverage_pct"),
                "median_mean_width_m": cs.get("median_mean_width_m"),
                "warn_caveat_cities": None,
                "warn_caveat_pct": None,
            }
        return {
            "source_format": "summary",
            "source_path": str(path),
            "dataset_version": f"{raw.get('updated_at')}+overture.{raw.get('overture_release')}",
            "schema_version": None,
            "metric_version": None,
            "snapshot_date": raw.get("updated_at"),
            "overture_release": raw.get("overture_release"),
            "global": {
                "countries": int(raw.get("total_countries") or len(countries_map)),
                "cities": total_cities,
                "city_street_incidences": int(raw.get("total_city_streets") or 0),
                "cities_with_founded_year": founded_total,
                "cities_with_founded_year_pct": (
                    _pct(founded_total, total_cities) if founded_total is not None else None
                ),
                "cities_with_road_width": width_total,
                "cities_with_road_width_pct": (
                    _pct(width_total, total_cities) if width_total is not None else None
                ),
                "cities_with_warn_caveats": None,
                "cities_with_warn_caveats_pct": None,
                "cities_without_caveats": None,
            },
            "countries": countries_map,
        }

    if "dataset" in raw and isinstance(raw.get("coverage"), dict):
        cov = raw["coverage"]
        sources = raw.get("sources") or []
        ov_release = sources[0].get("version") if sources and isinstance(sources[0], dict) else None
        return {
            "source_format": "manifest",
            "source_path": str(path),
            "dataset_version": raw.get("dataset_version"),
            "schema_version": raw.get("schema_version"),
            "metric_version": raw.get("metric_version"),
            "snapshot_date": raw.get("snapshot_date"),
            "overture_release": ov_release,
            "global": {
                "countries": cov.get("countries"),
                "cities": cov.get("cities"),
                "city_street_incidences": cov.get("city_street_incidences"),
                "cities_with_founded_year": cov.get("cities_with_founded_year"),
                "cities_with_founded_year_pct": cov.get("cities_with_founded_year_pct"),
                "cities_with_road_width": cov.get("cities_with_road_width"),
                "cities_with_road_width_pct": cov.get("cities_with_road_width_pct"),
                "cities_with_warn_caveats": None,
                "cities_with_warn_caveats_pct": None,
                "cities_without_caveats": None,
            },
            "countries": {},
        }

    raise ValueError(
        f"Unrecognized baseline format in {path}: expected qa_baseline.json, "
        "summary.json, or manifest.json"
    )


def _discover_default_baseline(data_dir: Path) -> Path | None:
    candidate = data_dir / DEFAULT_BASELINE_NAME
    if candidate.exists():
        return candidate
    manifests_dir = data_dir / "manifests"
    if manifests_dir.exists():
        history = sorted(p for p in manifests_dir.iterdir() if p.is_file() and p.suffix == ".json")
        if history:
            return history[-1]
    return None


# ---------------------------------------------------------------------------
# Exceptions validation & matching
# ---------------------------------------------------------------------------

def load_exceptions(path: Path) -> list[dict[str, Any]]:
    """Load and validate config/qa_exceptions.json."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("exceptions"), list):
        raise ValueError(f"Invalid exceptions file {path}: expected object with 'exceptions' list")

    seen_ids: set[str] = set()
    validated: list[dict[str, Any]] = []
    for i, entry in enumerate(raw["exceptions"]):
        if not isinstance(entry, dict):
            raise ValueError(f"Exception at index {i} must be an object")
        exc_id = entry.get("id")
        if not _nonempty_str(exc_id):
            raise ValueError(f"Exception at index {i} requires non-empty string 'id'")
        exc_id = str(exc_id).strip()
        if exc_id in seen_ids:
            raise ValueError(f"Duplicate exception id: {exc_id!r}")
        seen_ids.add(exc_id)

        check = entry.get("check")
        if not _nonempty_str(check) or check not in ALL_CHECK_IDS:
            raise ValueError(f"Exception {exc_id!r} references unknown check: {check!r}")

        max_sev = entry.get("max_severity")
        if max_sev not in ("warn", "error"):
            raise ValueError(
                f"Exception {exc_id!r} has invalid max_severity {max_sev!r}; expected 'warn' or 'error'"
            )

        scope = entry.get("scope")
        if not isinstance(scope, dict):
            raise ValueError(f"Exception {exc_id!r} requires object 'scope'")
        bad_keys = set(scope.keys()) - ALLOWED_SCOPE_KEYS
        if bad_keys:
            raise ValueError(f"Exception {exc_id!r} has unsupported scope keys: {sorted(bad_keys)}")
        for sk, sv in scope.items():
            if sv is None:
                continue
            if isinstance(sv, str):
                if not sv.strip():
                    raise ValueError(f"Exception {exc_id!r} scope.{sk} cannot be empty")
            elif isinstance(sv, list):
                if not sv or not all(_nonempty_str(item) for item in sv):
                    raise ValueError(
                        f"Exception {exc_id!r} scope.{sk} list must contain non-empty strings"
                    )
            else:
                raise ValueError(
                    f"Exception {exc_id!r} scope.{sk} must be a string, list of strings, or null"
                )

        if not _nonempty_str(entry.get("reason")):
            raise ValueError(f"Exception {exc_id!r} requires non-empty 'reason'")
        if not _nonempty_str(entry.get("reviewed_at")):
            raise ValueError(f"Exception {exc_id!r} requires non-empty 'reviewed_at'")
        expires = entry.get("expires_after_release")
        if expires is not None and not _nonempty_str(expires):
            raise ValueError(
                f"Exception {exc_id!r} expires_after_release must be a non-empty string or null"
            )

        validated.append(
            {
                "id": exc_id,
                "check": str(check),
                "scope": scope,
                "max_severity": str(max_sev),
                "reason": str(entry["reason"]).strip(),
                "issue": str(entry["issue"]).strip() if _nonempty_str(entry.get("issue")) else None,
                "reviewed_at": str(entry["reviewed_at"]).strip(),
                "expires_after_release": str(expires).strip() if expires is not None else None,
            }
        )
    return validated


def _scope_value_matches(expected: Any, actual: Any) -> bool:
    if expected is None:
        return True
    if actual is None:
        return False
    if isinstance(expected, list):
        return actual in expected
    return actual == expected


def _finding_matches_exception(finding: dict[str, Any], exc: dict[str, Any]) -> bool:
    if exc["check"] != finding["check_id"]:
        return False
    # SEVERITY_RANK: error=0, warn=1, info=2.
    # A warn exception (1) only waives warn (1) or info (2), NEVER error (0).
    if SEVERITY_RANK[finding["severity"]] < SEVERITY_RANK[exc["max_severity"]]:
        return False
    scope = exc["scope"]
    return (
        _scope_value_matches(scope.get("country"), finding.get("country"))
        and _scope_value_matches(scope.get("city_id"), finding.get("city_id"))
        and _scope_value_matches(scope.get("city_name"), finding.get("city_name"))
        and _scope_value_matches(scope.get("metric"), finding.get("metric"))
    )


def apply_exceptions(
    findings: list[dict[str, Any]],
    exceptions: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    """Partition findings into active and waived, returning unused exception IDs."""
    active: list[dict[str, Any]] = []
    waived: list[dict[str, Any]] = []
    matched_ids: set[str] = set()

    for finding in findings:
        matched_exc: dict[str, Any] | None = None
        for exc in exceptions:
            if _finding_matches_exception(finding, exc):
                matched_exc = exc
                break
        if matched_exc is not None:
            matched_ids.add(matched_exc["id"])
            waived_item = dict(finding)
            waived_item["exception_id"] = matched_exc["id"]
            waived_item["exception_reason"] = matched_exc["reason"]
            waived_item["exception_issue"] = matched_exc["issue"]
            waived_item["exception_reviewed_at"] = matched_exc["reviewed_at"]
            waived.append(waived_item)
        else:
            active.append(finding)

    unused_ids = sorted(exc["id"] for exc in exceptions if exc["id"] not in matched_ids)
    return active, waived, unused_ids


# ---------------------------------------------------------------------------
# Core check execution
# ---------------------------------------------------------------------------

def _check_city_quality_consistency(
    city_quality: dict[str, Any],
    cities_by_cc: dict[str, list[dict[str, Any]]],
    cfg_by_cc: dict[str, dict[str, Any]],
    languages_cfg: dict[str, Any],
    summary_counts: dict[str, int],
    findings: list[dict[str, Any]],
) -> tuple[int, dict[str, int]]:
    """Re-evaluate city_quality.json (#34) and verify exact parity."""
    if city_quality.get("profile_version") != PROFILE_VERSION:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.profile_version",
                f"city_quality.json profile_version {city_quality.get('profile_version')!r} != {PROFILE_VERSION}",
                value=city_quality.get("profile_version"),
                threshold=PROFILE_VERSION,
            )
        )
    if city_quality.get("status_tables") != STATUS_TABLES:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.status_tables",
                "city_quality.json status_tables does not match build_city_quality.STATUS_TABLES",
            )
        )
    if city_quality.get("caveat_codes") != CAVEAT_CODES:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.caveat_codes",
                "city_quality.json caveat_codes does not match build_city_quality.CAVEAT_CODES",
            )
        )

    expected_dims = {dim: {st: 0 for st in statuses} for dim, statuses in STATUS_TABLES.items()}
    expected_cavs = {code: 0 for code in CAVEAT_CODES}
    expected_warn_total = 0
    expected_clean_total = 0
    expected_warn_by_cc: dict[str, int] = {}
    expected_rows: list[list[Any]] = []
    expected_country_dims: dict[str, dict[str, dict[str, int]]] = {}
    expected_country_cavs: dict[str, dict[str, int]] = {}

    warn_code_set = {
        code for code, meta in CAVEAT_DEFINITIONS.items() if meta["severity"] == "warn"
    }

    for cc in sorted(cities_by_cc.keys()):
        clist = sorted(cities_by_cc[cc], key=lambda c: str(c.get("id", "")))
        pool_count = summary_counts.get(cc, len(clist))
        ctx = build_country_context(cfg_by_cc.get(cc), languages_cfg, pool_count)
        c_dims = {dim: {st: 0 for st in statuses} for dim, statuses in STATUS_TABLES.items()}
        c_cavs = {code: 0 for code in CAVEAT_CODES}
        c_warn = 0

        for city in clist:
            res = evaluate_city_quality(city, ctx)
            dims = res["dimensions"]
            cavs = res["caveats"]
            for dim in DIMENSION_ORDER:
                st = dims[dim]
                c_dims[dim][st] += 1
                expected_dims[dim][st] += 1
            for code in cavs:
                c_cavs[code] += 1
                expected_cavs[code] += 1
            if not cavs:
                expected_clean_total += 1
            elif any(code in warn_code_set for code in cavs):
                expected_warn_total += 1
                c_warn += 1
            expected_rows.append(
                [
                    cc,
                    str(city.get("id", "")),
                    *(_STATUS_INDEX[dim][dims[dim]] for dim in DIMENSION_ORDER),
                    [_CAVEAT_INDEX[code] for code in cavs],
                ]
            )
        expected_warn_by_cc[cc] = c_warn
        expected_country_dims[cc] = c_dims
        expected_country_cavs[cc] = c_cavs

    g = city_quality.get("global") or {}
    if g.get("total_cities") != len(expected_rows):
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.total_cities",
                f"city_quality.json total_cities ({g.get('total_cities')}) != {len(expected_rows)}",
                value=g.get("total_cities"),
                threshold=len(expected_rows),
            )
        )
    if g.get("total_countries") != len(cities_by_cc):
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.total_countries",
                f"city_quality.json total_countries ({g.get('total_countries')}) != {len(cities_by_cc)}",
                value=g.get("total_countries"),
                threshold=len(cities_by_cc),
            )
        )
    if g.get("cities_with_warn_caveats") != expected_warn_total:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.cities_with_warn_caveats",
                f"city_quality.json cities_with_warn_caveats ({g.get('cities_with_warn_caveats')}) != live {expected_warn_total}",
                value=g.get("cities_with_warn_caveats"),
                threshold=expected_warn_total,
            )
        )
    if g.get("cities_without_caveats") != expected_clean_total:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.cities_without_caveats",
                f"city_quality.json cities_without_caveats ({g.get('cities_without_caveats')}) != live {expected_clean_total}",
                value=g.get("cities_without_caveats"),
                threshold=expected_clean_total,
            )
        )
    if g.get("dimensions") != expected_dims:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.global.dimensions",
                "city_quality.json global dimension counts do not match live re-evaluation",
            )
        )
    if g.get("caveats") != expected_cavs:
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.global.caveats",
                "city_quality.json global caveat counts do not match live re-evaluation",
            )
        )

    cq_countries = city_quality.get("countries") or {}
    for cc in sorted(set(cq_countries.keys()) | set(cities_by_cc.keys())):
        if cc not in cq_countries:
            findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "city_quality.country_missing",
                    f"Country {cc} missing from city_quality.json",
                    country=cc,
                )
            )
            continue
        if cc not in cities_by_cc:
            findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "city_quality.country_extra",
                    f"Unexpected country {cc} in city_quality.json",
                    country=cc,
                )
            )
            continue
        cc_entry = cq_countries[cc]
        if cc_entry.get("dimensions") != expected_country_dims[cc]:
            findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "city_quality.country.dimensions",
                    f"city_quality.json dimension counts for {cc} do not match live re-evaluation",
                    country=cc,
                )
            )
        if cc_entry.get("caveats") != expected_country_cavs[cc]:
            findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "city_quality.country.caveats",
                    f"city_quality.json caveat counts for {cc} do not match live re-evaluation",
                    country=cc,
                )
            )

    actual_rows = (city_quality.get("cities") or {}).get("rows") or []
    if len(actual_rows) != len(expected_rows):
        findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "city_quality.cities.rows",
                f"city_quality.json row count ({len(actual_rows)}) != expected {len(expected_rows)}",
                value=len(actual_rows),
                threshold=len(expected_rows),
            )
        )
    else:
        mismatch_count = 0
        for act_row, exp_row in zip(actual_rows, expected_rows):
            if act_row != exp_row:
                mismatch_count += 1
                if mismatch_count <= 5:
                    findings.append(
                        _make_finding(
                            "schema.cross_file_mismatch",
                            "error",
                            "city",
                            "city_quality.city_row",
                            f"city_quality.json row mismatch for {exp_row[0]}/{exp_row[1]}",
                            country=exp_row[0],
                            city_id=exp_row[1],
                            value=act_row,
                            threshold=exp_row,
                        )
                    )
        if mismatch_count > 5:
            findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "global",
                    "city_quality.city_row_overflow",
                    f"{mismatch_count - 5} additional city_quality.json row mismatches omitted",
                    value=mismatch_count,
                    threshold=0,
                )
            )

    return expected_warn_total, expected_warn_by_cc


def _check_baseline_diffs(
    summary: dict[str, Any],
    summary_by_cc: dict[str, dict[str, Any]],
    baseline: dict[str, Any],
    warn_total: int | None,
    warn_by_cc: dict[str, int] | None,
    thresholds: dict[str, float | int],
    findings: list[dict[str, Any]],
) -> None:
    b_global = baseline.get("global") or {}
    b_countries = baseline.get("countries") or {}

    cur_cities = int(summary.get("total_cities") or 0)
    cur_streets = int(summary.get("total_city_streets") or 0)

    # Global city count delta
    base_cities = _as_float(b_global.get("cities"))
    if base_cities is not None and base_cities > 0:
        delta = cur_cities - int(base_cities)
        delta_pct = round(100.0 * delta / base_cities, 2)
        if abs(delta_pct) >= float(thresholds["global_cities_error_pct"]):
            sev = "error"
            thr = thresholds["global_cities_error_pct"]
        elif abs(delta_pct) >= float(thresholds["global_cities_warn_pct"]):
            sev = "warn"
            thr = thresholds["global_cities_warn_pct"]
        else:
            sev = None
            thr = None
        if sev:
            findings.append(
                _make_finding(
                    "count_changes.global_cities",
                    sev,
                    "global",
                    "cities",
                    f"Global city count shifted from {int(base_cities):,} to {cur_cities:,} ({delta_pct:+.2f}%)",
                    value=cur_cities,
                    threshold=thr,
                    baseline_value=int(base_cities),
                    delta=delta,
                    delta_pct=delta_pct,
                )
            )

    # Global street incidence delta
    base_streets = _as_float(b_global.get("city_street_incidences"))
    if base_streets is not None and base_streets > 0:
        delta = cur_streets - int(base_streets)
        delta_pct = round(100.0 * delta / base_streets, 2)
        if abs(delta_pct) >= float(thresholds["global_streets_error_pct"]):
            sev = "error"
            thr = thresholds["global_streets_error_pct"]
        elif abs(delta_pct) >= float(thresholds["global_streets_warn_pct"]):
            sev = "warn"
            thr = thresholds["global_streets_warn_pct"]
        else:
            sev = None
            thr = None
        if sev:
            findings.append(
                _make_finding(
                    "count_changes.global_streets",
                    sev,
                    "global",
                    "city_street_incidences",
                    f"Global city-street incidences shifted from {int(base_streets):,} to {cur_streets:,} ({delta_pct:+.2f}%)",
                    value=cur_streets,
                    threshold=thr,
                    baseline_value=int(base_streets),
                    delta=delta,
                    delta_pct=delta_pct,
                )
            )

    # Global enrichment coverage drops
    for metric_key, summary_field, base_pct_key in (
        ("width_coverage_pct", "total_with_road_width", "cities_with_road_width_pct"),
        ("founded_coverage_pct", "total_with_founded_year", "cities_with_founded_year_pct"),
    ):
        base_pct = _as_float(b_global.get(base_pct_key))
        cur_total = _as_float(summary.get(summary_field))
        if base_pct is None or cur_total is None or cur_cities <= 0:
            continue
        cur_pct = round(100.0 * cur_total / cur_cities, 1)
        delta = round(cur_pct - base_pct, 1)
        if delta <= -float(thresholds["global_enrichment_drop_error_pts"]):
            sev = "error"
            thr = -float(thresholds["global_enrichment_drop_error_pts"])
        elif delta <= -float(thresholds["global_enrichment_drop_warn_pts"]):
            sev = "warn"
            thr = -float(thresholds["global_enrichment_drop_warn_pts"])
        else:
            sev = None
            thr = None
        if sev:
            findings.append(
                _make_finding(
                    "coverage.enrichment_coverage_drop",
                    sev,
                    "global",
                    metric_key,
                    f"Global {metric_key} dropped from {base_pct:.1f}% to {cur_pct:.1f}% ({delta:+.1f} pts)",
                    value=cur_pct,
                    threshold=thr,
                    baseline_value=base_pct,
                    delta=delta,
                )
            )

    # Global city_quality warn-caveat spike (#34 coordination)
    base_warn_pct = _as_float(b_global.get("cities_with_warn_caveats_pct"))
    if base_warn_pct is not None and warn_total is not None and cur_cities > 0:
        cur_warn_pct = round(100.0 * warn_total / cur_cities, 1)
        delta = round(cur_warn_pct - base_warn_pct, 1)
        if delta >= float(thresholds["global_quality_warn_spike_error_pts"]):
            sev = "error"
            thr = float(thresholds["global_quality_warn_spike_error_pts"])
        elif delta >= float(thresholds["global_quality_warn_spike_warn_pts"]):
            sev = "warn"
            thr = float(thresholds["global_quality_warn_spike_warn_pts"])
        else:
            sev = None
            thr = None
        if sev:
            findings.append(
                _make_finding(
                    "coverage.quality_warn_spike",
                    sev,
                    "global",
                    "warn_caveat_pct",
                    f"Global cities with warn caveats rose from {base_warn_pct:.1f}% to {cur_warn_pct:.1f}% ({delta:+.1f} pts)",
                    value=cur_warn_pct,
                    threshold=thr,
                    baseline_value=base_warn_pct,
                    delta=delta,
                )
            )

    if not b_countries:
        return

    # Per-country missing / added
    for cc in sorted(set(b_countries.keys()) - set(summary_by_cc.keys())):
        b_cnt = b_countries[cc].get("cities_count")
        findings.append(
            _make_finding(
                "count_changes.country_missing",
                "error",
                "country",
                "cities_count",
                f"Country {cc} present in baseline ({b_cnt} cities) is missing from current dataset",
                country=cc,
                value=0,
                threshold=1,
                baseline_value=b_cnt,
                delta=-(int(b_cnt) if _is_finite_num(b_cnt) else 0),
                delta_pct=-100.0 if _is_finite_num(b_cnt) and b_cnt else None,
            )
        )
    for cc in sorted(set(summary_by_cc.keys()) - set(b_countries.keys())):
        c_cnt = int(summary_by_cc[cc].get("cities_count") or 0)
        findings.append(
            _make_finding(
                "count_changes.country_added",
                "info",
                "country",
                "cities_count",
                f"Country {cc} added since baseline ({c_cnt} cities)",
                country=cc,
                value=c_cnt,
                baseline_value=0,
                delta=c_cnt,
            )
        )

    # Per-country diffs
    for cc in sorted(set(summary_by_cc.keys()) & set(b_countries.keys())):
        cur = summary_by_cc[cc]
        base = b_countries[cc]

        # City count
        cur_c = int(cur.get("cities_count") or 0)
        base_c = _as_float(base.get("cities_count"))
        if base_c is not None and base_c > 0:
            dc = cur_c - int(base_c)
            dc_pct = round(100.0 * dc / base_c, 1)
            sev = None
            thr: Any = None
            if cur_c == 0 or (
                abs(dc_pct) >= float(thresholds["country_cities_error_pct"])
                and abs(dc) >= int(thresholds["country_cities_error_abs"])
            ):
                sev = "error"
                thr = thresholds["country_cities_error_pct"]
            elif base_c < 10:
                if (
                    abs(dc_pct) >= float(thresholds["country_cities_small_warn_pct"])
                    and abs(dc) >= int(thresholds["country_cities_small_warn_abs"])
                ):
                    sev = "warn"
                    thr = thresholds["country_cities_small_warn_pct"]
            elif (
                abs(dc_pct) >= float(thresholds["country_cities_warn_pct"])
                and abs(dc) >= int(thresholds["country_cities_warn_abs"])
            ):
                sev = "warn"
                thr = thresholds["country_cities_warn_pct"]
            if sev:
                findings.append(
                    _make_finding(
                        "count_changes.country_cities",
                        sev,
                        "country",
                        "cities_count",
                        f"{cc} city count changed from {int(base_c)} to {cur_c} ({dc:+d}, {dc_pct:+.1f}%)",
                        country=cc,
                        value=cur_c,
                        threshold=thr,
                        baseline_value=int(base_c),
                        delta=dc,
                        delta_pct=dc_pct,
                    )
                )

        # Street incidences
        cur_s = int(cur.get("total_city_streets") or 0)
        base_s = _as_float(base.get("total_city_streets"))
        if base_s is not None and base_s > 0:
            ds = cur_s - int(base_s)
            ds_pct = round(100.0 * ds / base_s, 1)
            sev = None
            thr = None
            if cur_s == 0 or (
                abs(ds_pct) >= float(thresholds["country_streets_error_pct"])
                and abs(ds) >= int(thresholds["country_streets_error_abs"])
            ):
                sev = "error"
                thr = thresholds["country_streets_error_pct"]
            elif 50 <= base_s < 1000 and abs(ds_pct) >= float(thresholds["country_streets_small_error_pct"]):
                sev = "error"
                thr = thresholds["country_streets_small_error_pct"]
            elif (
                abs(ds_pct) >= float(thresholds["country_streets_warn_pct"])
                and abs(ds) >= int(thresholds["country_streets_warn_abs"])
            ):
                sev = "warn"
                thr = thresholds["country_streets_warn_pct"]
            elif base_s < 1000 and abs(ds_pct) >= float(thresholds["country_streets_small_warn_pct"]):
                sev = "warn"
                thr = thresholds["country_streets_small_warn_pct"]
            if sev:
                findings.append(
                    _make_finding(
                        "count_changes.country_streets",
                        sev,
                        "country",
                        "total_city_streets",
                        f"{cc} street incidences changed from {int(base_s):,} to {cur_s:,} ({ds:+,d}, {ds_pct:+.1f}%)",
                        country=cc,
                        value=cur_s,
                        threshold=thr,
                        baseline_value=int(base_s),
                        delta=ds,
                        delta_pct=ds_pct,
                    )
                )

        # Median rarity shift
        if cur_c >= int(thresholds["country_rarity_min_cities"]) and (base_c or 0) >= int(
            thresholds["country_rarity_min_cities"]
        ):
            cur_r = _as_float(cur.get("median_rarity_sqrt"))
            base_r = _as_float(base.get("median_rarity_sqrt"))
            if cur_r is not None and base_r is not None:
                dr = round(cur_r - base_r, 1)
                if abs(dr) >= float(thresholds["country_rarity_error_pts"]):
                    sev, thr = "error", thresholds["country_rarity_error_pts"]
                elif abs(dr) >= float(thresholds["country_rarity_warn_pts"]):
                    sev, thr = "warn", thresholds["country_rarity_warn_pts"]
                else:
                    sev, thr = None, None
                if sev:
                    findings.append(
                        _make_finding(
                            "rarity.country_median_shift",
                            sev,
                            "country",
                            "median_rarity_sqrt",
                            f"{cc} median rarity shifted from {base_r:.1f} to {cur_r:.1f} ({dr:+.1f} pts)",
                            country=cc,
                            value=cur_r,
                            threshold=thr,
                            baseline_value=base_r,
                            delta=dr,
                        )
                    )

        # Median cliché gap shift
        if cur_c >= int(thresholds["country_cliche_gap_min_cities"]) and (base_c or 0) >= int(
            thresholds["country_cliche_gap_min_cities"]
        ):
            cur_g = _as_float(cur.get("median_cliche_gap"))
            base_g = _as_float(base.get("median_cliche_gap"))
            if cur_g is not None and base_g is not None:
                dg = round(cur_g - base_g, 1)
                if abs(dg) >= float(thresholds["country_cliche_gap_error_pts"]):
                    sev, thr = "error", thresholds["country_cliche_gap_error_pts"]
                elif abs(dg) >= float(thresholds["country_cliche_gap_warn_pts"]):
                    sev, thr = "warn", thresholds["country_cliche_gap_warn_pts"]
                else:
                    sev, thr = None, None
                if sev:
                    findings.append(
                        _make_finding(
                            "rarity.country_cliche_gap_shift",
                            sev,
                            "country",
                            "median_cliche_gap",
                            f"{cc} median cliché gap shifted from {base_g:+.1f} to {cur_g:+.1f} ({dg:+.1f} pts)",
                            country=cc,
                            value=cur_g,
                            threshold=thr,
                            baseline_value=base_g,
                            delta=dg,
                        )
                    )

        # Country median street length shift (#8 coordination)
        cur_ml = _as_float(cur.get("median_street_m"))
        base_ml = _as_float(base.get("median_street_m"))
        if cur_ml is not None and base_ml is not None and base_ml > 0:
            dl = round(cur_ml - base_ml, 1)
            dl_pct = round(100.0 * dl / base_ml, 1)
            sev = None
            thr = None
            if (
                abs(dl_pct) >= float(thresholds["country_median_street_m_shift_error_pct"])
                and abs(dl) >= float(thresholds["country_median_street_m_shift_error_abs"])
            ):
                sev = "error"
                thr = thresholds["country_median_street_m_shift_error_pct"]
            elif (
                abs(dl_pct) >= float(thresholds["country_median_street_m_shift_warn_pct"])
                and abs(dl) >= float(thresholds["country_median_street_m_shift_warn_abs"])
            ):
                sev = "warn"
                thr = thresholds["country_median_street_m_shift_warn_pct"]
            if sev:
                findings.append(
                    _make_finding(
                        "geometry.country_median_street_length_shift",
                        sev,
                        "country",
                        "median_street_m",
                        f"{cc} median street length shifted from {base_ml:.1f} m to {cur_ml:.1f} m ({dl:+.1f} m, {dl_pct:+.1f}%)",
                        country=cc,
                        value=cur_ml,
                        threshold=thr,
                        baseline_value=base_ml,
                        delta=dl,
                        delta_pct=dl_pct,
                    )
                )

        # Country enrichment coverage drops
        if cur_c >= int(thresholds["country_enrichment_min_cities"]) and (base_c or 0) >= int(
            thresholds["country_enrichment_min_cities"]
        ):
            for metric_key in ("width_coverage_pct", "founded_coverage_pct"):
                cur_val = _as_float(cur.get(metric_key))
                base_val = _as_float(base.get(metric_key))
                if cur_val is None or base_val is None:
                    continue
                dv = round(cur_val - base_val, 1)
                if dv <= -float(thresholds["country_enrichment_drop_error_pts"]):
                    sev, thr = "error", -float(thresholds["country_enrichment_drop_error_pts"])
                elif dv <= -float(thresholds["country_enrichment_drop_warn_pts"]):
                    sev, thr = "warn", -float(thresholds["country_enrichment_drop_warn_pts"])
                else:
                    sev, thr = None, None
                if sev:
                    findings.append(
                        _make_finding(
                            "coverage.enrichment_coverage_drop",
                            sev,
                            "country",
                            metric_key,
                            f"{cc} {metric_key} dropped from {base_val:.1f}% to {cur_val:.1f}% ({dv:+.1f} pts)",
                            country=cc,
                            value=cur_val,
                            threshold=thr,
                            baseline_value=base_val,
                            delta=dv,
                        )
                    )

        # Country city_quality warn-caveat share spike (#34 coordination)
        if (
            warn_by_cc is not None
            and cur_c >= int(thresholds["country_quality_warn_min_cities"])
            and (base_c or 0) >= int(thresholds["country_quality_warn_min_cities"])
        ):
            base_wp = _as_float(base.get("warn_caveat_pct"))
            if base_wp is not None:
                cur_wp = round(100.0 * warn_by_cc.get(cc, 0) / cur_c, 1)
                dw = round(cur_wp - base_wp, 1)
                if dw >= float(thresholds["country_quality_warn_spike_error_pts"]):
                    sev, thr = "error", float(thresholds["country_quality_warn_spike_error_pts"])
                elif dw >= float(thresholds["country_quality_warn_spike_warn_pts"]):
                    sev, thr = "warn", float(thresholds["country_quality_warn_spike_warn_pts"])
                else:
                    sev, thr = None, None
                if sev:
                    findings.append(
                        _make_finding(
                            "coverage.quality_warn_spike",
                            sev,
                            "country",
                            "warn_caveat_pct",
                            f"{cc} warn-caveat city share rose from {base_wp:.1f}% to {cur_wp:.1f}% ({dw:+.1f} pts)",
                            country=cc,
                            value=cur_wp,
                            threshold=thr,
                            baseline_value=base_wp,
                            delta=dw,
                        )
                    )


def _summarize_report(
    active: list[dict[str, Any]],
    waived: list[dict[str, Any]],
    unused_exception_ids: list[str],
    checks_run: int,
) -> dict[str, Any]:
    active_counts = {"error": 0, "warn": 0, "info": 0}
    waived_counts = {"error": 0, "warn": 0, "info": 0}
    by_category: dict[str, dict[str, int]] = {
        cat: {"error": 0, "warn": 0, "info": 0, "waived": 0} for cat in CATEGORY_ORDER
    }
    for f in active:
        active_counts[f["severity"]] += 1
        by_category[f["category"]][f["severity"]] += 1
    for f in waived:
        waived_counts[f["severity"]] += 1
        by_category[f["category"]]["waived"] += 1
    return {
        "checks_run": checks_run,
        "total_active": len(active),
        "total_waived": len(waived),
        "active": active_counts,
        "waived": waived_counts,
        "by_category": by_category,
        "unused_exception_ids": unused_exception_ids,
    }


def run_checks(
    data_dir: Path = DATA_DIR,
    config_dir: Path = CONFIG_DIR,
    *,
    baseline_path: Path | None = None,
    exceptions_path: Path | None = None,
    thresholds: dict[str, float | int] | None = None,
) -> dict[str, Any]:
    """Run all automated QA checks deterministically and return the report dict."""
    thr = dict(DEFAULT_THRESHOLDS)
    if thresholds:
        thr.update(thresholds)

    raw_findings: list[dict[str, Any]] = []
    exceptions: list[dict[str, Any]] = []
    if exceptions_path is not None and exceptions_path.exists():
        exceptions = load_exceptions(exceptions_path)

    baseline: dict[str, Any] | None = None
    if baseline_path is not None and baseline_path.exists():
        baseline = load_baseline(baseline_path)

    # Load configs
    countries_cfg_path = config_dir / "countries.json"
    languages_cfg_path = config_dir / "languages.json"
    cfg_by_cc: dict[str, dict[str, Any]] = {}
    languages_cfg: dict[str, Any] = {}
    if countries_cfg_path.exists():
        raw_cfg = json.loads(countries_cfg_path.read_text(encoding="utf-8"))
        cfg_by_cc = {
            str(c["code"]): c for c in raw_cfg.get("countries", []) if isinstance(c, dict) and "code" in c
        }
    else:
        raw_findings.append(
            _make_finding(
                "schema.missing_artifact",
                "error",
                "global",
                "config/countries.json",
                f"Missing required config file: {countries_cfg_path}",
            )
        )
    if languages_cfg_path.exists():
        languages_cfg = json.loads(languages_cfg_path.read_text(encoding="utf-8"))
    else:
        raw_findings.append(
            _make_finding(
                "schema.missing_artifact",
                "error",
                "global",
                "config/languages.json",
                f"Missing required config file: {languages_cfg_path}",
            )
        )

    summary_path = data_dir / "summary.json"
    if not summary_path.exists():
        raw_findings.append(
            _make_finding(
                "schema.missing_artifact",
                "error",
                "global",
                "summary.json",
                f"Missing required dataset artifact: {summary_path}",
            )
        )
        raw_findings.sort(key=_finding_sort_key)
        active, waived, unused = apply_exceptions(raw_findings, exceptions)
        report_summary = _summarize_report(active, waived, unused, len(ALL_CHECK_IDS))
        return {
            "report_version": REPORT_VERSION,
            "dataset_version": "unknown",
            "schema_version": None,
            "metric_version": None,
            "snapshot_date": None,
            "overture_release": None,
            "status": "fail" if report_summary["active"]["error"] > 0 else "pass",
            "baseline": None,
            "exceptions_file": str(exceptions_path) if exceptions_path and exceptions_path.exists() else None,
            "thresholds": thr,
            "summary": report_summary,
            "findings": active,
            "waived_findings": waived,
        }

    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    for key in REQUIRED_SUMMARY_KEYS:
        if key not in summary or summary.get(key) is None:
            raw_findings.append(
                _make_finding(
                    "schema.missing_summary_fields",
                    "error",
                    "global",
                    key,
                    f"summary.json missing required field '{key}'",
                )
            )

    manifest_path = data_dir / "manifest.json"
    manifest: dict[str, Any] | None = None
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        raw_findings.append(
            _make_finding(
                "schema.missing_artifact",
                "error",
                "global",
                "manifest.json",
                f"Missing required dataset artifact: {manifest_path}",
            )
        )

    dataset_version = _compute_dataset_version(summary, manifest)
    overture_release = summary.get("overture_release")

    # Check expired exceptions
    for exc in exceptions:
        if _is_release_expired(exc.get("expires_after_release"), overture_release):
            raw_findings.append(
                _make_finding(
                    "schema.exception_expired",
                    "warn",
                    "global",
                    exc["id"],
                    f"Exception '{exc['id']}' expired after release {exc['expires_after_release']} (current {overture_release})",
                    value=overture_release,
                    threshold=exc["expires_after_release"],
                )
            )

    # Validate manifest consistency (#37)
    if manifest is not None:
        cov = manifest.get("coverage") or {}
        for m_key, s_key in (
            ("countries", "total_countries"),
            ("cities", "total_cities"),
            ("city_street_incidences", "total_city_streets"),
        ):
            if cov.get(m_key) != summary.get(s_key):
                raw_findings.append(
                    _make_finding(
                        "schema.cross_file_mismatch",
                        "error",
                        "global",
                        f"manifest.coverage.{m_key}",
                        f"manifest.json coverage.{m_key} ({cov.get(m_key)}) != summary.{s_key} ({summary.get(s_key)})",
                        value=cov.get(m_key),
                        threshold=summary.get(s_key),
                    )
                )
        if manifest.get("snapshot_date") != summary.get("updated_at"):
            raw_findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "global",
                    "manifest.snapshot_date",
                    f"manifest.json snapshot_date ({manifest.get('snapshot_date')}) != summary.updated_at ({summary.get('updated_at')})",
                    value=manifest.get("snapshot_date"),
                    threshold=summary.get("updated_at"),
                )
            )

    # Country list & duplicate codes
    summary_countries = summary.get("countries") if isinstance(summary.get("countries"), list) else []
    summary_by_cc: dict[str, dict[str, Any]] = {}
    seen_cc: Counter[str] = Counter()
    for cs in summary_countries:
        if not isinstance(cs, dict) or not _nonempty_str(cs.get("code")):
            raw_findings.append(
                _make_finding(
                    "schema.missing_summary_fields",
                    "error",
                    "global",
                    "countries[].code",
                    "summary.json country entry missing 'code'",
                )
            )
            continue
        cc = str(cs["code"])
        seen_cc[cc] += 1
        if seen_cc[cc] > 1:
            raw_findings.append(
                _make_finding(
                    "duplicates.country_code",
                    "error",
                    "country",
                    "code",
                    f"Duplicate country code '{cc}' in summary.json",
                    country=cc,
                    value=seen_cc[cc],
                    threshold=1,
                )
            )
        else:
            summary_by_cc[cc] = cs

    # Global summary totals consistency
    sum_cities = sum(int(c.get("cities_count") or 0) for c in summary_by_cc.values())
    sum_streets = sum(int(c.get("total_city_streets") or 0) for c in summary_by_cc.values())
    if summary.get("total_countries") != len(summary_by_cc):
        raw_findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "summary.total_countries",
                f"summary.total_countries ({summary.get('total_countries')}) != unique countries ({len(summary_by_cc)})",
                value=summary.get("total_countries"),
                threshold=len(summary_by_cc),
            )
        )
    if summary.get("total_cities") != sum_cities:
        raw_findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "summary.total_cities",
                f"summary.total_cities ({summary.get('total_cities')}) != sum of country cities ({sum_cities})",
                value=summary.get("total_cities"),
                threshold=sum_cities,
            )
        )
    if summary.get("total_city_streets") != sum_streets:
        raw_findings.append(
            _make_finding(
                "schema.cross_file_mismatch",
                "error",
                "global",
                "summary.total_city_streets",
                f"summary.total_city_streets ({summary.get('total_city_streets')}) != sum of country streets ({sum_streets})",
                value=summary.get("total_city_streets"),
                threshold=sum_streets,
            )
        )

    countries_dir = data_dir / "countries"
    search_dir = data_dir / "search"

    # Orphan country/search files
    for fname in list_logical_json(countries_dir):
        cc = fname[:-5]
        if cc not in summary_by_cc:
            raw_findings.append(
                _make_finding(
                    "schema.missing_artifact",
                    "warn",
                    "country",
                    f"countries/{fname}",
                    f"Orphan country file countries/{fname} is not listed in summary.json",
                    country=cc,
                )
            )
    for fname in list_logical_json(search_dir):
        cc = fname[:-5]
        if cc not in summary_by_cc:
            raw_findings.append(
                _make_finding(
                    "schema.missing_artifact",
                    "warn",
                    "country",
                    f"search/{fname}",
                    f"Orphan search file search/{fname} is not listed in summary.json",
                    country=cc,
                )
            )

    cities_by_cc: dict[str, list[dict[str, Any]]] = {}
    summary_counts: dict[str, int] = {}
    global_city_ids: dict[str, str] = {}
    global_city_total = 0
    global_missing_pop = 0
    global_missing_region = 0

    for cc in sorted(summary_by_cc.keys()):
        cs = summary_by_cc[cc]
        cpath = countries_dir / f"{cc}.json"
        spath = search_dir / f"{cc}.json"

        # Normalization rule check (#34 coordination)
        c_cfg = cfg_by_cc.get(cc)
        ctx = build_country_context(c_cfg, languages_cfg, cs.get("cities_count"))
        if not ctx["languages"] or ctx["affix_rules"] <= 0:
            raw_findings.append(
                _make_finding(
                    "coverage.normalization_incomplete",
                    "error",
                    "country",
                    "normalization_rules",
                    f"{cc} has missing normalization rule configuration (languages={ctx['languages']}, affix_rules={ctx['affix_rules']})",
                    country=cc,
                    value=ctx["affix_rules"],
                    threshold=1,
                )
            )
        elif ctx["missing_languages"]:
            raw_findings.append(
                _make_finding(
                    "coverage.normalization_incomplete",
                    "warn",
                    "country",
                    "normalization_rules",
                    f"{cc} has partial normalization config; missing rules for {ctx['missing_languages']}",
                    country=cc,
                    value=ctx["missing_languages"],
                )
            )

        # Country-level zero road-width coverage
        w_cov = _as_float(cs.get("width_coverage_pct"))
        if w_cov is not None and w_cov == 0.0:
            raw_findings.append(
                _make_finding(
                    "coverage.zero_width_country",
                    "warn",
                    "country",
                    "width_coverage_pct",
                    f"{cc} has 0.0% road-width coverage across {cs.get('cities_count')} cities",
                    country=cc,
                    value=0.0,
                    threshold=">0",
                )
            )

        # Country-level median street length outlier (#8 coordination)
        c_med_len = _as_float(cs.get("median_street_m"))
        if c_med_len is not None:
            if c_med_len > float(thr["country_median_street_m_error"]):
                raw_findings.append(
                    _make_finding(
                        "geometry.country_median_street_length_high",
                        "error",
                        "country",
                        "median_street_m",
                        f"{cc} median street length {c_med_len:.1f} m exceeds error threshold {thr['country_median_street_m_error']} m",
                        country=cc,
                        value=c_med_len,
                        threshold=thr["country_median_street_m_error"],
                    )
                )
            elif c_med_len > float(thr["country_median_street_m_warn"]):
                raw_findings.append(
                    _make_finding(
                        "geometry.country_median_street_length_high",
                        "warn",
                        "country",
                        "median_street_m",
                        f"{cc} median street length {c_med_len:.1f} m exceeds warn threshold {thr['country_median_street_m_warn']} m",
                        country=cc,
                        value=c_med_len,
                        threshold=thr["country_median_street_m_warn"],
                    )
                )

        if not _has_json_or_parts(cpath):
            raw_findings.append(
                _make_finding(
                    "schema.missing_artifact",
                    "error",
                    "country",
                    f"countries/{cc}.json",
                    f"Missing country data file for {cc} (and no .partNN chunks)",
                    country=cc,
                )
            )
            continue

        clist = read_json_or_parts(cpath)
        if not isinstance(clist, list):
            raw_findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    f"countries/{cc}.json",
                    f"Country file for {cc} is not a JSON list",
                    country=cc,
                )
            )
            continue

        cities_by_cc[cc] = clist
        summary_counts[cc] = int(cs.get("cities_count") or 0)
        n_c = len(clist)
        if n_c != cs.get("cities_count"):
            raw_findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "cities_count",
                    f"{cc} file has {n_c} cities but summary.json lists {cs.get('cities_count')}",
                    country=cc,
                    value=n_c,
                    threshold=cs.get("cities_count"),
                )
            )

        c_total_streets = sum(int(c.get("streets") or 0) for c in clist if _is_finite_num(c.get("streets")))
        if c_total_streets != cs.get("total_city_streets"):
            raw_findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "total_city_streets",
                    f"{cc} street sum ({c_total_streets}) != summary.total_city_streets ({cs.get('total_city_streets')})",
                    country=cc,
                    value=c_total_streets,
                    threshold=cs.get("total_city_streets"),
                )
            )

        c_vast_count = sum(1 for c in clist if c.get("vast_territory") is True or c.get("vast_territory") == 1)
        if c_vast_count != int(cs.get("vast_territory_cities") or 0):
            raw_findings.append(
                _make_finding(
                    "schema.cross_file_mismatch",
                    "error",
                    "country",
                    "vast_territory_cities",
                    f"{cc} vast_territory count ({c_vast_count}) != summary.vast_territory_cities ({cs.get('vast_territory_cities')})",
                    country=cc,
                    value=c_vast_count,
                    threshold=int(cs.get("vast_territory_cities") or 0),
                )
            )

        # Search index checks
        if not _has_json_or_parts(spath):
            raw_findings.append(
                _make_finding(
                    "schema.missing_artifact",
                    "error",
                    "country",
                    f"search/{cc}.json",
                    f"Missing search index file for {cc} (and no .partNN chunks)",
                    country=cc,
                )
            )
        else:
            sdata = read_json_or_parts(spath)
            if sdata.get("cities_count") != n_c:
                raw_findings.append(
                    _make_finding(
                        "schema.cross_file_mismatch",
                        "error",
                        "country",
                        "search.cities_count",
                        f"{cc} search cities_count ({sdata.get('cities_count')}) != {n_c}",
                        country=cc,
                        value=sdata.get("cities_count"),
                        threshold=n_c,
                    )
                )
            if len(sdata.get("cities") or []) != n_c:
                raw_findings.append(
                    _make_finding(
                        "schema.cross_file_mismatch",
                        "error",
                        "country",
                        "search.cities",
                        f"{cc} search cities array length ({len(sdata.get('cities') or [])}) != {n_c}",
                        country=cc,
                        value=len(sdata.get("cities") or []),
                        threshold=n_c,
                    )
                )
            bad_entries = 0
            dup_entries = 0
            for skey, sval in (sdata.get("streets") or {}).items():
                if (
                    not isinstance(sval, list)
                    or len(sval) < 3
                    or not isinstance(sval[2], list)
                ):
                    bad_entries += 1
                    continue
                idxs = sval[2]
                if sval[1] != len(idxs) or any(
                    not isinstance(idx, int) or isinstance(idx, bool) or idx < 0 or idx >= n_c
                    for idx in idxs
                ):
                    bad_entries += 1
                if len(set(idxs)) != len(idxs):
                    dup_entries += 1
                    if dup_entries <= 5:
                        raw_findings.append(
                            _make_finding(
                                "duplicates.search_index_duplicate_city",
                                "error",
                                "country",
                                f"search.streets.{skey}",
                                f"{cc} search entry '{skey}' contains duplicate city indices",
                                country=cc,
                                value=len(idxs) - len(set(idxs)),
                                threshold=0,
                            )
                        )
            if bad_entries:
                raw_findings.append(
                    _make_finding(
                        "schema.cross_file_mismatch",
                        "error",
                        "country",
                        "search.streets",
                        f"{cc} search index has {bad_entries} malformed or out-of-bounds entries",
                        country=cc,
                        value=bad_entries,
                        threshold=0,
                    )
                )

        # Per-city checks + duplicate collectors
        local_ids: set[str] = set()
        coord_buckets: dict[tuple[float, float], list[dict[str, Any]]] = defaultdict(list)
        name_reg_buckets: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        c_missing_pop = 0
        c_missing_region = 0
        coord_prec = int(thr["exact_coord_precision"])

        for city in clist:
            global_city_total += 1
            cid = str(city.get("id", "")).strip()
            cname = str(city.get("name", "")).strip()

            # Required fields
            missing_req: list[str] = []
            for field in REQUIRED_CITY_FIELDS:
                val = city.get(field)
                if field in ("id", "country", "name"):
                    if not _nonempty_str(val):
                        missing_req.append(field)
                elif not _is_finite_num(val):
                    missing_req.append(field)
            if missing_req:
                raw_findings.append(
                    _make_finding(
                        "schema.missing_city_fields",
                        "error",
                        "city",
                        ",".join(missing_req),
                        f"{cc}/{cname or cid or '?'} missing/invalid required fields: {missing_req}",
                        country=cc,
                        city_id=cid or None,
                        city_name=cname or None,
                        value=missing_req,
                    )
                )
                continue

            if city["country"] != cc:
                raw_findings.append(
                    _make_finding(
                        "schema.missing_city_fields",
                        "error",
                        "city",
                        "country",
                        f"{cc}/{cname} has mismatched country field {city['country']!r}",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=city["country"],
                        threshold=cc,
                    )
                )

            # Duplicate IDs (intra-country and cross-country)
            if cid in local_ids:
                raw_findings.append(
                    _make_finding(
                        "duplicates.city_id",
                        "error",
                        "city",
                        "id",
                        f"Duplicate city id '{cid}' inside {cc} ({cname})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                    )
                )
            elif cid in global_city_ids:
                raw_findings.append(
                    _make_finding(
                        "duplicates.city_id",
                        "error",
                        "city",
                        "id",
                        f"Duplicate city id '{cid}' across {global_city_ids[cid]} and {cc} ({cname})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        details={"peer_country": global_city_ids[cid]},
                    )
                )
            else:
                local_ids.add(cid)
                global_city_ids[cid] = cc

            # Optional metadata counters (population <= 0 is missing, matching #34)
            pop_val = _as_float(city.get("population"))
            if pop_val is None or pop_val <= 0:
                c_missing_pop += 1
                global_missing_pop += 1
            if not _nonempty_str(city.get("region")):
                c_missing_region += 1
                global_missing_region += 1

            lat = float(city["lat"])
            lon = float(city["lon"])
            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                raw_findings.append(
                    _make_finding(
                        "schema.missing_city_fields",
                        "error",
                        "city",
                        "coordinates",
                        f"{cc}/{cname} has out-of-range coordinates ({lat}, {lon})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=[lat, lon],
                    )
                )
            else:
                coord_buckets[(round(lat, coord_prec), round(lon, coord_prec))].append(city)
                reg_str = str(city.get("region")).strip() if _nonempty_str(city.get("region")) else ""
                name_reg_buckets[(cname, reg_str)].append(city)

            streets_n = float(city["streets"])
            if streets_n < 5:
                raw_findings.append(
                    _make_finding(
                        "schema.missing_city_fields",
                        "error",
                        "city",
                        "streets",
                        f"{cc}/{cname} has fewer than 5 named streets ({streets_n})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=streets_n,
                        threshold=5,
                    )
                )

            for pct_field in ("exclusive_pct", "numbered_pct"):
                pval = float(city[pct_field])
                if not (0.0 <= pval <= 100.0):
                    raw_findings.append(
                        _make_finding(
                            "schema.missing_city_fields",
                            "error",
                            "city",
                            pct_field,
                            f"{cc}/{cname} {pct_field} out of [0, 100]: {pval}",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=pval,
                            threshold=[0.0, 100.0],
                        )
                    )

            # Rarity bounds
            pure_excl = float(city["pure_exclusive"])
            r_sum = float(city["rarity_sum_sqrt"])
            r_mean = float(city["rarity_mean_sqrt"])
            r_len = float(city["rarity_len_sqrt"])
            r_idf = float(city["rarity_mean_idf"])
            r_log = float(city["rarity_mean_log"])
            if not (0.0 <= pure_excl <= streets_n):
                raw_findings.append(
                    _make_finding(
                        "rarity.bounds_violation",
                        "error",
                        "city",
                        "pure_exclusive",
                        f"{cc}/{cname} pure_exclusive ({pure_excl}) outside [0, streets={streets_n}]",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=pure_excl,
                        threshold=[0, streets_n],
                    )
                )
            if r_sum > streets_n + 0.2:
                raw_findings.append(
                    _make_finding(
                        "rarity.bounds_violation",
                        "error",
                        "city",
                        "rarity_sum_sqrt",
                        f"{cc}/{cname} rarity_sum_sqrt ({r_sum}) > streets + 0.2 ({streets_n + 0.2})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=r_sum,
                        threshold=round(streets_n + 0.2, 1),
                    )
                )
            for rfield, rval in (
                ("rarity_mean_sqrt", r_mean),
                ("rarity_len_sqrt", r_len),
                ("rarity_mean_idf", r_idf),
                ("rarity_mean_log", r_log),
            ):
                if not (0.0 <= rval <= 100.0):
                    raw_findings.append(
                        _make_finding(
                            "rarity.bounds_violation",
                            "error",
                            "city",
                            rfield,
                            f"{cc}/{cname} {rfield} ({rval}) outside [0, 100]",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=rval,
                            threshold=[0.0, 100.0],
                        )
                    )
            if n_c == 1:
                if abs(r_mean - 100.0) > 0.1:
                    raw_findings.append(
                        _make_finding(
                            "rarity.bounds_violation",
                            "error",
                            "city",
                            "rarity_mean_sqrt",
                            f"Single-city country {cc}/{cname} has rarity_mean_sqrt={r_mean} (expected 100.0)",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=r_mean,
                            threshold=100.0,
                        )
                    )
                if abs(float(city["exclusive_pct"]) - 100.0) > 0.1:
                    raw_findings.append(
                        _make_finding(
                            "rarity.bounds_violation",
                            "error",
                            "city",
                            "exclusive_pct",
                            f"Single-city country {cc}/{cname} has exclusive_pct={city['exclusive_pct']} (expected 100.0)",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=city["exclusive_pct"],
                            threshold=100.0,
                        )
                    )

            # Geometry checks (#8 coordination)
            built_km2 = float(city["built_area_km2"])
            muni_km2 = float(city["muni_area_km2"])
            built_share = float(city["built_share_pct"])
            total_km = float(city["total_street_km"])
            med_m = float(city["median_street_m"])
            mean_m = float(city["mean_street_m"])

            if built_km2 <= 0 or muni_km2 <= 0 or built_km2 > muni_km2 + 0.05 or not (0.0 <= built_share <= 100.1):
                raw_findings.append(
                    _make_finding(
                        "geometry.built_exceeds_muni",
                        "error",
                        "city",
                        "built_area_km2",
                        f"{cc}/{cname} invalid area relation: built={built_km2}, muni={muni_km2}, share={built_share}%",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=built_km2,
                        threshold=muni_km2,
                    )
                )
            if total_km <= 0 or med_m <= 0 or mean_m <= 0:
                raw_findings.append(
                    _make_finding(
                        "schema.missing_city_fields",
                        "error",
                        "city",
                        "street_length",
                        f"{cc}/{cname} non-positive street length metrics (total_km={total_km}, median_m={med_m}, mean_m={mean_m})",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=med_m,
                        threshold=">0",
                    )
                )

            # vast_territory flag consistency with 1dp rounding tolerance
            is_vast = city.get("vast_territory") is True or city.get("vast_territory") == 1
            raw_share = (built_km2 / muni_km2 * 100.0) if (built_km2 > 0 and muni_km2 > 0) else None
            vast_muni = float(thr["vast_muni_km2"])
            if (
                not is_vast
                and raw_share is not None
                and muni_km2 > vast_muni
                and raw_share < float(thr["vast_share_missing_lt"])
            ):
                raw_findings.append(
                    _make_finding(
                        "geometry.vast_territory_flag_mismatch",
                        "error",
                        "city",
                        "vast_territory",
                        f"{cc}/{cname} missing vast_territory=True (muni={muni_km2:.1f} km², raw_share={raw_share:.3f}%)",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=False,
                        threshold=True,
                    )
                )
            elif is_vast and (
                raw_share is None
                or muni_km2 <= vast_muni
                or raw_share >= float(thr["vast_share_spurious_ge"])
            ):
                raw_findings.append(
                    _make_finding(
                        "geometry.vast_territory_flag_mismatch",
                        "error",
                        "city",
                        "vast_territory",
                        f"{cc}/{cname} spurious vast_territory=True (muni={muni_km2:.1f} km², raw_share={_round_or_none(raw_share, 3)}%)",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=True,
                        threshold=False,
                    )
                )

            # City median street length outlier
            if med_m > float(thr["city_median_street_m_error"]):
                raw_findings.append(
                    _make_finding(
                        "geometry.city_median_street_length_high",
                        "error",
                        "city",
                        "median_street_m",
                        f"{cc}/{cname} median_street_m {med_m:.1f} m exceeds error threshold {thr['city_median_street_m_error']} m",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=med_m,
                        threshold=thr["city_median_street_m_error"],
                    )
                )
            elif med_m > float(thr["city_median_street_m_warn"]):
                raw_findings.append(
                    _make_finding(
                        "geometry.city_median_street_length_high",
                        "warn",
                        "city",
                        "median_street_m",
                        f"{cc}/{cname} median_street_m {med_m:.1f} m exceeds warn threshold {thr['city_median_street_m_warn']} m",
                        country=cc,
                        city_id=cid,
                        city_name=cname,
                        value=med_m,
                        threshold=thr["city_median_street_m_warn"],
                    )
                )

            # Road-width invariants & outliers
            mw = _as_float(city.get("mean_width_m"))
            if mw is not None:
                p25 = _as_float(city.get("p25_width_m"))
                p50 = _as_float(city.get("median_width_m"))
                p75 = _as_float(city.get("p75_width_m"))
                p90 = _as_float(city.get("p90_width_m"))
                wide_pct = _as_float(city.get("wide_road_pct"))
                segs = _as_float(city.get("ms_road_segs"))

                if not (float(thr["road_width_min_error"]) <= mw <= float(thr["road_width_max_error"])):
                    raw_findings.append(
                        _make_finding(
                            "geometry.road_width_invariants",
                            "error",
                            "city",
                            "mean_width_m",
                            f"{cc}/{cname} mean_width_m {mw:.2f} outside [{thr['road_width_min_error']}, {thr['road_width_max_error']}]",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=mw,
                            threshold=[thr["road_width_min_error"], thr["road_width_max_error"]],
                        )
                    )
                elif mw < float(thr["road_width_min_warn"]) or mw > float(thr["road_width_max_warn"]):
                    raw_findings.append(
                        _make_finding(
                            "geometry.road_width_outlier",
                            "warn",
                            "city",
                            "mean_width_m",
                            f"{cc}/{cname} mean_width_m {mw:.2f} outside [{thr['road_width_min_warn']}, {thr['road_width_max_warn']}]",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=mw,
                            threshold=[thr["road_width_min_warn"], thr["road_width_max_warn"]],
                        )
                    )
                if None in (p25, p50, p75, p90) or not (p25 <= p50 <= p75 <= p90):
                    raw_findings.append(
                        _make_finding(
                            "geometry.road_width_invariants",
                            "error",
                            "city",
                            "width_quantiles",
                            f"{cc}/{cname} non-monotonic width quantiles: p25={p25}, p50={p50}, p75={p75}, p90={p90}",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=[p25, p50, p75, p90],
                        )
                    )
                if wide_pct is None or not (0.0 <= wide_pct <= 100.0):
                    raw_findings.append(
                        _make_finding(
                            "geometry.road_width_invariants",
                            "error",
                            "city",
                            "wide_road_pct",
                            f"{cc}/{cname} wide_road_pct out of [0, 100]: {wide_pct}",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=wide_pct,
                            threshold=[0.0, 100.0],
                        )
                    )
                if segs is None or segs < float(thr["road_width_min_segs"]):
                    raw_findings.append(
                        _make_finding(
                            "geometry.road_width_invariants",
                            "error",
                            "city",
                            "ms_road_segs",
                            f"{cc}/{cname} ms_road_segs {segs} < {thr['road_width_min_segs']}",
                            country=cc,
                            city_id=cid,
                            city_name=cname,
                            value=segs,
                            threshold=thr["road_width_min_segs"],
                        )
                    )
                if cc == "FI" and cname in FI_CNN_GUARD_CITIES:
                    if mw >= FI_CNN_MEAN_LIMIT_M:
                        raw_findings.append(
                            _make_finding(
                                "geometry.road_width_invariants",
                                "error",
                                "city",
                                "mean_width_m",
                                f"FI/{cname} CNN artifact regression: mean_width_m={mw:.2f} >= {FI_CNN_MEAN_LIMIT_M}",
                                country=cc,
                                city_id=cid,
                                city_name=cname,
                                value=mw,
                                threshold=FI_CNN_MEAN_LIMIT_M,
                            )
                        )
                    if p50 is not None and p50 >= FI_CNN_MEDIAN_LIMIT_M:
                        raw_findings.append(
                            _make_finding(
                                "geometry.road_width_invariants",
                                "error",
                                "city",
                                "median_width_m",
                                f"FI/{cname} CNN artifact regression: median_width_m={p50:.2f} >= {FI_CNN_MEDIAN_LIMIT_M}",
                                country=cc,
                                city_id=cid,
                                city_name=cname,
                                value=p50,
                                threshold=FI_CNN_MEDIAN_LIMIT_M,
                            )
                        )

        # Country-level missing optional metadata spikes
        if n_c >= int(thr["country_missing_pop_min_cities"]):
            miss_pop_pct = round(100.0 * c_missing_pop / n_c, 1)
            allow_null_pop = bool((c_cfg or {}).get("include_null_pop"))
            if miss_pop_pct >= float(thr["country_missing_pop_error_pct"]):
                sev = "warn" if allow_null_pop else "error"
                tval = thr["country_missing_pop_warn_pct"] if allow_null_pop else thr["country_missing_pop_error_pct"]
                raw_findings.append(
                    _make_finding(
                        "schema.missing_optional_metadata_spike",
                        sev,
                        "country",
                        "missing_population_pct",
                        f"{cc} missing population on {c_missing_pop}/{n_c} cities ({miss_pop_pct:.1f}%)"
                        + (" (include_null_pop enabled)" if allow_null_pop else ""),
                        country=cc,
                        value=miss_pop_pct,
                        threshold=tval,
                    )
                )
            elif miss_pop_pct >= float(thr["country_missing_pop_warn_pct"]):
                raw_findings.append(
                    _make_finding(
                        "schema.missing_optional_metadata_spike",
                        "warn",
                        "country",
                        "missing_population_pct",
                        f"{cc} missing population on {c_missing_pop}/{n_c} cities ({miss_pop_pct:.1f}%)",
                        country=cc,
                        value=miss_pop_pct,
                        threshold=thr["country_missing_pop_warn_pct"],
                    )
                )
        if n_c >= int(thr["country_missing_region_min_cities"]):
            miss_reg_pct = round(100.0 * c_missing_region / n_c, 1)
            if miss_reg_pct >= float(thr["country_missing_region_error_pct"]):
                raw_findings.append(
                    _make_finding(
                        "schema.missing_optional_metadata_spike",
                        "error",
                        "country",
                        "missing_region_pct",
                        f"{cc} missing region on {c_missing_region}/{n_c} cities ({miss_reg_pct:.1f}%)",
                        country=cc,
                        value=miss_reg_pct,
                        threshold=thr["country_missing_region_error_pct"],
                    )
                )
            elif miss_reg_pct >= float(thr["country_missing_region_warn_pct"]):
                raw_findings.append(
                    _make_finding(
                        "schema.missing_optional_metadata_spike",
                        "warn",
                        "country",
                        "missing_region_pct",
                        f"{cc} missing region on {c_missing_region}/{n_c} cities ({miss_reg_pct:.1f}%)",
                        country=cc,
                        value=miss_reg_pct,
                        threshold=thr["country_missing_region_warn_pct"],
                    )
                )

        # Duplicate exact coordinates & close same (name, region) pairs
        exact_pairs: set[tuple[str, str]] = set()
        for items in coord_buckets.values():
            if len(items) < 2:
                continue
            ordered = sorted(items, key=lambda c: (str(c["name"]), str(c["id"])))
            for i in range(len(ordered)):
                for j in range(i + 1, len(ordered)):
                    a, b = ordered[i], ordered[j]
                    aid, bid = str(a["id"]), str(b["id"])
                    pair_key = (min(aid, bid), max(aid, bid))
                    exact_pairs.add(pair_key)
                    dist_km = round(_distance_km(float(a["lat"]), float(a["lon"]), float(b["lat"]), float(b["lon"])), 3)
                    raw_findings.append(
                        _make_finding(
                            "duplicates.exact_coordinate",
                            "warn",
                            "city",
                            "coordinates",
                            f"{cc} exact coordinate overlap ({dist_km:.3f} km): {a['name']} ({aid[:8]}) & {b['name']} ({bid[:8]})",
                            country=cc,
                            city_id=aid,
                            city_name=str(a["name"]),
                            value=dist_km,
                            threshold=f"rounded_{coord_prec}dp",
                            details={
                                "peer_city_id": bid,
                                "peer_city_name": str(b["name"]),
                                "distance_km": dist_km,
                            },
                        )
                    )

        close_km = float(thr["close_name_km"])
        for (cname, reg_str), items in name_reg_buckets.items():
            if len(items) < 2:
                continue
            ordered = sorted(items, key=lambda c: (str(c["name"]), str(c["id"])))
            for i in range(len(ordered)):
                for j in range(i + 1, len(ordered)):
                    a, b = ordered[i], ordered[j]
                    aid, bid = str(a["id"]), str(b["id"])
                    pair_key = (min(aid, bid), max(aid, bid))
                    if pair_key in exact_pairs:
                        continue
                    dist_km = round(_distance_km(float(a["lat"]), float(a["lon"]), float(b["lat"]), float(b["lon"])), 3)
                    if dist_km < close_km:
                        reg_label = reg_str or "<no region>"
                        raw_findings.append(
                            _make_finding(
                                "duplicates.close_city_name",
                                "warn",
                                "city",
                                "distance_km",
                                f"{cc} duplicate name '{cname}' ({reg_label}) within {dist_km:.2f} km ({aid[:8]} & {bid[:8]})",
                                country=cc,
                                city_id=aid,
                                city_name=cname,
                                value=dist_km,
                                threshold=close_km,
                                details={
                                    "peer_city_id": bid,
                                    "peer_city_name": str(b["name"]),
                                    "region": reg_str or None,
                                    "distance_km": dist_km,
                                },
                            )
                        )

    # Global optional metadata spikes
    if global_city_total > 0:
        g_miss_pop_pct = round(100.0 * global_missing_pop / global_city_total, 2)
        if g_miss_pop_pct >= float(thr["global_missing_pop_error_pct"]):
            raw_findings.append(
                _make_finding(
                    "schema.missing_optional_metadata_spike",
                    "error",
                    "global",
                    "missing_population_pct",
                    f"Global missing population rate {g_miss_pop_pct:.2f}% ({global_missing_pop}/{global_city_total})",
                    value=g_miss_pop_pct,
                    threshold=thr["global_missing_pop_error_pct"],
                )
            )
        elif g_miss_pop_pct >= float(thr["global_missing_pop_warn_pct"]):
            raw_findings.append(
                _make_finding(
                    "schema.missing_optional_metadata_spike",
                    "warn",
                    "global",
                    "missing_population_pct",
                    f"Global missing population rate {g_miss_pop_pct:.2f}% ({global_missing_pop}/{global_city_total})",
                    value=g_miss_pop_pct,
                    threshold=thr["global_missing_pop_warn_pct"],
                )
            )
        g_miss_reg_pct = round(100.0 * global_missing_region / global_city_total, 2)
        if g_miss_reg_pct >= float(thr["global_missing_region_error_pct"]):
            raw_findings.append(
                _make_finding(
                    "schema.missing_optional_metadata_spike",
                    "error",
                    "global",
                    "missing_region_pct",
                    f"Global missing region rate {g_miss_reg_pct:.2f}% ({global_missing_region}/{global_city_total})",
                    value=g_miss_reg_pct,
                    threshold=thr["global_missing_region_error_pct"],
                )
            )
        elif g_miss_reg_pct >= float(thr["global_missing_region_warn_pct"]):
            raw_findings.append(
                _make_finding(
                    "schema.missing_optional_metadata_spike",
                    "warn",
                    "global",
                    "missing_region_pct",
                    f"Global missing region rate {g_miss_reg_pct:.2f}% ({global_missing_region}/{global_city_total})",
                    value=g_miss_reg_pct,
                    threshold=thr["global_missing_region_warn_pct"],
                )
            )

    # city_quality.json live re-evaluation consistency check (#34 coordination)
    warn_total: int | None = None
    warn_by_cc: dict[str, int] | None = None
    cq_path = data_dir / "city_quality.json"
    if not cq_path.exists():
        raw_findings.append(
            _make_finding(
                "schema.missing_artifact",
                "error",
                "global",
                "city_quality.json",
                f"Missing required dataset artifact: {cq_path}",
            )
        )
    else:
        city_quality = json.loads(cq_path.read_text(encoding="utf-8"))
        warn_total, warn_by_cc = _check_city_quality_consistency(
            city_quality,
            cities_by_cc,
            cfg_by_cc,
            languages_cfg,
            summary_counts,
            raw_findings,
        )

    # Baseline diff checks
    if baseline is not None:
        _check_baseline_diffs(
            summary,
            summary_by_cc,
            baseline,
            warn_total,
            warn_by_cc,
            thr,
            raw_findings,
        )

    raw_findings.sort(key=_finding_sort_key)
    active, waived, unused_ids = apply_exceptions(raw_findings, exceptions)
    active.sort(key=_finding_sort_key)
    waived.sort(key=_finding_sort_key)

    report_summary = _summarize_report(active, waived, unused_ids, len(ALL_CHECK_IDS))
    if report_summary["active"]["error"] > 0:
        status = "fail"
    elif report_summary["active"]["warn"] > 0:
        status = "pass_with_warnings"
    else:
        status = "pass"

    return {
        "report_version": REPORT_VERSION,
        "dataset_version": dataset_version,
        "schema_version": manifest.get("schema_version") if isinstance(manifest, dict) else None,
        "metric_version": manifest.get("metric_version") if isinstance(manifest, dict) else None,
        "snapshot_date": summary.get("updated_at"),
        "overture_release": overture_release,
        "status": status,
        "baseline": (
            {
                "source_format": baseline["source_format"],
                "dataset_version": baseline.get("dataset_version"),
                "snapshot_date": baseline.get("snapshot_date"),
                "overture_release": baseline.get("overture_release"),
            }
            if baseline is not None
            else None
        ),
        "exceptions_file": (
            str(exceptions_path.name)
            if exceptions_path is not None and exceptions_path.exists()
            else None
        ),
        "thresholds": thr,
        "summary": report_summary,
        "findings": active,
        "waived_findings": waived,
    }


# ---------------------------------------------------------------------------
# Rendering & CLI
# ---------------------------------------------------------------------------

def _fmt_target(finding: dict[str, Any]) -> str:
    cc = finding.get("country")
    cname = finding.get("city_name")
    cid = finding.get("city_id")
    if cc and cname:
        return f"{cc} / {cname}"
    if cc and cid:
        return f"{cc} / {cid[:8]}"
    if cc:
        return cc
    return "global"


def _fmt_md_table_rows(items: list[dict[str, Any]], cap: int = 50) -> list[str]:
    lines = [
        "| Check | Target | Metric | Value | Baseline / Threshold | Message |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for f in items[:cap]:
        val = f.get("value")
        val_s = "-" if val is None else str(val)
        bt_parts: list[str] = []
        if f.get("baseline_value") is not None:
            bt_parts.append(f"base={f['baseline_value']}")
        if f.get("threshold") is not None:
            bt_parts.append(f"thr={f['threshold']}")
        bt_s = ", ".join(bt_parts) if bt_parts else "-"
        msg = str(f.get("message", "")).replace("|", "\\|")
        lines.append(
            f"| `{f['check_id']}` | {_fmt_target(f)} | `{f['metric']}` | {val_s} | {bt_s} | {msg} |"
        )
    if len(items) > cap:
        lines.append(f"\n_…and {len(items) - cap} more (see full JSON report)._")
    return lines


def render_markdown_summary(report: dict[str, Any]) -> str:
    """Render a concise, deterministic Markdown summary for CI and stdout."""
    s = report["summary"]
    status = report["status"]
    badge = {
        "pass": "PASS",
        "pass_with_warnings": "PASS WITH WARNINGS",
        "fail": "FAIL",
    }.get(status, status.upper())
    baseline_info = report.get("baseline")
    base_str = (
        f"{baseline_info['dataset_version']} ({baseline_info['source_format']})"
        if baseline_info
        else "none"
    )

    lines: list[str] = [
        f"## Data-Quality Anomaly Checks — {badge}",
        "",
        f"- **Dataset:** `{report.get('dataset_version')}` (schema v{report.get('schema_version')}, metric v{report.get('metric_version')})",
        f"- **Baseline:** `{base_str}`",
        "",
        "| Active Errors | Active Warnings | Active Info | Waived Findings | Checks Run |",
        "| ---: | ---: | ---: | ---: | ---: |",
        f"| {s['active']['error']} | {s['active']['warn']} | {s['active']['info']} | {s['total_waived']} | {s['checks_run']} |",
        "",
        "### By Category",
        "",
        "| Category | Errors | Warnings | Info | Waived |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for cat in CATEGORY_ORDER:
        c = s["by_category"][cat]
        lines.append(f"| `{cat}` | {c['error']} | {c['warn']} | {c['info']} | {c['waived']} |")

    errors = [f for f in report["findings"] if f["severity"] == "error"]
    warnings = [f for f in report["findings"] if f["severity"] == "warn"]

    if errors:
        lines.extend(["", "### Active Errors", ""])
        lines.extend(_fmt_md_table_rows(errors))
    if warnings:
        lines.extend(["", "### Active Warnings", ""])
        lines.extend(_fmt_md_table_rows(warnings))

    waived = report.get("waived_findings") or []
    if waived:
        grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for item in waived:
            grouped[item["exception_id"]].append(item)
        lines.extend(
            [
                "",
                "### Waived Known Exceptions",
                "",
                "| Exception | Count | Check | Severity | Reference | Reason |",
                "| --- | ---: | --- | --- | --- | --- |",
            ]
        )
        for exc_id in sorted(grouped.keys()):
            items = grouped[exc_id]
            first = items[0]
            ref = first.get("exception_issue") or "-"
            reason = str(first.get("exception_reason", "")).replace("|", "\\|")
            lines.append(
                f"| `{exc_id}` | {len(items)} | `{first['check_id']}` | {first['severity']} | {ref} | {reason} |"
            )

    unused = s.get("unused_exception_ids") or []
    if unused:
        lines.extend(
            [
                "",
                f"**Unused exceptions:** {', '.join(f'`{x}`' for x in unused)}",
            ]
        )

    return "\n".join(lines) + "\n"


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _write_summary_md(path: Path, markdown: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary and path.resolve() == Path(step_summary).resolve():
        prefix = "\n" if path.exists() and path.stat().st_size > 0 else ""
        with path.open("a", encoding="utf-8") as fh:
            fh.write(prefix + markdown)
    else:
        path.write_text(markdown, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run automated data-quality anomaly checks (#38)."
    )
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--config-dir", type=Path, default=CONFIG_DIR)
    parser.add_argument("--baseline", type=Path, default=None)
    parser.add_argument("--no-baseline", action="store_true")
    parser.add_argument("--exceptions", type=Path, default=None)
    parser.add_argument("--no-exceptions", action="store_true")
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--summary-md", type=Path, default=None)
    parser.add_argument("--write-baseline", action="store_true")
    parser.add_argument("--baseline-out", type=Path, default=None)
    parser.add_argument("--fail-on-warn", action="store_true")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)

    if args.no_exceptions:
        exceptions_path: Path | None = None
    elif args.exceptions is not None:
        exceptions_path = args.exceptions
    else:
        default_exc = args.config_dir / DEFAULT_EXCEPTIONS_NAME
        exceptions_path = default_exc if default_exc.exists() else None

    if args.write_baseline:
        # Gate baseline updates on static checks passing with 0 active errors.
        static_report = run_checks(
            data_dir=args.data_dir,
            config_dir=args.config_dir,
            baseline_path=None,
            exceptions_path=exceptions_path,
        )
        if static_report["summary"]["active"]["error"] > 0:
            md = render_markdown_summary(static_report)
            if args.report is not None:
                _write_json(args.report, static_report)
            if args.summary_md is not None:
                _write_summary_md(args.summary_md, md)
            if not args.quiet:
                print(md, end="")
            return 1
        baseline_target = args.baseline_out or (args.data_dir / DEFAULT_BASELINE_NAME)
        write_baseline(
            data_dir=args.data_dir,
            config_dir=args.config_dir,
            out_path=baseline_target,
        )
        baseline_path: Path | None = None if args.no_baseline else baseline_target
    elif args.no_baseline:
        baseline_path = None
    elif args.baseline is not None:
        baseline_path = args.baseline
    else:
        baseline_path = _discover_default_baseline(args.data_dir)

    report = run_checks(
        data_dir=args.data_dir,
        config_dir=args.config_dir,
        baseline_path=baseline_path,
        exceptions_path=exceptions_path,
    )
    markdown = render_markdown_summary(report)

    if args.report is not None:
        _write_json(args.report, report)
    if args.summary_md is not None:
        _write_summary_md(args.summary_md, markdown)
    if not args.quiet:
        print(markdown, end="")

    if report["summary"]["active"]["error"] > 0:
        return 1
    if args.fail_on_warn and report["summary"]["active"]["warn"] > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
