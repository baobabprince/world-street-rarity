"""Tests for batch splitting (make_batches) and summary merging (merge_summary)."""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from make_batches import make_batches  # noqa: E402
from merge_summary import merge  # noqa: E402


def test_batches_cover_all_countries_once_and_balance():
    streets = {f"C{i:02d}": 1000 - i * 10 for i in range(40)}
    streets["US"] = 5000
    batches = make_batches(streets, n_batches=8)
    assert len(batches) == 8
    codes = [c for b in batches for c in b["countries"]]
    assert sorted(codes) == sorted(streets)
    assert batches[0]["countries"] == ["US"]  # oversized country goes solo
    rest_loads = [b["streets"] for b in batches[1:]]
    assert max(rest_loads) - min(rest_loads) <= 1000


def test_real_batches_file_is_consistent():
    payload = json.loads((ROOT / "config" / "batches.json").read_text(encoding="utf-8"))
    config = json.loads((ROOT / "config" / "countries.json").read_text(encoding="utf-8"))
    codes = [c for b in payload["batches"] for c in b["countries"]]
    assert sorted(codes) == sorted(c["code"] for c in config["countries"])
    assert len(payload["batches"]) == 16


def _write_country(data_dir: Path, code: str, cities: list, streets: dict):
    (data_dir / "countries").mkdir(parents=True, exist_ok=True)
    (data_dir / "search").mkdir(parents=True, exist_ok=True)
    (data_dir / "countries" / f"{code}.json").write_text(json.dumps(cities))
    (data_dir / "search" / f"{code}.json").write_text(
        json.dumps({"country": code, "cities_count": len(cities), "cities": [], "streets": streets})
    )


def test_merge_recomputes_totals_and_cross_shared(tmp_path):
    config = {
        "overture_release": "2026-11-18.0",
        "defaults": {"min_population": 10000, "min_streets": 20, "min_named_streets": 5},
        "countries": [{"code": c} for c in ("AA", "BB", "CC")],
    }
    batches = [
        {"batch": 1, "countries": ["AA", "BB"], "streets": 0},
        {"batch": 2, "countries": ["CC"], "streets": 0},
    ]
    for code in ("AA", "BB", "CC"):
        _write_country(
            tmp_path, code,
            [{"name": "x", "founded_year": 1900, "mean_width_m": 5.0}],
            {"central": ["Central", 4]},
        )
    frag = lambda codes: {  # noqa: E731
        "countries": [
            {"code": c, "cities_count": 1, "total_city_streets": 10} for c in codes
        ]
    }
    base = {"total_cities": 3, "cross_country_shared": []}
    out = merge({1: frag(["AA", "BB"]), 2: frag(["CC"])}, batches, config, base, tmp_path)
    assert out["total_countries"] == 3
    assert out["total_cities"] == 3
    assert out["total_city_streets"] == 30
    assert out["total_with_founded_year"] == 3
    assert out["total_with_road_width"] == 3
    assert out["cross_country_shared"][0]["key"] == "central"
    assert out["cross_country_shared"][0]["countries_count"] == 3


def test_merge_refuses_missing_fragment_and_city_drift(tmp_path):
    config = {
        "overture_release": "x",
        "defaults": {"min_population": 1, "min_streets": 1},
        "countries": [{"code": "AA"}],
    }
    batches = [{"batch": 1, "countries": ["AA"], "streets": 0}]
    _write_country(tmp_path, "AA", [{}], {})
    with pytest.raises(SystemExit):
        merge({}, batches, config, {"total_cities": 1}, tmp_path)
    frag = {1: {"countries": [{"code": "AA", "cities_count": 100, "total_city_streets": 1}]}}
    with pytest.raises(SystemExit):
        merge(frag, batches, config, {"total_cities": 1}, tmp_path)
