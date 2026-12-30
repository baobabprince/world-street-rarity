"""Tests for scripts/check_data_quality.py (#38)."""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build_city_quality as bcq  # noqa: E402
import check_data_quality as cdq  # noqa: E402


def _make_city(
    city_id: str,
    cc: str,
    name: str,
    *,
    lat: float = 40.0,
    lon: float = 10.0,
    region: str | None = "Central",
    population: int = 50_000,
    streets: int = 100,
    pure_exclusive: int = 40,
    numbered_pct: float = 5.0,
    rarity_mean_sqrt: float = 60.0,
    rarity_len_sqrt: float = 58.0,
    rarity_mean_idf: float = 55.0,
    rarity_mean_log: float = 50.0,
    built_area_km2: float = 10.0,
    muni_area_km2: float = 40.0,
    vast_territory: bool = False,
    median_street_m: float = 300.0,
    mean_street_m: float = 450.0,
    mean_width_m: float | None = 10.5,
    ms_road_segs: int | None = 500,
    founded_year: int | None = 1850,
    founded_type: str | None = "founded",
) -> dict[str, Any]:
    built_share_pct = round(min(100.0, built_area_km2 / muni_area_km2 * 100.0), 1) if muni_area_km2 > 0 else 0.0
    excl_pct = round(100.0 * pure_exclusive / streets, 1) if streets > 0 else 0.0
    return {
        "id": city_id,
        "country": cc,
        "name": name,
        "local_name": name,
        "region": region,
        "population": population,
        "built_area_km2": built_area_km2,
        "muni_area_km2": muni_area_km2,
        "built_share_pct": built_share_pct,
        "vast_territory": vast_territory,
        "lat": lat,
        "lon": lon,
        "streets": streets,
        "pure_exclusive": pure_exclusive,
        "exclusive_pct": excl_pct,
        "numbered_pct": numbered_pct,
        "total_street_km": round(streets * mean_street_m / 1000.0, 2),
        "median_street_m": median_street_m,
        "mean_street_m": mean_street_m,
        "pop_per_street": round(population / streets, 1) if population > 0 and streets > 0 else None,
        "rarity_mean_sqrt": rarity_mean_sqrt,
        "rarity_len_sqrt": rarity_len_sqrt,
        "cliche_gap": round(rarity_mean_sqrt - rarity_len_sqrt, 1),
        "rarity_sum_sqrt": round(streets * rarity_mean_sqrt / 100.0, 1),
        "rarity_mean_idf": rarity_mean_idf,
        "rarity_mean_log": rarity_mean_log,
        "founded_year": founded_year,
        "founded_type": founded_type,
        "mean_width_m": mean_width_m,
        "median_width_m": mean_width_m,
        "p25_width_m": round(mean_width_m - 1.5, 2) if mean_width_m is not None else None,
        "p75_width_m": round(mean_width_m + 1.5, 2) if mean_width_m is not None else None,
        "p90_width_m": round(mean_width_m + 3.0, 2) if mean_width_m is not None else None,
        "wide_road_pct": 10.0 if mean_width_m is not None else None,
        "ms_road_segs": ms_road_segs if mean_width_m is not None else None,
    }


def _build_synthetic_repo(
    tmp_path: Path,
    *,
    cities_by_cc: dict[str, list[dict[str, Any]]] | None = None,
    country_cfgs: list[dict[str, Any]] | None = None,
    languages_cfg: dict[str, Any] | None = None,
    exceptions: list[dict[str, Any]] | None = None,
    overture_release: str = "2026-11-18.0",
    snapshot_date: str = "2026-12-24",
    write_baseline_file: bool = True,
    chunk_cc: str | None = None,
) -> tuple[Path, Path]:
    data_dir = tmp_path / "data"
    config_dir = tmp_path / "config"
    (data_dir / "countries").mkdir(parents=True)
    (data_dir / "search").mkdir(parents=True)
    config_dir.mkdir(parents=True)

    if cities_by_cc is None:
        cities_by_cc = {
            "AA": [
                _make_city("a1", "AA", "Alpha", lat=40.0, lon=10.0, streets=120, pure_exclusive=48),
                _make_city("a2", "AA", "Beta", lat=41.0, lon=11.0, streets=100, pure_exclusive=40),
            ],
            "BB": [
                _make_city("b1", "BB", "Gamma", lat=50.0, lon=20.0, streets=150, pure_exclusive=60),
                _make_city("b2", "BB", "Delta", lat=51.0, lon=21.0, streets=130, pure_exclusive=52),
            ],
        }

    if country_cfgs is None:
        country_cfgs = [
            {"code": cc, "name": cc, "languages": ["en"]}
            for cc in sorted(cities_by_cc.keys())
        ]
    if languages_cfg is None:
        languages_cfg = {
            "en": {"prefixes": ["st"], "suffixes": ["rd"], "fused_prefixes": [], "fused_suffixes": []}
        }

    (config_dir / "countries.json").write_text(
        json.dumps({"countries": country_cfgs}), encoding="utf-8"
    )
    (config_dir / "languages.json").write_text(
        json.dumps(languages_cfg), encoding="utf-8"
    )
    (config_dir / "qa_exceptions.json").write_text(
        json.dumps({"schema_version": 1, "exceptions": exceptions or []}),
        encoding="utf-8",
    )

    summary_countries: list[dict[str, Any]] = []
    total_cities = 0
    total_streets = 0
    total_founded = 0
    total_width = 0

    for cc in sorted(cities_by_cc.keys()):
        clist = cities_by_cc[cc]
        c_text = json.dumps(clist)
        cpath = data_dir / "countries" / f"{cc}.json"
        if chunk_cc == cc:
            mid = max(1, len(c_text) // 2)
            (data_dir / "countries" / f"{cc}.json.part01").write_text(c_text[:mid], encoding="utf-8")
            (data_dir / "countries" / f"{cc}.json.part02").write_text(c_text[mid:], encoding="utf-8")
        else:
            cpath.write_text(c_text, encoding="utf-8")

        idxs = list(range(len(clist)))
        search_obj = {
            "country": cc,
            "cities_count": len(clist),
            "cities": [c["name"] for c in clist],
            "streets": {"main": ["Main", len(idxs), idxs]} if len(idxs) >= 2 else {},
        }
        s_text = json.dumps(search_obj)
        if chunk_cc == cc:
            mid = max(1, len(s_text) // 2)
            (data_dir / "search" / f"{cc}.json.part01").write_text(s_text[:mid], encoding="utf-8")
            (data_dir / "search" / f"{cc}.json.part02").write_text(s_text[mid:], encoding="utf-8")
        else:
            (data_dir / "search" / f"{cc}.json").write_text(s_text, encoding="utf-8")

        n_c = len(clist)
        n_s = sum(c["streets"] for c in clist)
        n_f = sum(1 for c in clist if c.get("founded_year") is not None)
        n_w = sum(1 for c in clist if c.get("mean_width_m") is not None)
        n_vast = sum(1 for c in clist if c.get("vast_territory"))
        med_r = sorted(c["rarity_mean_sqrt"] for c in clist)[n_c // 2] if n_c else None
        med_l = sorted(c["median_street_m"] for c in clist)[n_c // 2] if n_c else None
        med_g = sorted(c["cliche_gap"] for c in clist)[n_c // 2] if n_c else None
        widths = [c["mean_width_m"] for c in clist if c.get("mean_width_m") is not None]
        med_w = sorted(widths)[len(widths) // 2] if widths else None

        summary_countries.append(
            {
                "code": cc,
                "name": cc,
                "cities_count": n_c,
                "total_city_streets": n_s,
                "unique_norm_streets": n_s,
                "vast_territory_cities": n_vast,
                "median_rarity_sqrt": med_r,
                "mean_rarity_sqrt": med_r,
                "median_rarity_len_sqrt": med_r,
                "median_cliche_gap": med_g,
                "mean_exclusive_pct": 40.0,
                "mean_numbered_pct": 5.0,
                "median_street_m": med_l,
                "mean_street_m": 450.0,
                "median_built_area_km2": 10.0,
                "median_built_share_pct": 25.0,
                "founded_coverage_pct": round(100.0 * n_f / n_c, 1) if n_c else 0.0,
                "width_coverage_pct": round(100.0 * n_w / n_c, 1) if n_c else 0.0,
                "median_mean_width_m": med_w,
            }
        )
        total_cities += n_c
        total_streets += n_s
        total_founded += n_f
        total_width += n_w

    summary = {
        "updated_at": snapshot_date,
        "overture_release": overture_release,
        "total_countries": len(summary_countries),
        "total_cities": total_cities,
        "total_city_streets": total_streets,
        "total_with_founded_year": total_founded,
        "total_with_road_width": total_width,
        "countries": summary_countries,
    }
    (data_dir / "summary.json").write_text(json.dumps(summary), encoding="utf-8")

    manifest = {
        "dataset": "world-street-rarity",
        "dataset_version": f"{snapshot_date}+overture.{overture_release}",
        "schema_version": 2,
        "metric_version": 2,
        "snapshot_date": snapshot_date,
        "sources": [
            {"name": "Overture Maps", "version": overture_release},
        ],
        "coverage": {
            "countries": len(summary_countries),
            "cities": total_cities,
            "city_street_incidences": total_streets,
            "cities_with_founded_year": total_founded,
            "cities_with_founded_year_pct": round(100.0 * total_founded / total_cities, 1) if total_cities else None,
            "cities_with_road_width": total_width,
            "cities_with_road_width_pct": round(100.0 * total_width / total_cities, 1) if total_cities else None,
        },
    }
    (data_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

    bcq.write_city_quality(data_dir=data_dir, config_dir=config_dir, out_path=data_dir / "city_quality.json")
    if write_baseline_file:
        cdq.write_baseline(data_dir=data_dir, config_dir=config_dir, out_path=data_dir / "qa_baseline.json")

    return data_dir, config_dir


def _rewrite_summary_and_quality(data_dir: Path, config_dir: Path, mutate_summary=None) -> None:
    summary = json.loads((data_dir / "summary.json").read_text(encoding="utf-8"))
    if mutate_summary is not None:
        mutate_summary(summary)
    (data_dir / "summary.json").write_text(json.dumps(summary), encoding="utf-8")
    manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    manifest["coverage"]["countries"] = summary["total_countries"]
    manifest["coverage"]["cities"] = summary["total_cities"]
    manifest["coverage"]["city_street_incidences"] = summary["total_city_streets"]
    (data_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    bcq.write_city_quality(data_dir=data_dir, config_dir=config_dir, out_path=data_dir / "city_quality.json")


def _find(report: dict[str, Any], check_id: str, severity: str | None = None, country: str | None = None) -> list[dict[str, Any]]:
    return [
        f
        for f in report["findings"]
        if f["check_id"] == check_id
        and (severity is None or f["severity"] == severity)
        and (country is None or f["country"] == country)
    ]


# ---------------------------------------------------------------------------
# Positive tests
# ---------------------------------------------------------------------------

def test_healthy_synthetic_dataset_passes(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path)
    report = cdq.run_checks(
        data_dir,
        config_dir,
        baseline_path=data_dir / "qa_baseline.json",
        exceptions_path=config_dir / "qa_exceptions.json",
    )
    assert report["status"] == "pass"
    assert report["findings"] == []
    assert report["waived_findings"] == []
    assert report["summary"]["active"] == {"error": 0, "warn": 0, "info": 0}


def test_chunked_parts_and_plain_override(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path, chunk_cc="AA")
    report = cdq.run_checks(data_dir, config_dir, baseline_path=data_dir / "qa_baseline.json")
    assert report["status"] == "pass"
    assert report["findings"] == []

    # Plain file wins over stale .partNN chunks
    fresh = json.loads((data_dir / "countries" / "AA.json.part01").read_text(encoding="utf-8")
                       + (data_dir / "countries" / "AA.json.part02").read_text(encoding="utf-8"))
    (data_dir / "countries" / "AA.json.part01").write_text("CORRUPT", encoding="utf-8")
    (data_dir / "countries" / "AA.json").write_text(json.dumps(fresh), encoding="utf-8")
    report2 = cdq.run_checks(data_dir, config_dir, baseline_path=data_dir / "qa_baseline.json")
    assert report2["status"] == "pass"


def test_vast_territory_rounding_tolerance(tmp_path: Path):
    # raw share = 52 / 30734.56 * 100 = 0.169%, rounded to 0.2% in built_share_pct
    vast_city = _make_city(
        "v1", "AA", "Antofagasta-like",
        built_area_km2=52.0, muni_area_km2=30_734.56, vast_territory=True,
    )
    assert vast_city["built_share_pct"] == 0.2
    # Also test boundary city just above 0.19% (0.195%) without flag -> no false positive
    border_city = _make_city(
        "v2", "AA", "Border-like",
        lat=41.0, lon=11.0, built_area_km2=58.5, muni_area_km2=30_000.0, vast_territory=False,
    )
    data_dir, config_dir = _build_synthetic_repo(tmp_path, cities_by_cc={"AA": [vast_city, border_city]})
    report = cdq.run_checks(data_dir, config_dir, baseline_path=data_dir / "qa_baseline.json")
    assert _find(report, "geometry.vast_territory_flag_mismatch") == []
    assert report["status"] == "pass"


# ---------------------------------------------------------------------------
# Schema & city_quality.json (#34)
# ---------------------------------------------------------------------------

def test_schema_missing_summary_and_artifacts(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path)
    (data_dir / "summary.json").unlink()
    rep = cdq.run_checks(data_dir, config_dir)
    assert rep["status"] == "fail"
    assert _find(rep, "schema.missing_artifact", "error")

    data_dir2, config_dir2 = _build_synthetic_repo(tmp_path / "case2")
    (data_dir2 / "countries" / "ZZ.json").write_text("[]", encoding="utf-8")
    (data_dir2 / "search" / "AA.json").unlink()
    rep2 = cdq.run_checks(data_dir2, config_dir2, baseline_path=data_dir2 / "qa_baseline.json")
    assert _find(rep2, "schema.missing_artifact", "error", "AA")
    assert _find(rep2, "schema.missing_artifact", "warn", "ZZ")


def test_schema_invalid_city_fields_and_cross_file_mismatch(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path)
    aa = json.loads((data_dir / "countries" / "AA.json").read_text(encoding="utf-8"))
    aa[0]["lat"] = 999.0
    aa[1]["name"] = "   "
    (data_dir / "countries" / "AA.json").write_text(json.dumps(aa), encoding="utf-8")
    # Out-of-bounds search index
    sa = json.loads((data_dir / "search" / "AA.json").read_text(encoding="utf-8"))
    sa["streets"]["main"] = ["Main", 2, [0, 99]]
    (data_dir / "search" / "AA.json").write_text(json.dumps(sa), encoding="utf-8")
    # Stale manifest
    m = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    m["coverage"]["cities"] = 999
    (data_dir / "manifest.json").write_text(json.dumps(m), encoding="utf-8")
    # Tampered city_quality.json dimension count
    cq = json.loads((data_dir / "city_quality.json").read_text(encoding="utf-8"))
    cq["global"]["dimensions"]["street_sample"]["dense"] += 1
    cq["countries"]["AA"]["dimensions"]["street_sample"]["dense"] += 1
    (data_dir / "city_quality.json").write_text(json.dumps(cq), encoding="utf-8")

    rep = cdq.run_checks(data_dir, config_dir, baseline_path=data_dir / "qa_baseline.json")
    assert rep["status"] == "fail"
    assert len(_find(rep, "schema.missing_city_fields", "error", "AA")) == 2
    mismatch_metrics = {f["metric"] for f in _find(rep, "schema.cross_file_mismatch", "error")}
    assert "search.streets" in mismatch_metrics
    assert "manifest.coverage.cities" in mismatch_metrics
    assert "city_quality.global.dimensions" in mismatch_metrics
    assert "city_quality.country.dimensions" in mismatch_metrics


def test_schema_missing_optional_metadata_spikes_and_include_null_pop(tmp_path: Path):
    # 20 cities in AA: 12 missing pop (60%), 12 missing region (60%)
    cities_aa = [
        _make_city(
            f"a{i}", "AA", f"City{i}",
            lat=40.0 + i * 0.1, lon=10.0,
            population=0 if i < 12 else 50_000,
            region=None if i < 12 else "Central",
        )
        for i in range(20)
    ]
    data_dir, config_dir = _build_synthetic_repo(
        tmp_path / "strict",
        cities_by_cc={"AA": cities_aa},
        country_cfgs=[{"code": "AA", "name": "AA", "languages": ["en"]}],
    )
    rep = cdq.run_checks(data_dir, config_dir)
    assert any(f["metric"] == "missing_population_pct" and f["severity"] == "error"
               for f in _find(rep, "schema.missing_optional_metadata_spike", country="AA"))
    assert any(f["metric"] == "missing_region_pct" and f["severity"] == "error"
               for f in _find(rep, "schema.missing_optional_metadata_spike", country="AA"))

    # With include_null_pop enabled, missing_population_pct caps at warn
    data_dir2, config_dir2 = _build_synthetic_repo(
        tmp_path / "optin",
        cities_by_cc={"AA": cities_aa},
        country_cfgs=[{"code": "AA", "name": "AA", "languages": ["en"], "include_null_pop": True}],
    )
    rep2 = cdq.run_checks(data_dir2, config_dir2)
    assert any(f["metric"] == "missing_population_pct" and f["severity"] == "warn"
               for f in _find(rep2, "schema.missing_optional_metadata_spike", country="AA"))


# ---------------------------------------------------------------------------
# Duplicates
# ---------------------------------------------------------------------------

def test_duplicates_all_types_and_no_double_reporting(tmp_path: Path):
    cities_by_cc = {
        "AA": [
            _make_city("dup-id", "AA", "ExactA", lat=40.00001, lon=10.00001),
            _make_city("exact-b", "AA", "ExactA", lat=40.00002, lon=10.00002),
            _make_city("close-a", "AA", "TwinTown", lat=42.000, lon=12.000),
            _make_city("close-b", "AA", "TwinTown", lat=42.010, lon=12.000),  # ~1.11 km
        ],
        "BB": [
            _make_city("dup-id", "BB", "CrossCountryDup", lat=50.0, lon=20.0),
        ],
    }
    data_dir, config_dir = _build_synthetic_repo(tmp_path, cities_by_cc=cities_by_cc)
    # Add duplicate country entry in summary + duplicate search index
    s = json.loads((data_dir / "summary.json").read_text(encoding="utf-8"))
    s["countries"].append(dict(s["countries"][0]))
    (data_dir / "summary.json").write_text(json.dumps(s), encoding="utf-8")
    sa = json.loads((data_dir / "search" / "AA.json").read_text(encoding="utf-8"))
    sa["streets"]["dup_key"] = ["Dup", 2, [0, 0]]
    (data_dir / "search" / "AA.json").write_text(json.dumps(sa), encoding="utf-8")

    rep = cdq.run_checks(data_dir, config_dir)
    assert _find(rep, "duplicates.country_code", "error", "AA")
    assert _find(rep, "duplicates.city_id", "error", "BB")
    assert _find(rep, "duplicates.search_index_duplicate_city", "error", "AA")

    exact = _find(rep, "duplicates.exact_coordinate", "warn", "AA")
    close = _find(rep, "duplicates.close_city_name", "warn", "AA")
    assert len(exact) == 1 and exact[0]["city_name"] == "ExactA"
    # ExactA must NOT also be reported under duplicates.close_city_name
    assert len(close) == 1 and close[0]["city_name"] == "TwinTown"


# ---------------------------------------------------------------------------
# Count changes & baseline formats
# ---------------------------------------------------------------------------

def test_count_changes_and_baseline_formats(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path)
    base_summary_path = tmp_path / "old_summary.json"
    base_manifest_path = tmp_path / "old_manifest.json"
    base_summary = json.loads((data_dir / "summary.json").read_text(encoding="utf-8"))
    base_summary["total_cities"] = 100
    base_summary["total_city_streets"] = 5000
    base_summary["countries"].append({"code": "CC", "cities_count": 10, "total_city_streets": 800})
    base_summary["countries"][0]["cities_count"] = 20
    base_summary["countries"][0]["total_city_streets"] = 2000
    base_summary_path.write_text(json.dumps(base_summary), encoding="utf-8")

    base_manifest = json.loads((data_dir / "manifest.json").read_text(encoding="utf-8"))
    base_manifest["coverage"]["cities"] = 100
    base_manifest["coverage"]["city_street_incidences"] = 5000
    base_manifest_path.write_text(json.dumps(base_manifest), encoding="utf-8")

    # summary.json baseline format
    rep_s = cdq.run_checks(data_dir, config_dir, baseline_path=base_summary_path)
    assert _find(rep_s, "count_changes.country_missing", "error", "CC")
    assert _find(rep_s, "count_changes.global_cities", "error")
    assert _find(rep_s, "count_changes.global_streets", "error")
    assert _find(rep_s, "count_changes.country_cities", "error", "AA")
    assert _find(rep_s, "count_changes.country_streets", "error", "AA")

    # manifest.json baseline format (global only, no country checks)
    rep_m = cdq.run_checks(data_dir, config_dir, baseline_path=base_manifest_path)
    assert _find(rep_m, "count_changes.global_cities", "error")
    assert _find(rep_m, "count_changes.global_streets", "error")
    assert _find(rep_m, "count_changes.country_missing") == []

    # Added country -> info
    base_added = json.loads((data_dir / "qa_baseline.json").read_text(encoding="utf-8"))
    del base_added["countries"]["BB"]
    base_added_path = tmp_path / "base_added.json"
    base_added_path.write_text(json.dumps(base_added), encoding="utf-8")
    rep_a = cdq.run_checks(data_dir, config_dir, baseline_path=base_added_path)
    assert _find(rep_a, "count_changes.country_added", "info", "BB")


# ---------------------------------------------------------------------------
# Rarity & geometry & coverage
# ---------------------------------------------------------------------------

def test_rarity_bounds_and_shifts(tmp_path: Path):
    cities_by_cc = {
        "AA": [
            _make_city("a1", "AA", "One", streets=100, pure_exclusive=120, rarity_mean_sqrt=105.0),
        ],
    }
    data_dir, config_dir = _build_synthetic_repo(tmp_path, cities_by_cc=cities_by_cc)
    rep = cdq.run_checks(data_dir, config_dir)
    metrics = {f["metric"] for f in _find(rep, "rarity.bounds_violation", "error", "AA")}
    assert {"pure_exclusive", "rarity_mean_sqrt", "rarity_sum_sqrt"} <= metrics

    # Single-city country != 100
    data_dir2, config_dir2 = _build_synthetic_repo(
        tmp_path / "single",
        cities_by_cc={"SG": [_make_city("s1", "SG", "Singapore", rarity_mean_sqrt=90.0, pure_exclusive=90, streets=100)]},
    )
    rep2 = cdq.run_checks(data_dir2, config_dir2)
    assert _find(rep2, "rarity.bounds_violation", "error", "SG")

    # Country median rarity & cliché gap shifts vs baseline
    ten_cities = [_make_city(f"c{i}", "AA", f"C{i}", lat=40.0 + i * 0.2, rarity_mean_sqrt=60.0) for i in range(10)]
    data_dir3, config_dir3 = _build_synthetic_repo(tmp_path / "shift", cities_by_cc={"AA": ten_cities})
    base3 = json.loads((data_dir3 / "qa_baseline.json").read_text(encoding="utf-8"))
    base3["countries"]["AA"]["median_rarity_sqrt"] = 50.0  # +10 -> error
    base3["countries"]["AA"]["median_cliche_gap"] = -2.0   # +4 -> warn
    bp3 = tmp_path / "b3.json"
    bp3.write_text(json.dumps(base3), encoding="utf-8")
    rep3 = cdq.run_checks(data_dir3, config_dir3, baseline_path=bp3)
    assert _find(rep3, "rarity.country_median_shift", "error", "AA")
    assert _find(rep3, "rarity.country_cliche_gap_shift", "warn", "AA")


def test_geometry_invariants_outliers_and_fi_cnn_guard(tmp_path: Path):
    fi_bad = _make_city(
        "f1", "FI", "Kajaani",
        built_area_km2=50.0, muni_area_km2=10.0, vast_territory=True,
        median_street_m=13_000.0, mean_width_m=14.5, ms_road_segs=5,
    )
    fi_bad["p25_width_m"] = 20.0  # non-monotonic
    fi_bad["p75_width_m"] = 10.0
    aa_warn = _make_city(
        "a1", "AA", "LongRoad",
        median_street_m=6_000.0, mean_width_m=27.0,
    )
    aa_vast_miss = _make_city(
        "a2", "AA", "VastMissing",
        lat=41.0, built_area_km2=10.0, muni_area_km2=40_000.0, vast_territory=False,
    )
    data_dir, config_dir = _build_synthetic_repo(
        tmp_path,
        cities_by_cc={"FI": [fi_bad], "AA": [aa_warn, aa_vast_miss]},
    )
    # Force country median_street_m shift vs baseline
    base = json.loads((data_dir / "qa_baseline.json").read_text(encoding="utf-8"))
    base["countries"]["AA"]["median_street_m"] = 200.0
    bp = tmp_path / "base.json"
    bp.write_text(json.dumps(base), encoding="utf-8")

    rep = cdq.run_checks(data_dir, config_dir, baseline_path=bp)
    assert _find(rep, "geometry.built_exceeds_muni", "error", "FI")
    assert _find(rep, "geometry.vast_territory_flag_mismatch", "error", "FI")
    assert _find(rep, "geometry.vast_territory_flag_mismatch", "error", "AA")
    assert _find(rep, "geometry.city_median_street_length_high", "error", "FI")
    assert _find(rep, "geometry.city_median_street_length_high", "warn", "AA")
    assert _find(rep, "geometry.country_median_street_length_high", "error", "FI")
    assert _find(rep, "geometry.country_median_street_length_shift", "error", "AA")
    assert _find(rep, "geometry.road_width_invariants", "error", "FI")
    assert _find(rep, "geometry.road_width_outlier", "warn", "AA")


def test_coverage_normalization_zero_width_and_quality_spike(tmp_path: Path):
    ten_aa = [_make_city(f"a{i}", "AA", f"A{i}", lat=40.0 + i * 0.1, mean_width_m=None, ms_road_segs=None) for i in range(10)]
    data_dir, config_dir = _build_synthetic_repo(
        tmp_path,
        cities_by_cc={
            "AA": ten_aa,
            "BB": [_make_city("b1", "BB", "B1")],
        },
        country_cfgs=[
            {"code": "AA", "name": "AA", "languages": ["en", "missing_lang"]},
            {"code": "BB", "name": "BB", "languages": ["missing_only"]},
        ],
    )
    base = json.loads((data_dir / "qa_baseline.json").read_text(encoding="utf-8"))
    base["global"]["cities_with_road_width_pct"] = 95.0
    base["global"]["cities_with_warn_caveats_pct"] = 0.0
    base["countries"]["AA"]["width_coverage_pct"] = 80.0
    base["countries"]["AA"]["warn_caveat_pct"] = 0.0
    bp = tmp_path / "base.json"
    bp.write_text(json.dumps(base), encoding="utf-8")

    # Force a warn-caveat spike by giving AA cities small pool (already 10 < 20) vs 0 baseline
    rep = cdq.run_checks(data_dir, config_dir, baseline_path=bp)
    assert _find(rep, "coverage.normalization_incomplete", "warn", "AA")
    assert _find(rep, "coverage.normalization_incomplete", "error", "BB")
    assert _find(rep, "coverage.zero_width_country", "warn", "AA")
    assert _find(rep, "coverage.enrichment_coverage_drop", "error")
    assert _find(rep, "coverage.quality_warn_spike", "error")


# ---------------------------------------------------------------------------
# Exceptions, CLI exit codes, and determinism
# ---------------------------------------------------------------------------

def test_exceptions_waive_only_up_to_max_severity_and_track_unused_and_expired(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(
        tmp_path,
        cities_by_cc={
            "AA": [_make_city("a1", "AA", "NoWidth", mean_width_m=None, ms_road_segs=None, median_street_m=15_000.0)],
        },
        exceptions=[
            {
                "id": "waive-zero-width",
                "check": "coverage.zero_width_country",
                "scope": {"country": "AA"},
                "max_severity": "warn",
                "reason": "Known upstream gap.",
                "issue": "#38",
                "reviewed_at": "2026-12-28",
                "expires_after_release": "2026-01-01.0",
            },
            {
                "id": "cannot-waive-error",
                "check": "geometry.city_median_street_length_high",
                "scope": {"country": "AA"},
                "max_severity": "warn",
                "reason": "Warn waiver must not hide error.",
                "issue": "#38",
                "reviewed_at": "2026-12-28",
                "expires_after_release": None,
            },
            {
                "id": "unused-exc",
                "check": "duplicates.exact_coordinate",
                "scope": {"country": "ZZ"},
                "max_severity": "warn",
                "reason": "Not triggered.",
                "issue": "#38",
                "reviewed_at": "2026-12-28",
                "expires_after_release": None,
            },
        ],
    )
    rep = cdq.run_checks(data_dir, config_dir, exceptions_path=config_dir / "qa_exceptions.json")
    assert _find(rep, "coverage.zero_width_country") == []
    assert any(w["exception_id"] == "waive-zero-width" for w in rep["waived_findings"])
    # Warn exception MUST NOT waive the error
    assert _find(rep, "geometry.city_median_street_length_high", "error", "AA")
    assert "cannot-waive-error" in rep["summary"]["unused_exception_ids"]
    assert "unused-exc" in rep["summary"]["unused_exception_ids"]
    assert _find(rep, "schema.exception_expired", "warn")


@pytest.mark.parametrize(
    "bad_exceptions",
    [
        [{"id": "dup", "check": "coverage.zero_width_country", "scope": {}, "max_severity": "warn", "reason": "r", "reviewed_at": "2026-12-28"},
         {"id": "dup", "check": "coverage.zero_width_country", "scope": {}, "max_severity": "warn", "reason": "r", "reviewed_at": "2026-12-28"}],
        [{"id": "bad-check", "check": "no.such.check", "scope": {}, "max_severity": "warn", "reason": "r", "reviewed_at": "2026-12-28"}],
        [{"id": "no-reason", "check": "coverage.zero_width_country", "scope": {}, "max_severity": "warn", "reason": "  ", "reviewed_at": "2026-12-28"}],
        [{"id": "bad-scope", "check": "coverage.zero_width_country", "scope": {"bogus": "x"}, "max_severity": "warn", "reason": "r", "reviewed_at": "2026-12-28"}],
    ],
)
def test_invalid_exceptions_config_raises(tmp_path: Path, bad_exceptions: list[dict[str, Any]]):
    p = tmp_path / "exc.json"
    p.write_text(json.dumps({"exceptions": bad_exceptions}), encoding="utf-8")
    with pytest.raises(ValueError):
        cdq.load_exceptions(p)


def test_cli_exit_codes_report_writing_and_write_baseline_guard(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(
        tmp_path / "warn_case",
        cities_by_cc={
            "AA": [
                _make_city(
                    "a1", "AA", "NoWidth",
                    streets=100, pure_exclusive=100,
                    rarity_mean_sqrt=100.0, rarity_len_sqrt=100.0,
                    mean_width_m=None, ms_road_segs=None,
                )
            ]
        },
    )
    report_p = tmp_path / "warn_report.json"
    md_p = tmp_path / "warn_summary.md"
    # Warning exits 0 by default
    rc = cdq.main([
        "--data-dir", str(data_dir), "--config-dir", str(config_dir),
        "--report", str(report_p), "--summary-md", str(md_p), "--quiet",
    ])
    assert rc == 0 and report_p.exists() and md_p.exists()
    assert json.loads(report_p.read_text(encoding="utf-8"))["status"] == "pass_with_warnings"
    # --fail-on-warn exits 1
    rc_strict = cdq.main([
        "--data-dir", str(data_dir), "--config-dir", str(config_dir),
        "--fail-on-warn", "--quiet",
    ])
    assert rc_strict == 1

    # Error exits 1 AND still writes report; --write-baseline refuses to overwrite
    err_dir, err_cfg = _build_synthetic_repo(
        tmp_path / "err_case",
        cities_by_cc={"AA": [_make_city("a1", "AA", "Bad", built_area_km2=50.0, muni_area_km2=10.0)]},
        write_baseline_file=False,
    )
    err_report = tmp_path / "err_report.json"
    err_base = err_dir / "qa_baseline.json"
    rc_err = cdq.main([
        "--data-dir", str(err_dir), "--config-dir", str(err_cfg),
        "--write-baseline", "--baseline-out", str(err_base),
        "--report", str(err_report), "--quiet",
    ])
    assert rc_err == 1
    assert err_report.exists()
    assert not err_base.exists()


def test_outputs_are_byte_deterministic(tmp_path: Path):
    data_dir, config_dir = _build_synthetic_repo(tmp_path)
    r1, r2 = tmp_path / "r1.json", tmp_path / "r2.json"
    m1, m2 = tmp_path / "m1.md", tmp_path / "m2.md"
    b1, b2 = tmp_path / "b1.json", tmp_path / "b2.json"
    cdq.write_baseline(data_dir, config_dir, b1)
    cdq.write_baseline(data_dir, config_dir, b2)
    assert b1.read_bytes() == b2.read_bytes()
    assert cdq.main(["--data-dir", str(data_dir), "--config-dir", str(config_dir), "--report", str(r1), "--summary-md", str(m1), "--quiet"]) == 0
    assert cdq.main(["--data-dir", str(data_dir), "--config-dir", str(config_dir), "--report", str(r2), "--summary-md", str(m2), "--quiet"]) == 0
    assert hashlib.sha256(r1.read_bytes()).hexdigest() == hashlib.sha256(r2.read_bytes()).hexdigest()
    assert m1.read_bytes() == m2.read_bytes()


# ---------------------------------------------------------------------------
# Real repository artifact integrity
# ---------------------------------------------------------------------------

def test_real_qa_artifacts_and_report_integrity(tmp_path: Path):
    exc_path = ROOT / "config" / "qa_exceptions.json"
    base_path = ROOT / "data" / "qa_baseline.json"
    rep_path = ROOT / "data" / "qa_report.json"
    assert exc_path.exists()
    assert base_path.exists()
    assert rep_path.exists()
    assert base_path.stat().st_size < 2_800_000
    assert rep_path.stat().st_size < 2_800_000

    cdq.load_exceptions(exc_path)
    committed = json.loads(rep_path.read_text(encoding="utf-8"))
    assert committed["summary"]["active"]["error"] == 0

    fresh_path = tmp_path / "qa_report_fresh.json"
    rc = cdq.main([
        "--data-dir", str(ROOT / "data"),
        "--config-dir", str(ROOT / "config"),
        "--report", str(fresh_path),
        "--quiet",
    ])
    assert rc == 0
    assert fresh_path.read_bytes() == rep_path.read_bytes()

    for item in committed["findings"] + committed["waived_findings"]:
        assert item["check_id"] in cdq.ALL_CHECK_IDS
        assert item["metric"]
        if item["scope"] == "country":
            assert item["country"]
        elif item["scope"] == "city":
            assert item["country"] and (item["city_id"] or item["city_name"])
