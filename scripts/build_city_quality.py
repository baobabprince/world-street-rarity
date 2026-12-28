#!/usr/bin/env python3
"""Build data/city_quality.json (#34): a transparent, deterministic city-level
data quality and coverage profile kept strictly separate from street-name rarity.

Core rules (mirrored verbatim in app/src/lib/cityQuality.ts and guarded by a
cross-language parity test):
- No opaque 0-100 composite score: 7 independent dimensions + structured caveats.
- Missing data is strictly distinct from a low/sparse score ("missing" status,
  never 0, "sparse", or "thin"). In particular, population <= 0 (fallback
  localities lacking population metadata) is treated as missing population.
- Deterministic output: no wall-clock timestamps, countries sorted by ISO code,
  cities sorted by (cc, id).
- Handles both plain data/countries/<CC>.json and chunked .json.partNN files
  (plain file wins if both exist, matching app/scripts/build-indexes.mjs).
"""
from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CONFIG_DIR = ROOT / "config"
DEFAULT_OUT = DATA_DIR / "city_quality.json"

PROFILE_VERSION = 1

PART_RE = re.compile(r"^(.+\.json)\.part(\d+)$")

STATUS_TABLES: dict[str, list[str]] = {
    "street_sample": ["dense", "moderate", "sparse", "very_sparse", "missing"],
    "geography": ["compact", "mixed", "sprawling", "vast_territory", "missing"],
    "metadata": ["complete", "partial", "missing"],
    "road_width": ["dense", "moderate", "thin", "missing"],
    "founding_year": ["present", "earliest_record", "missing"],
    "normalization": ["configured", "partial", "missing"],
    "comparison_pool": ["adequate", "small_pool", "single_city", "missing"],
}

DIMENSION_ORDER: list[str] = list(STATUS_TABLES.keys())

DIMENSION_DEFINITIONS: dict[str, dict[str, Any]] = {
    "street_sample": {
        "label": "Street sample & density",
        "inputs": ["streets", "pop_per_street", "population"],
        "rule": (
            "missing if streets is null/non-finite/<0; very_sparse if streets < 50 "
            "or (valid pop and pop_per_street > 5000); sparse if streets < 200 or "
            "(valid pop and pop_per_street > 2000); moderate if streets < 500; else dense."
        ),
    },
    "geography": {
        "label": "Boundary & built-up geography",
        "inputs": ["built_area_km2", "muni_area_km2", "built_share_pct", "vast_territory"],
        "rule": (
            "missing if built_area_km2, muni_area_km2, or built_share_pct is null/non-finite "
            "or area <= 0; vast_territory if vast_territory flag is true; sprawling if "
            "built_share_pct < 5.0; mixed if built_share_pct < 25.0; else compact."
        ),
    },
    "metadata": {
        "label": "Core metadata completeness",
        "inputs": ["population", "built_area_km2", "muni_area_km2", "region"],
        "rule": (
            "Checks population > 0, built_area_km2 > 0, muni_area_km2 > 0, and non-empty "
            "region string: missing if all 4 missing, partial if 1-3 missing, else complete."
        ),
    },
    "road_width": {
        "label": "ML road-width coverage",
        "inputs": ["mean_width_m", "ms_road_segs"],
        "rule": (
            "missing if mean_width_m or ms_road_segs is null/non-finite or ms_road_segs <= 0; "
            "thin if ms_road_segs < 100; moderate if ms_road_segs < 500; else dense."
        ),
    },
    "founding_year": {
        "label": "Founding year coverage",
        "inputs": ["founded_year", "founded_type"],
        "rule": (
            "missing if founded_year is null/non-finite (negative ancient years are valid); "
            "earliest_record if founded_type == 'earliest_record'; else present."
        ),
    },
    "normalization": {
        "label": "Language normalization rules",
        "inputs": ["config/countries.json:languages", "config/languages.json"],
        "rule": (
            "Country-level rule check summing prefixes, suffixes, fused_prefixes, and "
            "fused_suffixes across configured languages: missing if no country config, "
            "no languages, or 0 affix rules; partial if any configured language lacks a "
            "rule dict; else configured. Per-street match provenance is tracked in #35."
        ),
    },
    "comparison_pool": {
        "label": "Within-country comparison pool",
        "inputs": ["summary.countries[].cities_count"],
        "rule": (
            "missing if country city count is null/non-finite/<=0; single_city if == 1; "
            "small_pool if < 20; else adequate."
        ),
    },
}

CAVEAT_CODES: list[str] = [
    "very_small_street_sample",
    "small_street_sample",
    "sparse_osm_for_population",
    "vast_territory_boundary",
    "low_built_share_boundary",
    "missing_population",
    "missing_metadata",
    "missing_road_width",
    "thin_road_width_sample",
    "missing_founding_year",
    "missing_normalization_rules",
    "single_city_country",
    "small_country_pool",
]

CAVEAT_DEFINITIONS: dict[str, dict[str, str]] = {
    "very_small_street_sample": {
        "severity": "warn",
        "description": "Fewer than 50 named streets; rarity scores are highly sensitive to individual names.",
    },
    "small_street_sample": {
        "severity": "info",
        "description": "50–199 named streets; interpret rarity scores with moderate sample caution.",
    },
    "sparse_osm_for_population": {
        "severity": "warn",
        "description": "Over 2,000 residents per named street; likely under-mapped in OpenStreetMap.",
    },
    "vast_territory_boundary": {
        "severity": "warn",
        "description": "Vast administrative boundary (>25,000 km² and <0.2% built up); municipal area is non-urban.",
    },
    "low_built_share_boundary": {
        "severity": "info",
        "description": "Less than 5% of the municipal boundary is actively built up; urban-core filtering applies.",
    },
    "missing_population": {
        "severity": "warn",
        "description": "No positive population record; density and residents-per-street metrics are unavailable.",
    },
    "missing_metadata": {
        "severity": "info",
        "description": "One or more core metadata fields (built area, municipal area, or region) are missing.",
    },
    "missing_road_width": {
        "severity": "info",
        "description": "No Microsoft ML road-width detections for this city; not zero width.",
    },
    "thin_road_width_sample": {
        "severity": "warn",
        "description": "Fewer than 100 ML road-width segments; width estimates may be noisy.",
    },
    "missing_founding_year": {
        "severity": "info",
        "description": "No Wikidata founding year or earliest written record linked to this city.",
    },
    "missing_normalization_rules": {
        "severity": "warn",
        "description": "Country has missing or incomplete street-name normalization rule configuration.",
    },
    "single_city_country": {
        "severity": "warn",
        "description": "Only city in its country unit; within-country rarity is 100 by construction.",
    },
    "small_country_pool": {
        "severity": "warn",
        "description": "Country has fewer than 20 cities; within-country rarity is inflated by the small pool.",
    },
}

_STATUS_INDEX: dict[str, dict[str, int]] = {
    dim: {status: i for i, status in enumerate(statuses)}
    for dim, statuses in STATUS_TABLES.items()
}
_CAVEAT_INDEX: dict[str, int] = {code: i for i, code in enumerate(CAVEAT_CODES)}
_WARN_CAVEATS: set[str] = {
    code for code, meta in CAVEAT_DEFINITIONS.items() if meta["severity"] == "warn"
}


def _finite_number(value: Any) -> float | None:
    """Return float if value is a finite real number (excluding bool), else None."""
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _nonempty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def list_logical_json(directory: Path) -> list[str]:
    """Return sorted unique logical .json filenames across plain and .partNN files."""
    if not directory.exists():
        return []
    names: set[str] = set()
    for entry in directory.iterdir():
        if not entry.is_file():
            continue
        name = entry.name
        if name.endswith(".json"):
            names.add(name)
        else:
            m = PART_RE.match(name)
            if m:
                names.add(m.group(1))
    return sorted(names)


def read_json_or_parts(path: Path) -> Any:
    """Read a plain .json file if present, else concatenate sorted .json.partNN files."""
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    parts: list[tuple[int, Path]] = []
    prefix = f"{path.name}.part"
    if path.parent.exists():
        for entry in path.parent.iterdir():
            if entry.is_file() and entry.name.startswith(prefix):
                suffix = entry.name[len(prefix):]
                if suffix.isdigit():
                    parts.append((int(suffix), entry))
    if not parts:
        raise FileNotFoundError(f"No file found for {path} (and no .partNN chunks)")
    parts.sort(key=lambda item: item[0])
    text = "".join(p.read_text(encoding="utf-8") for _, p in parts)
    return json.loads(text)


def build_country_context(
    country_cfg: dict[str, Any] | None,
    languages_cfg: dict[str, Any],
    cities_count: int | None,
) -> dict[str, Any]:
    """Summarize country-level boundary source, normalization rules, and pool size."""
    area_mode: str | None = None
    languages: list[str] = []
    missing_languages: list[str] = []
    affix_rules = 0
    multilingual_tags = False

    if isinstance(country_cfg, dict):
        raw_mode = country_cfg.get("area_mode")
        area_mode = raw_mode.strip() if _nonempty_str(raw_mode) else "locality"
        raw_langs = country_cfg.get("languages")
        if isinstance(raw_langs, list):
            languages = [str(lg) for lg in raw_langs if _nonempty_str(lg)]
        multilingual_tags = bool(country_cfg.get("lang_tags"))
        for lg in languages:
            rule = languages_cfg.get(lg)
            if not isinstance(rule, dict):
                missing_languages.append(lg)
                continue
            for field in ("prefixes", "suffixes", "fused_prefixes", "fused_suffixes"):
                items = rule.get(field)
                if isinstance(items, list):
                    affix_rules += len(items)

    count_val = _finite_number(cities_count)
    cities_int = int(count_val) if count_val is not None and count_val > 0 else None

    return {
        "area_mode": area_mode,
        "languages": languages,
        "missing_languages": missing_languages,
        "affix_rules": affix_rules,
        "multilingual_tags": multilingual_tags,
        "cities": cities_int,
    }


def evaluate_city_quality(city: dict[str, Any], country_ctx: dict[str, Any] | None) -> dict[str, Any]:
    """Evaluate all 7 transparent quality dimensions and caveats for one city record."""
    pop = _finite_number(city.get("population"))
    has_pop = pop is not None and pop > 0

    built_area = _finite_number(city.get("built_area_km2"))
    has_built_area = built_area is not None and built_area > 0

    muni_area = _finite_number(city.get("muni_area_km2"))
    has_muni_area = muni_area is not None and muni_area > 0

    has_region = _nonempty_str(city.get("region"))

    built_share = _finite_number(city.get("built_share_pct"))
    vast_flag = city.get("vast_territory")
    is_vast = vast_flag is True or vast_flag == 1

    streets = _finite_number(city.get("streets"))
    raw_pps = _finite_number(city.get("pop_per_street"))
    pps = raw_pps if has_pop and raw_pps is not None and raw_pps > 0 else None

    mean_width = _finite_number(city.get("mean_width_m"))
    ms_segs = _finite_number(city.get("ms_road_segs"))

    founded_year = _finite_number(city.get("founded_year"))
    founded_type = city.get("founded_type")

    # 1. street_sample
    if streets is None or streets < 0:
        street_sample = "missing"
    elif streets < 50 or (pps is not None and pps > 5000):
        street_sample = "very_sparse"
    elif streets < 200 or (pps is not None and pps > 2000):
        street_sample = "sparse"
    elif streets < 500:
        street_sample = "moderate"
    else:
        street_sample = "dense"

    # 2. geography
    if not has_built_area or not has_muni_area or built_share is None:
        geography = "missing"
    elif is_vast:
        geography = "vast_territory"
    elif built_share < 5.0:
        geography = "sprawling"
    elif built_share < 25.0:
        geography = "mixed"
    else:
        geography = "compact"

    # 3. metadata (canonical order)
    missing_fields: list[str] = []
    if not has_pop:
        missing_fields.append("population")
    if not has_built_area:
        missing_fields.append("built_area")
    if not has_muni_area:
        missing_fields.append("muni_area")
    if not has_region:
        missing_fields.append("region")

    if len(missing_fields) == 4:
        metadata = "missing"
    elif missing_fields:
        metadata = "partial"
    else:
        metadata = "complete"

    # 4. road_width
    if mean_width is None or ms_segs is None or ms_segs <= 0:
        road_width = "missing"
    elif ms_segs < 100:
        road_width = "thin"
    elif ms_segs < 500:
        road_width = "moderate"
    else:
        road_width = "dense"

    # 5. founding_year (negative ancient years like -753 are valid, NOT missing)
    if founded_year is None:
        founding_year = "missing"
    elif founded_type == "earliest_record":
        founding_year = "earliest_record"
    else:
        founding_year = "present"

    # 6. normalization (country-level rule configuration)
    if not isinstance(country_ctx, dict):
        normalization = "missing"
    else:
        langs = country_ctx.get("languages") or []
        missing_langs = country_ctx.get("missing_languages") or []
        affix_rules = _finite_number(country_ctx.get("affix_rules")) or 0
        if not langs or affix_rules <= 0:
            normalization = "missing"
        elif missing_langs:
            normalization = "partial"
        else:
            normalization = "configured"

    # 7. comparison_pool
    pool_size = _finite_number(country_ctx.get("cities")) if isinstance(country_ctx, dict) else None
    if pool_size is None or pool_size <= 0:
        comparison_pool = "missing"
    elif pool_size == 1:
        comparison_pool = "single_city"
    elif pool_size < 20:
        comparison_pool = "small_pool"
    else:
        comparison_pool = "adequate"

    dimensions = {
        "street_sample": street_sample,
        "geography": geography,
        "metadata": metadata,
        "road_width": road_width,
        "founding_year": founding_year,
        "normalization": normalization,
        "comparison_pool": comparison_pool,
    }

    caveats: list[str] = []
    if streets is not None and 0 <= streets < 50:
        caveats.append("very_small_street_sample")
    elif streets is not None and 50 <= streets < 200:
        caveats.append("small_street_sample")
    if pps is not None and pps > 2000:
        caveats.append("sparse_osm_for_population")
    if geography == "vast_territory":
        caveats.append("vast_territory_boundary")
    elif geography == "sprawling":
        caveats.append("low_built_share_boundary")
    if "population" in missing_fields:
        caveats.append("missing_population")
    if any(f in missing_fields for f in ("built_area", "muni_area", "region")):
        caveats.append("missing_metadata")
    if road_width == "missing":
        caveats.append("missing_road_width")
    elif road_width == "thin":
        caveats.append("thin_road_width_sample")
    if founding_year == "missing":
        caveats.append("missing_founding_year")
    if normalization in ("missing", "partial"):
        caveats.append("missing_normalization_rules")
    if comparison_pool == "single_city":
        caveats.append("single_city_country")
    elif comparison_pool == "small_pool":
        caveats.append("small_country_pool")

    return {
        "dimensions": dimensions,
        "missing_fields": missing_fields,
        "caveats": caveats,
    }


def _empty_counters() -> tuple[dict[str, dict[str, int]], dict[str, int]]:
    dim_counts = {
        dim: {status: 0 for status in statuses}
        for dim, statuses in STATUS_TABLES.items()
    }
    caveat_counts = {code: 0 for code in CAVEAT_CODES}
    return dim_counts, caveat_counts


def build_city_quality_artifact(
    data_dir: Path = DATA_DIR,
    config_dir: Path = CONFIG_DIR,
) -> dict[str, Any]:
    """Generate the complete deterministic city_quality.json structure."""
    summary = read_json_or_parts(data_dir / "summary.json")
    manifest_path = data_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else None
    dataset_version = (
        manifest.get("dataset_version")
        if isinstance(manifest, dict) and _nonempty_str(manifest.get("dataset_version"))
        else f"{summary.get('updated_at')}+overture.{summary.get('overture_release')}"
    )

    countries_cfg_data = json.loads((config_dir / "countries.json").read_text(encoding="utf-8"))
    languages_cfg = json.loads((config_dir / "languages.json").read_text(encoding="utf-8"))
    cfg_by_cc: dict[str, dict[str, Any]] = {
        str(c["code"]): c for c in countries_cfg_data.get("countries", []) if "code" in c
    }

    country_dir = data_dir / "countries"
    logical_files = list_logical_json(country_dir)
    cities_by_cc: dict[str, list[dict[str, Any]]] = {}
    for fname in logical_files:
        cc = fname[:-5]
        raw_list = read_json_or_parts(country_dir / fname)
        cities_by_cc[cc] = sorted(raw_list, key=lambda c: str(c.get("id", "")))

    summary_counts: dict[str, int | None] = {
        str(c["code"]): c.get("cities_count")
        for c in summary.get("countries", [])
        if "code" in c
    }

    global_dims, global_caveats = _empty_counters()
    cities_with_warn = 0
    cities_without_caveats = 0
    countries_out: dict[str, Any] = {}
    city_rows: list[list[Any]] = []

    for cc in sorted(cities_by_cc.keys()):
        clist = cities_by_cc[cc]
        pool_count = summary_counts.get(cc)
        if pool_count is None:
            pool_count = len(clist)
        ctx = build_country_context(cfg_by_cc.get(cc), languages_cfg, pool_count)
        c_dims, c_caveats = _empty_counters()

        for city in clist:
            res = evaluate_city_quality(city, ctx)
            dims = res["dimensions"]
            cavs = res["caveats"]

            for dim in DIMENSION_ORDER:
                st = dims[dim]
                c_dims[dim][st] += 1
                global_dims[dim][st] += 1
            for code in cavs:
                c_caveats[code] += 1
                global_caveats[code] += 1
            if not cavs:
                cities_without_caveats += 1
            elif any(code in _WARN_CAVEATS for code in cavs):
                cities_with_warn += 1

            city_rows.append([
                cc,
                str(city.get("id", "")),
                *(_STATUS_INDEX[dim][dims[dim]] for dim in DIMENSION_ORDER),
                [_CAVEAT_INDEX[code] for code in cavs],
            ])

        countries_out[cc] = {
            **ctx,
            "cities": len(clist),
            "dimensions": c_dims,
            "caveats": c_caveats,
        }

    return {
        "profile_version": PROFILE_VERSION,
        "dataset_version": dataset_version,
        "overture_release": summary.get("overture_release"),
        "schema_note": (
            "Transparent city-level quality and coverage profile (#34). "
            "Independent dimensions and caveats only — no composite score, "
            "never mixed into rarity rankings. Missing data is encoded as "
            "'missing', never zero or low/sparse."
        ),
        "dimensions": DIMENSION_DEFINITIONS,
        "caveat_codes": CAVEAT_CODES,
        "caveat_definitions": CAVEAT_DEFINITIONS,
        "status_tables": STATUS_TABLES,
        "global": {
            "total_cities": len(city_rows),
            "total_countries": len(countries_out),
            "cities_with_warn_caveats": cities_with_warn,
            "cities_without_caveats": cities_without_caveats,
            "dimensions": global_dims,
            "caveats": global_caveats,
        },
        "countries": countries_out,
        "cities": {
            "fields": ["cc", "id", *DIMENSION_ORDER, "caveats"],
            "encoding": (
                "Dimension values are 0-based indices into status_tables[dimension]; "
                "caveats are 0-based indices into caveat_codes."
            ),
            "rows": city_rows,
        },
    }


def write_city_quality(
    data_dir: Path = DATA_DIR,
    config_dir: Path = CONFIG_DIR,
    out_path: Path | None = None,
) -> dict[str, Any]:
    """Build and write compact, byte-deterministic city_quality.json."""
    target = out_path or (data_dir / "city_quality.json")
    artifact = build_city_quality_artifact(data_dir=data_dir, config_dir=config_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        json.dumps(artifact, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    return artifact


def main() -> None:
    parser = argparse.ArgumentParser(description="Build deterministic data/city_quality.json (#34)")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--config-dir", type=Path, default=CONFIG_DIR)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    artifact = write_city_quality(
        data_dir=args.data_dir,
        config_dir=args.config_dir,
        out_path=args.out,
    )
    size = args.out.stat().st_size
    g = artifact["global"]
    print(
        f"Wrote {args.out} ({size:,} bytes): "
        f"{g['total_countries']} countries, {g['total_cities']:,} cities, "
        f"{g['cities_with_warn_caveats']:,} with warn caveats, "
        f"{g['cities_without_caveats']:,} with no caveats"
    )


if __name__ == "__main__":
    main()
