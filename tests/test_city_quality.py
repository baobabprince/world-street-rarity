"""Tests for scripts/build_city_quality.py (#34)."""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build_city_quality as bcq  # noqa: E402


def _base_city(**overrides):
    city = {
        "id": "city-1",
        "country": "XX",
        "name": "Example",
        "region": "Central",
        "population": 100_000,
        "built_area_km2": 20.0,
        "muni_area_km2": 50.0,
        "built_share_pct": 40.0,
        "vast_territory": False,
        "streets": 800,
        "pop_per_street": 125.0,
        "mean_width_m": 11.5,
        "ms_road_segs": 1200,
        "founded_year": 1850,
        "founded_type": "founded",
    }
    city.update(overrides)
    return city


def _base_ctx(**overrides):
    ctx = {
        "area_mode": "locality",
        "languages": ["en"],
        "missing_languages": [],
        "affix_rules": 25,
        "multilingual_tags": False,
        "cities": 50,
    }
    ctx.update(overrides)
    return ctx


def test_complete_city_has_no_caveats():
    res = bcq.evaluate_city_quality(_base_city(), _base_ctx())
    assert res["dimensions"] == {
        "street_sample": "dense",
        "geography": "compact",
        "metadata": "complete",
        "road_width": "dense",
        "founding_year": "present",
        "normalization": "configured",
        "comparison_pool": "adequate",
    }
    assert res["missing_fields"] == []
    assert res["caveats"] == []


@pytest.mark.parametrize(
    "streets,pps,expected",
    [
        (None, None, "missing"),
        (float("nan"), None, "missing"),
        (float("inf"), None, "missing"),
        (-1, None, "missing"),
        (True, None, "missing"),
        (0, None, "very_sparse"),
        (49, None, "very_sparse"),
        (50, None, "sparse"),
        (199, None, "sparse"),
        (200, None, "moderate"),
        (499, None, "moderate"),
        (500, None, "dense"),
        (600, 2000.0, "dense"),
        (600, 2000.1, "sparse"),
        (600, 5000.0, "sparse"),
        (600, 5000.1, "very_sparse"),
    ],
)
def test_street_sample_boundaries(streets, pps, expected):
    res = bcq.evaluate_city_quality(_base_city(streets=streets, pop_per_street=pps), _base_ctx())
    assert res["dimensions"]["street_sample"] == expected


def test_zero_population_is_missing_not_sparse_or_zero():
    res = bcq.evaluate_city_quality(
        _base_city(population=0, streets=600, pop_per_street=9999.0),
        _base_ctx(),
    )
    assert res["dimensions"]["metadata"] == "partial"
    assert "population" in res["missing_fields"]
    assert "missing_population" in res["caveats"]
    # Invalid population must not trigger sparse_osm_for_population
    assert res["dimensions"]["street_sample"] == "dense"
    assert "sparse_osm_for_population" not in res["caveats"]


@pytest.mark.parametrize(
    "built,muni,share,vast,expected",
    [
        (None, 50.0, 40.0, False, "missing"),
        (20.0, None, 40.0, False, "missing"),
        (20.0, 50.0, None, False, "missing"),
        (0.0, 50.0, 0.0, False, "missing"),
        (20.0, 0.0, 0.0, False, "missing"),
        (5.0, 50000.0, 0.0, True, "vast_territory"),
        (1.0, 50000.0, 0.0, 1, "vast_territory"),
        (1.0, 100.0, 0.0, False, "sprawling"),
        (4.9, 100.0, 4.9, False, "sprawling"),
        (5.0, 100.0, 5.0, False, "mixed"),
        (24.9, 100.0, 24.9, False, "mixed"),
        (25.0, 100.0, 25.0, False, "compact"),
    ],
)
def test_geography_boundaries(built, muni, share, vast, expected):
    res = bcq.evaluate_city_quality(
        _base_city(
            built_area_km2=built,
            muni_area_km2=muni,
            built_share_pct=share,
            vast_territory=vast,
        ),
        _base_ctx(),
    )
    assert res["dimensions"]["geography"] == expected


def test_metadata_missing_vs_partial_vs_complete():
    all_missing = bcq.evaluate_city_quality(
        _base_city(population=0, built_area_km2=None, muni_area_km2=0, region="  "),
        _base_ctx(),
    )
    assert all_missing["dimensions"]["metadata"] == "missing"
    assert all_missing["missing_fields"] == ["population", "built_area", "muni_area", "region"]
    assert "missing_population" in all_missing["caveats"]
    assert "missing_metadata" in all_missing["caveats"]

    no_region = bcq.evaluate_city_quality(_base_city(region=None), _base_ctx())
    assert no_region["dimensions"]["metadata"] == "partial"
    assert no_region["missing_fields"] == ["region"]
    assert "missing_population" not in no_region["caveats"]
    assert "missing_metadata" in no_region["caveats"]


@pytest.mark.parametrize(
    "width,segs,expected",
    [
        (None, 500, "missing"),
        (10.0, None, "missing"),
        (10.0, 0, "missing"),
        (10.0, -5, "missing"),
        (float("nan"), 500, "missing"),
        (10.0, 1, "thin"),
        (10.0, 99, "thin"),
        (10.0, 100, "moderate"),
        (10.0, 499, "moderate"),
        (10.0, 500, "dense"),
    ],
)
def test_road_width_boundaries(width, segs, expected):
    res = bcq.evaluate_city_quality(_base_city(mean_width_m=width, ms_road_segs=segs), _base_ctx())
    assert res["dimensions"]["road_width"] == expected


@pytest.mark.parametrize(
    "year,ftype,expected",
    [
        (None, None, "missing"),
        (float("nan"), "founded", "missing"),
        (-753, "founded", "present"),
        (0, "founded", "present"),
        (1900, None, "present"),
        (1249, "earliest_record", "earliest_record"),
    ],
)
def test_founding_year_boundaries(year, ftype, expected):
    res = bcq.evaluate_city_quality(
        _base_city(founded_year=year, founded_type=ftype),
        _base_ctx(),
    )
    assert res["dimensions"]["founding_year"] == expected


def test_normalization_includes_fused_affixes_and_detects_missing_or_partial():
    languages = {
        "ja": {
            "prefixes": [],
            "suffixes": ["通り", "通", "大通り", "街道", "筋"],
            "fused_suffixes": ["大通り", "通り", "通", "本通", "街道", "小路"],
        },
        "th": {
            "prefixes": ["ถนน"],
            "fused_prefixes": ["ทางหลวง", "ถนน"],
            "suffixes": ["road"],
            "fused_suffixes": [],
        },
    }
    ctx_ja = bcq.build_country_context({"languages": ["ja"]}, languages, 100)
    assert ctx_ja["affix_rules"] == 11
    assert ctx_ja["area_mode"] == "locality"
    assert bcq.evaluate_city_quality(_base_city(), ctx_ja)["dimensions"]["normalization"] == "configured"

    ctx_th = bcq.build_country_context({"languages": ["th"], "lang_tags": {"th": "th"}}, languages, 100)
    assert ctx_th["affix_rules"] == 4
    assert ctx_th["multilingual_tags"] is True

    ctx_partial = bcq.build_country_context({"languages": ["ja", "xx"]}, languages, 100)
    res_partial = bcq.evaluate_city_quality(_base_city(), ctx_partial)
    assert res_partial["dimensions"]["normalization"] == "partial"
    assert "missing_normalization_rules" in res_partial["caveats"]

    ctx_missing = bcq.build_country_context({"languages": ["xx"]}, languages, 100)
    res_missing = bcq.evaluate_city_quality(_base_city(), ctx_missing)
    assert res_missing["dimensions"]["normalization"] == "missing"
    assert "missing_normalization_rules" in res_missing["caveats"]

    res_none = bcq.evaluate_city_quality(_base_city(), None)
    assert res_none["dimensions"]["normalization"] == "missing"
    assert res_none["dimensions"]["comparison_pool"] == "missing"


@pytest.mark.parametrize(
    "pool,expected,caveat",
    [
        (None, "missing", None),
        (0, "missing", None),
        (1, "single_city", "single_city_country"),
        (2, "small_pool", "small_country_pool"),
        (19, "small_pool", "small_country_pool"),
        (20, "adequate", None),
    ],
)
def test_comparison_pool_boundaries(pool, expected, caveat):
    res = bcq.evaluate_city_quality(_base_city(), _base_ctx(cities=pool))
    assert res["dimensions"]["comparison_pool"] == expected
    if caveat:
        assert caveat in res["caveats"]
    else:
        assert "single_city_country" not in res["caveats"]
        assert "small_country_pool" not in res["caveats"]


def test_all_caveat_codes_positive_and_negative():
    clean = bcq.evaluate_city_quality(_base_city(), _base_ctx())
    assert clean["caveats"] == []

    # 0: very_small_street_sample (mutually exclusive with 1: small_street_sample)
    c0 = bcq.evaluate_city_quality(_base_city(streets=49), _base_ctx())
    assert "very_small_street_sample" in c0["caveats"]
    assert "small_street_sample" not in c0["caveats"]

    # 1: small_street_sample
    c1 = bcq.evaluate_city_quality(_base_city(streets=50), _base_ctx())
    assert "small_street_sample" in c1["caveats"]
    assert "very_small_street_sample" not in c1["caveats"]
    c1_hi = bcq.evaluate_city_quality(_base_city(streets=200), _base_ctx())
    assert "small_street_sample" not in c1_hi["caveats"]

    # 2: sparse_osm_for_population
    c2 = bcq.evaluate_city_quality(_base_city(pop_per_street=2000.1), _base_ctx())
    assert "sparse_osm_for_population" in c2["caveats"]

    # 3: vast_territory_boundary (mutually exclusive with 4: low_built_share_boundary)
    c3 = bcq.evaluate_city_quality(_base_city(built_share_pct=0.0, vast_territory=True), _base_ctx())
    assert "vast_territory_boundary" in c3["caveats"]
    assert "low_built_share_boundary" not in c3["caveats"]

    # 4: low_built_share_boundary
    c4 = bcq.evaluate_city_quality(_base_city(built_share_pct=4.9, vast_territory=False), _base_ctx())
    assert "low_built_share_boundary" in c4["caveats"]

    # 5 & 6: missing_population & missing_metadata
    c56 = bcq.evaluate_city_quality(_base_city(population=0, region=""), _base_ctx())
    assert "missing_population" in c56["caveats"]
    assert "missing_metadata" in c56["caveats"]

    # 7 & 8: missing_road_width vs thin_road_width_sample
    c7 = bcq.evaluate_city_quality(_base_city(mean_width_m=None, ms_road_segs=None), _base_ctx())
    assert "missing_road_width" in c7["caveats"]
    assert "thin_road_width_sample" not in c7["caveats"]
    c8 = bcq.evaluate_city_quality(_base_city(mean_width_m=10.0, ms_road_segs=99), _base_ctx())
    assert "thin_road_width_sample" in c8["caveats"]
    assert "missing_road_width" not in c8["caveats"]

    # 9: missing_founding_year
    c9 = bcq.evaluate_city_quality(_base_city(founded_year=None), _base_ctx())
    assert "missing_founding_year" in c9["caveats"]

    # 10: missing_normalization_rules
    c10 = bcq.evaluate_city_quality(_base_city(), _base_ctx(affix_rules=0))
    assert "missing_normalization_rules" in c10["caveats"]

    # 11 & 12: single_city_country & small_country_pool
    c11 = bcq.evaluate_city_quality(_base_city(), _base_ctx(cities=1))
    assert "single_city_country" in c11["caveats"]
    assert "small_country_pool" not in c11["caveats"]
    c12 = bcq.evaluate_city_quality(_base_city(), _base_ctx(cities=19))
    assert "small_country_pool" in c12["caveats"]
    assert "single_city_country" not in c12["caveats"]


def test_chunked_parts_and_plain_precedence(tmp_path):
    cdir = tmp_path / "countries"
    cdir.mkdir()
    chunked = json.dumps([_base_city(id="b"), _base_city(id="a")])
    split_at = len(chunked) // 2
    (cdir / "ZZ.json.part01").write_text(chunked[:split_at], encoding="utf-8")
    (cdir / "ZZ.json.part02").write_text(chunked[split_at:], encoding="utf-8")
    assert bcq.list_logical_json(cdir) == ["ZZ.json"]
    parsed = bcq.read_json_or_parts(cdir / "ZZ.json")
    assert [c["id"] for c in parsed] == ["b", "a"]

    # Plain file wins over stale .partNN chunks
    plain = json.dumps([_base_city(id="fresh")])
    (cdir / "ZZ.json").write_text(plain, encoding="utf-8")
    assert bcq.list_logical_json(cdir) == ["ZZ.json"]
    assert [c["id"] for c in bcq.read_json_or_parts(cdir / "ZZ.json")] == ["fresh"]


def test_write_city_quality_is_byte_deterministic(tmp_path):
    data_dir = tmp_path / "data"
    cfg_dir = tmp_path / "config"
    (data_dir / "countries").mkdir(parents=True)
    cfg_dir.mkdir(parents=True)

    (data_dir / "summary.json").write_text(
        json.dumps({
            "updated_at": "2026-12-24",
            "overture_release": "2026-11-18.0",
            "countries": [{"code": "ZZ", "cities_count": 2}, {"code": "AA", "cities_count": 1}],
        }),
        encoding="utf-8",
    )
    (data_dir / "countries" / "ZZ.json").write_text(
        json.dumps([_base_city(id="z2", country="ZZ"), _base_city(id="z1", country="ZZ")]),
        encoding="utf-8",
    )
    (data_dir / "countries" / "AA.json").write_text(
        json.dumps([_base_city(id="a1", country="AA", population=0)]),
        encoding="utf-8",
    )
    (cfg_dir / "countries.json").write_text(
        json.dumps({"countries": [{"code": "ZZ", "languages": ["en"]}, {"code": "AA", "languages": ["en"]}]}),
        encoding="utf-8",
    )
    (cfg_dir / "languages.json").write_text(
        json.dumps({"en": {"prefixes": ["st"], "suffixes": ["rd"], "fused_prefixes": [], "fused_suffixes": []}}),
        encoding="utf-8",
    )

    out1 = tmp_path / "out1.json"
    out2 = tmp_path / "out2.json"
    bcq.write_city_quality(data_dir=data_dir, config_dir=cfg_dir, out_path=out1)
    bcq.write_city_quality(data_dir=data_dir, config_dir=cfg_dir, out_path=out2)

    b1 = out1.read_bytes()
    b2 = out2.read_bytes()
    assert b1 == b2
    assert hashlib.sha256(b1).hexdigest() == hashlib.sha256(b2).hexdigest()
    art = json.loads(b1.decode("utf-8"))
    # Cities sorted deterministically by (cc, id)
    assert [(r[0], r[1]) for r in art["cities"]["rows"]] == [("AA", "a1"), ("ZZ", "z1"), ("ZZ", "z2")]


def test_real_city_quality_artifact_integrity_and_benchmarks():
    path = ROOT / "data" / "city_quality.json"
    assert path.exists()
    assert path.stat().st_size < 2_800_000

    cq = json.loads(path.read_text(encoding="utf-8"))
    summary = json.loads((ROOT / "data" / "summary.json").read_text(encoding="utf-8"))

    assert cq["profile_version"] == bcq.PROFILE_VERSION
    assert cq["global"]["total_cities"] == summary["total_cities"]
    assert cq["global"]["total_countries"] == summary["total_countries"]
    assert len(cq["cities"]["rows"]) == cq["global"]["total_cities"]
    assert cq["caveat_codes"] == bcq.CAVEAT_CODES
    assert cq["status_tables"] == bcq.STATUS_TABLES

    rows_by_key = {(r[0], r[1]): r for r in cq["cities"]["rows"]}
    dim_order = list(cq["status_tables"].keys())

    def decode(cc: str, name: str):
        clist = bcq.read_json_or_parts(ROOT / "data" / "countries" / f"{cc}.json")
        city = next(c for c in clist if c["name"] == name)
        row = rows_by_key[(cc, str(city["id"]))]
        dims = {d: cq["status_tables"][d][row[2 + i]] for i, d in enumerate(dim_order)}
        cavs = [cq["caveat_codes"][ci] for ci in row[-1]]
        return dims, cavs

    rome_dims, rome_cavs = decode("IT", "Rome")
    assert rome_dims["street_sample"] == "dense"
    assert rome_dims["founding_year"] == "present"  # negative ancient year -753 is valid
    assert rome_cavs == []

    lagos_dims, lagos_cavs = decode("NG", "Lagos")
    assert lagos_dims["street_sample"] == "very_sparse"
    assert "sparse_osm_for_population" in lagos_cavs

    broome_dims, broome_cavs = decode("AU", "Broome")
    assert broome_dims["geography"] == "vast_territory"
    assert "vast_territory_boundary" in broome_cavs

    canillo_dims, canillo_cavs = decode("AD", "Canillo")
    assert canillo_dims["metadata"] == "partial"
    assert "missing_population" in canillo_cavs

    sg_dims, sg_cavs = decode("SG", "Singapore")
    assert sg_dims["comparison_pool"] == "single_city"
    assert "single_city_country" in sg_cavs
