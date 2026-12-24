#!/usr/bin/env python3
"""Build World Street Rarity static JSON files for configured pilot countries.

Default primary metric: square-root rarity (1 / sqrt(n)).
Includes dual-carriageway-corrected street lengths, active built-up urban area (250m grid),
municipal area, length-weighted rarity (Boulevard Cliché Gap), and power-law scaling fits.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
import random
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from enrich_road_width import (  # noqa: E402
    MS_ROAD_DETECTIONS_DROP,
    WIDTH_FIELDS,
    compute_country_width_summary,
)
from build_manifest import write_manifest  # noqa: E402
from extract_overture import extract_country, lang_pairs_cache_path  # noqa: E402
from normalize import (  # noqa: E402
    build_multilingual_equiv_map,
    load_lang_rules,
    normalize_street_with_tags,
    resolve_country_lang_tags,
)

ROOT = SCRIPT_DIR.parent
CONFIG_PATH = ROOT / "config" / "countries.json"
DATA_DIR = ROOT / "data"
_LATAM_MUNI_SUFFIX_RE = re.compile(r"\s+Municipality$")
_OM_WILAYAT_PREFIX_RE = re.compile(r"^WILAYAT\s+", re.IGNORECASE)
_ADMIN_BOILERPLATE_SUFFIX_RE = re.compile(
    r"\s+(?:City Municipality|Town Municipality|Subdistrict Municipality|Municipal Council|City Council|Regional Council|District Council|Area Council|Township|Regional|City|District|community|"
    r"Hill District|Metropolitan City|Sub-Metropolitan City|Rural Municipality|Municipality|City Tehsil|City Taluka)$",
    re.IGNORECASE,
)
_ADMIN_BOILERPLATE_PREFIX_RE = re.compile(r"^(?:City of|Shire of|Town of)\s+", re.IGNORECASE)
_HE_SCRIPT_RE = re.compile(r"[\u0590-\u05FF]")
_AR_SCRIPT_RE = re.compile(r"[\u0600-\u06FF]")


def is_hebrew_majority_city(raw_street_names: list[str] | set[str]) -> bool:
    """Return True when >50% of unique raw street names contain Hebrew script and Hebrew > Arabic."""
    uniq = {str(s) for s in raw_street_names if isinstance(s, str) and s.strip()}
    if not uniq:
        return False
    he_n = sum(1 for s in uniq if _HE_SCRIPT_RE.search(s))
    ar_n = sum(1 for s in uniq if _AR_SCRIPT_RE.search(s))
    return (100.0 * he_n / len(uniq)) > 50.0 and he_n > ar_n


def classify_settlement_group(
    city_id: str,
    raw_street_names: list[str] | set[str],
    disputed_mixed_ids: set[str] | None = None,
) -> tuple[str, str, float, float]:
    """Classify a locality by street-name script majority (with disputed-status override)."""
    uniq = set(str(s) for s in raw_street_names if isinstance(s, str) and s.strip())
    raw_n = len(uniq)
    he_n = sum(1 for s in uniq if _HE_SCRIPT_RE.search(s))
    ar_n = sum(1 for s in uniq if _AR_SCRIPT_RE.search(s))
    he_pct = round(100.0 * he_n / max(1, raw_n), 1)
    ar_pct = round(100.0 * ar_n / max(1, raw_n), 1)
    if disputed_mixed_ids and str(city_id) in disputed_mixed_ids:
        return "mixed", "disputed_status_override", he_pct, ar_pct
    semitic_n = he_n + ar_n
    if he_pct >= 60.0 and semitic_n > 0 and (he_n / semitic_n) >= 0.75:
        return "jewish", "overture_street_script_majority", he_pct, ar_pct
    if ar_n > he_n and he_pct <= 15.0:
        return "arab", "overture_street_script_majority", he_pct, ar_pct
    return "mixed", "overture_street_script_majority", he_pct, ar_pct


def clean_city_display_name(name: str, country_cfg: dict[str, Any]) -> str:
    """Strip administrative boilerplate suffixes/prefixes from county-mode city display names."""
    s = str(name).strip()
    if not s:
        return s
    cc = country_cfg.get("code")
    if cc == "OM":
        cleaned = _OM_WILAYAT_PREFIX_RE.sub("", s).strip()
        if cleaned:
            return cleaned.title() if cleaned.isupper() else cleaned
    if cc == "BT" and s.lower() == "dzongkhag thromde":
        return "Gelephu"
    if cc in ("TH", "MY", "ID", "MM", "LA", "AU", "NZ", "PG", "UZ", "KG", "TM", "AF", "TJ", "AM", "PK", "BD", "NP", "LK", "BT"):
        if cc == "PG" and s.lower() == "national capital district":
            return s
        cleaned = _ADMIN_BOILERPLATE_PREFIX_RE.sub("", s).strip()
        cleaned = _ADMIN_BOILERPLATE_SUFFIX_RE.sub("", cleaned).strip()
        if cleaned and len(cleaned) >= 2:
            return cleaned
    is_latam_county = (
        cc == "MX"
        or (
            "es_latam" in country_cfg.get("languages", [])
            and country_cfg.get("area_mode") == "county_spatial"
        )
    )
    if is_latam_county:
        cleaned = _LATAM_MUNI_SUFFIX_RE.sub("", s).strip()
        if cleaned:
            return cleaned
    return s


def _safe_median(series: pd.Series, ndigits: int = 1) -> float | None:
    vals = series.dropna()
    if len(vals) == 0:
        return None
    med = float(vals.median())
    return round(med, ndigits) if math.isfinite(med) else None


def _power_law_fit(x: pd.Series, y: pd.Series) -> dict[str, float] | None:
    """Fit log10(y) = a + exp * log10(x) on positive finite pairs; return exponent and Pearson r."""
    mask = (x > 0) & (y > 0) & x.notna() & y.notna()
    if int(mask.sum()) < 5:
        return None
    lx = np.log10(x[mask].astype(float).to_numpy())
    ly = np.log10(y[mask].astype(float).to_numpy())
    exp, _ = np.polyfit(lx, ly, 1)
    r = float(np.corrcoef(lx, ly)[0, 1])
    return {"exponent": round(float(exp), 3), "r": round(r, 3)}


def _spearman(x: pd.Series, y: pd.Series) -> float | None:
    mask = (x > 0) & x.notna() & y.notna()
    if int(mask.sum()) < 5:
        return None
    rho = float(x[mask].rank().corr(y[mask].rank()))
    return round(rho, 3) if rho == rho else None  # constant series -> NaN; JSON has no NaN


def _drop_nested_overlapping_cities(
    cities_df: pd.DataFrame,
    dedup: pd.DataFrame,
    raw_streets_df: pd.DataFrame,
    overlap_threshold: float = 0.88,
) -> tuple[pd.DataFrame, pd.DataFrame, list[str]]:
    """Drop sub-districts/boroughs/duplicate polygons nested inside a larger overlapping city polygon.

    In Overture Maps, some metro areas (e.g. Belgrade, Zagreb, Warsaw, Long Island towns,
    or duplicate Beer Sheva polygons) have overlapping child `locality` polygons inside a
    parent `locality` polygon, which double-counts every street inside the child and artificially
    collapses exclusive_pct to 0%. Using exact raw street_name containment (>=88% within ~65km)
    cleanly catches true spatial containment without dropping independent neighboring towns
    that merely share common normalized names (e.g. Kiryat Motzkin near Haifa).
    """
    valid_cids = set(cities_df["city_id"].tolist())
    raw_sub = raw_streets_df[raw_streets_df["city_id"].isin(valid_cids)]
    street_sets: dict[Any, set[str]] = (
        raw_sub.groupby("city_id")["street_name"].apply(set).to_dict()
    )
    meta = cities_df.set_index("city_id")[["name", "population", "lat", "lon"]].to_dict("index")
    ordered_ids = sorted(
        street_sets.keys(),
        key=lambda cid: (len(street_sets[cid]), float(meta.get(cid, {}).get("population") or 0)),
        reverse=True,
    )

    kept: list[tuple[Any, float, float, set[str]]] = []
    dropped_ids: set[Any] = set()
    dropped_names: list[str] = []

    for cid in ordered_ids:
        m = meta.get(cid)
        if not m:
            continue
        lat = float(m["lat"])
        lon = float(m["lon"])
        sset = street_sets[cid]
        if not sset:
            continue

        is_nested = False
        for _, plat, plon, pset in kept:
            if abs(lat - plat) <= 0.6 and abs(lon - plon) <= 0.85:
                shared = len(sset & pset)
                if shared / len(sset) >= overlap_threshold:
                    is_nested = True
                    break
        if is_nested:
            dropped_ids.add(cid)
            dropped_names.append(str(m["name"]))
        else:
            kept.append((cid, lat, lon, sset))

    if dropped_ids:
        cities_df = cities_df[~cities_df["city_id"].isin(dropped_ids)].copy()
        dedup = dedup[~dedup["city_id"].isin(dropped_ids)].copy()
    return cities_df, dedup, dropped_names


def _extract_lang_tag_dicts(df: pd.DataFrame, tag_cols: list[str]) -> list[dict[str, str]]:
    """Extract per-row non-empty {lang: name} dicts from name_<lang> columns."""
    if not tag_cols:
        return [{} for _ in range(len(df))]
    col_lists = {lg: df[f"name_{lg}"].tolist() for lg in tag_cols}
    out: list[dict[str, str]] = []
    for i in range(len(df)):
        row_tags: dict[str, str] = {}
        for lg in tag_cols:
            val = col_lists[lg][i]
            if isinstance(val, str) and val.strip():
                row_tags[lg] = val
        out.append(row_tags)
    return out


def _preserve_founded_metadata(
    cities_out: list[dict[str, Any]],
    cs: dict[str, Any],
    old_cpath: Path,
    extra_old_cpaths: list[Path] | None = None,
) -> int:
    """Re-attach existing Wikidata founding metadata onto rebuilt cities; return delta in count."""
    old_cities: list[dict[str, Any]] = []
    if old_cpath.exists():
        old_cities = json.loads(old_cpath.read_text(encoding="utf-8"))
    extra_lists: list[list[dict[str, Any]]] = [
        json.loads(p.read_text(encoding="utf-8"))
        for p in (extra_old_cpaths or [])
        if p.exists()
    ]
    if not any("founded_year" in c for lst in (*extra_lists, old_cities) for c in lst):
        return 0

    old_count = sum(1 for c in old_cities if c.get("founded_year") is not None)
    founded_map: dict[Any, tuple[Any, Any]] = {}
    for lst in (*extra_lists, old_cities):
        for c in lst:
            if "founded_year" in c:
                founded_map[c["id"]] = (c.get("founded_year"), c.get("founded_type"))
    yrs: list[int] = []
    xs: list[float] = []
    ys: list[float] = []
    for city in cities_out:
        yr, ftype = founded_map.get(city["id"], (None, None))
        city["founded_year"] = yr
        city["founded_type"] = ftype
        if yr is not None:
            yrs.append(int(yr))
            xs.append(float(yr))
            ys.append(float(city["rarity_mean_sqrt"]))

    cs["founded_coverage_pct"] = round(len(yrs) / max(1, len(cities_out)) * 100.0, 1)
    cs["median_founded_year"] = int(round(float(pd.Series(yrs).median()))) if yrs else None
    cs["spearman_founded_rarity"] = _spearman(pd.Series(xs), pd.Series(ys))
    return len(yrs) - old_count


def _preserve_width_metadata(
    cities_out: list[dict[str, Any]],
    cs: dict[str, Any],
    old_cpath: Path,
    extra_old_cpaths: list[Path] | None = None,
) -> int:
    """Re-attach existing Microsoft ML road width metadata onto rebuilt cities; return delta in count."""
    old_cities: list[dict[str, Any]] = []
    if old_cpath.exists():
        old_cities = json.loads(old_cpath.read_text(encoding="utf-8"))
    extra_lists: list[list[dict[str, Any]]] = [
        json.loads(p.read_text(encoding="utf-8"))
        for p in (extra_old_cpaths or [])
        if p.exists()
    ]
    if not any("mean_width_m" in c for lst in (*extra_lists, old_cities) for c in lst):
        return 0

    old_count = sum(1 for c in old_cities if c.get("mean_width_m") is not None)
    width_map: dict[Any, dict[str, Any]] = {}
    for lst in (*extra_lists, old_cities):
        for c in lst:
            if "mean_width_m" in c:
                width_map[c["id"]] = {f: c.get(f) for f in WIDTH_FIELDS}
    for city in cities_out:
        w = width_map.get(city["id"])
        for f in WIDTH_FIELDS:
            city[f] = w.get(f) if w else None

    new_count = compute_country_width_summary(cities_out, cs)
    return new_count - old_count


def process_country(
    country_cfg: dict[str, Any],
    release: str,
    min_population: int,
    min_streets: int,
    lang_rules: dict[str, dict[str, list[str]]],
    force_extract: bool = False,
    min_named_streets: int = 5,
    fallback_min_streets_no_pop: int = 50,
    all_country_cfgs: dict[str, dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any], dict[str, tuple[str, int]]]:
    """Process one country end-to-end and return (country_summary, cities_list, search_index, street_prevalence)."""
    code = country_cfg["code"]
    langs = country_cfg["languages"]
    c_min_pop = int(country_cfg.get("min_population", min_population))
    c_min_streets = int(country_cfg.get("min_streets", min_streets))
    c_min_named = int(country_cfg.get("min_named_streets", min_named_streets))
    default_no_pop = (
        c_min_streets
        if country_cfg.get("area_mode") in ("country_polygon", "country_union", "region_direct", "county_direct")
        or "min_streets" in country_cfg
        else fallback_min_streets_no_pop
    )
    c_fallback_no_pop = int(country_cfg.get("fallback_min_streets_no_pop", default_no_pop))

    cities_pq, streets_pq = extract_country(
        country_cfg,
        release=release,
        min_population=c_min_pop,
        force=force_extract,
    )

    cities_df = pd.read_parquet(cities_pq)
    cities_df["name"] = cities_df["name"].map(lambda n: clean_city_display_name(str(n), country_cfg))
    streets_df = pd.read_parquet(streets_pq)
    streets_df["len_m"] = pd.to_numeric(streets_df.get("len_m", 0.0), errors="coerce").fillna(0.0).clip(lower=0.0)

    absorbed_streets_df: pd.DataFrame | None = None
    src_code = country_cfg.get("absorb_hebrew_majority_from")
    if src_code:
        if not all_country_cfgs or src_code not in all_country_cfgs:
            raise KeyError(f"[{code}] absorb_hebrew_majority_from references unknown country {src_code!r}")
        src_cfg = all_country_cfgs[src_code]
        src_cities_pq, src_streets_pq = extract_country(
            src_cfg,
            release=release,
            min_population=min_population,
            force=force_extract,
        )
        src_cities_df = pd.read_parquet(src_cities_pq)
        src_cities_df["name"] = src_cities_df["name"].map(lambda n: clean_city_display_name(str(n), src_cfg))
        src_streets_df = pd.read_parquet(src_streets_pq)
        src_streets_df["len_m"] = pd.to_numeric(src_streets_df.get("len_m", 0.0), errors="coerce").fillna(0.0).clip(lower=0.0)
        src_raw_by_cid = src_streets_df.groupby("city_id")["street_name"].apply(set).to_dict()
        he_maj_ids = {cid for cid, sset in src_raw_by_cid.items() if is_hebrew_majority_city(sset)} - set(cities_df["city_id"])
        abs_cities = src_cities_df[src_cities_df["city_id"].isin(he_maj_ids)].copy()
        abs_streets = src_streets_df[src_streets_df["city_id"].isin(he_maj_ids)].copy()
        for col in streets_df.columns:
            if col not in abs_streets.columns:
                abs_streets[col] = None
        abs_streets = abs_streets[list(streets_df.columns)]
        cities_df = pd.concat([cities_df, abs_cities], ignore_index=True)
        streets_df = pd.concat([streets_df, abs_streets], ignore_index=True)
        absorbed_streets_df = abs_streets
        print(
            f"[{code}] Absorbed {len(abs_cities)} Hebrew-script-majority candidate localities from {src_code}",
            flush=True,
        )

    if country_cfg.get("exclude_hebrew_majority"):
        raw_by_cid = streets_df.groupby("city_id")["street_name"].apply(set).to_dict()
        he_maj_ids = {cid for cid, sset in raw_by_cid.items() if is_hebrew_majority_city(sset)}
        cities_df = cities_df[~cities_df["city_id"].isin(he_maj_ids)].copy()
        streets_df = streets_df[~streets_df["city_id"].isin(he_maj_ids)].copy()
        print(
            f"[{code}] Excluded {len(he_maj_ids)} Hebrew-script-majority candidate localities",
            flush=True,
        )

    # Normalize every raw street name using per-language Overture tags when available
    tag_rule_pairs = resolve_country_lang_tags(country_cfg)
    lang_tags = [tag for tag, _ in tag_rule_pairs]
    tag_rule_map = dict(tag_rule_pairs)
    tag_cols = [lg for lg in lang_tags if f"name_{lg}" in streets_df.columns]
    street_tag_dicts = _extract_lang_tag_dicts(streets_df, tag_cols)

    equiv_map: dict[str, str] | None = None
    cluster_freq_hint: dict[str, int] | None = None
    equiv_groups: dict[str, set[str]] = {}

    if len(lang_tags) >= 2:
        pairs_pq = lang_pairs_cache_path(code, release)
        if pairs_pq.exists():
            pairs_df = pd.read_parquet(pairs_pq)
            pair_tag_cols = [lg for lg in lang_tags if f"name_{lg}" in pairs_df.columns]
            lang_tuples = [d for d in _extract_lang_tag_dicts(pairs_df, pair_tag_cols) if len(d) >= 2]
            if absorbed_streets_df is not None and len(absorbed_streets_df) > 0 and tag_cols:
                lang_tuples.extend(
                    d for d in _extract_lang_tag_dicts(absorbed_streets_df, tag_cols) if len(d) >= 2
                )
        else:
            lang_tuples = [d for d in street_tag_dicts if len(d) >= 2]

        base_seen: dict[str, set[Any]] = defaultdict(set)
        for cid, raw, ldict in zip(
            streets_df["city_id"].tolist(),
            streets_df["street_name"].tolist(),
            street_tag_dicts,
        ):
            _, ok, _, _ = normalize_street_with_tags(
                raw, ldict, langs, lang_rules, tag_rule_langs=tag_rule_map
            )
            if ok:
                base_seen[ok].add(cid)
        base_freq_hint = {k: len(cids) for k, cids in base_seen.items()}

        equiv_map, equiv_groups = build_multilingual_equiv_map(
            lang_tuples,
            lang_tags,
            lang_rules,
            key_freq_hint=base_freq_hint,
            tag_rule_langs=tag_rule_map,
        )
        cluster_freq_hint = defaultdict(int)
        for k, cnt in base_freq_hint.items():
            cluster_freq_hint[equiv_map.get(k, k)] += cnt

        print(
            f"[{code}] Multilingual tag unification: {len(equiv_map)} keys in "
            f"{len(equiv_groups)} equivalence clusters (from {len(lang_tuples):,} multilingual tuples)",
            flush=True,
        )

    norm_keys: list[str] = []
    orig_keys: list[str] = []
    disp_names: list[str] = []
    is_num_flags: list[bool] = []
    for raw, ldict in zip(streets_df["street_name"].tolist(), street_tag_dicts):
        ck, ok, d, is_num = normalize_street_with_tags(
            raw,
            ldict,
            langs,
            lang_rules,
            equiv_map=equiv_map,
            key_freq_hint=cluster_freq_hint,
            tag_rule_langs=tag_rule_map,
        )
        norm_keys.append(ck)
        orig_keys.append(ok)
        disp_names.append(d)
        is_num_flags.append(is_num)

    streets_df["norm_key"] = norm_keys
    streets_df["orig_key"] = orig_keys
    streets_df["display"] = disp_names
    streets_df["is_numbered"] = is_num_flags

    numbered_per_city = streets_df.groupby("city_id")["is_numbered"].sum().to_dict()

    # Keep valid non-numbered normalized streets & sum adjusted lengths across merged raw variants per city!
    valid = streets_df[streets_df["norm_key"].str.len() > 0].copy()
    raw_valid_rows = len(valid)
    dedup = (
        valid.groupby(["city_id", "norm_key"], as_index=False)
        .agg(len_m=("len_m", "sum"), display=("display", "first"), orig_key=("orig_key", "first"))
    )

    # Keep cities with >= c_min_streets total (or c_fallback_no_pop when pop metadata is missing)
    pop_by_cid = cities_df.set_index("city_id")["population"].to_dict()
    city_counts = dedup.groupby("city_id")["norm_key"].count()
    kept_ids = set()
    for cid, named_n in city_counts.items():
        tot_n = int(named_n) + int(numbered_per_city.get(cid, 0))
        pop_val = pop_by_cid.get(cid)
        has_pop = pd.notna(pop_val) and float(pop_val) > 0
        req_total = c_min_streets if has_pop else max(c_min_streets, c_fallback_no_pop)
        if int(named_n) >= c_min_named and tot_n >= req_total:
            kept_ids.add(cid)
    dedup = dedup[dedup["city_id"].isin(kept_ids)].copy()
    cities_df = cities_df[cities_df["city_id"].isin(kept_ids)].copy()

    # Remove nested overlapping sub-districts / duplicate Overture polygons (e.g. Zemun inside Belgrade)
    cities_df, dedup, dropped_nested = _drop_nested_overlapping_cities(cities_df, dedup, streets_df)
    if dropped_nested:
        sample_drop = ", ".join(dropped_nested[:6])
        more = f" (+{len(dropped_nested) - 6} more)" if len(dropped_nested) > 6 else ""
        print(f"[{code}] Dropped {len(dropped_nested)} nested/duplicate overlapping localities: {sample_drop}{more}", flush=True)

    n_cities = len(cities_df)
    if n_cities == 0:
        raise RuntimeError(f"No cities remained for {code} after filtering!")

    by_ck_ok: dict[str, dict[str, Counter[str]]] = defaultdict(lambda: defaultdict(Counter))
    for ck, ok, d in zip(
        dedup["norm_key"].tolist(),
        dedup["orig_key"].tolist(),
        dedup["display"].tolist(),
    ):
        by_ck_ok[ck][ok][d] += 1

    canon_display: dict[str, str] = {}
    for ck, ok_map in by_ck_ok.items():
        ranked: list[tuple[int, str, str]] = []
        for ok, dctr in ok_map.items():
            tot = sum(dctr.values())
            best_d = sorted(dctr.items(), key=lambda x: (-x[1], len(x[0]), x[0]))[0][0]
            ranked.append((tot, best_d, ok))
        ranked.sort(key=lambda x: (-x[0], len(x[1]), x[1]))
        cnt1, disp1, _ = ranked[0]
        if (
            len(ranked) >= 2
            and ranked[1][0] >= max(3, int(cnt1 * 0.15))
            and ranked[1][1].lower() != disp1.lower()
        ):
            canon_display[ck] = f"{disp1} / {ranked[1][1]}"
        else:
            canon_display[ck] = disp1

    # Nationwide prevalence n = number of cities in this country containing norm_key
    n_by_key = dedup.groupby("norm_key")["city_id"].nunique()
    dedup["n"] = dedup["norm_key"].map(n_by_key)

    log_c = math.log(max(2, n_cities))
    dedup["w_sqrt"] = 1.0 / np.sqrt(dedup["n"].astype(float))
    dedup["w_log"] = 1.0 / np.log2(1.0 + dedup["n"].astype(float))
    dedup["w_idf"] = 1.0 - np.log(dedup["n"].astype(float)) / log_c
    dedup["lw_sqrt"] = dedup["len_m"] * dedup["w_sqrt"]

    # Length by rarity tier (Boulevard Cliché test)
    tier_bins = [0, 1, 5, 20, 100, 10**9]
    tier_labels = ["Unique (n=1)", "Rare (2-5)", "Medium (6-20)", "Common (21-100)", "Iconic (>100)"]
    dedup["tier"] = pd.cut(dedup["n"], bins=tier_bins, labels=tier_labels)
    length_by_tier: list[dict[str, Any]] = []
    for label in tier_labels:
        sub_len = dedup.loc[dedup["tier"] == label, "len_m"]
        if len(sub_len) > 0:
            length_by_tier.append({
                "tier": label,
                "count": int(len(sub_len)),
                "median_m": round(float(sub_len.median()), 1),
                "mean_m": round(float(sub_len.mean()), 1),
            })

    per = dedup.groupby("city_id").agg(
        streets=("norm_key", "count"),
        pure_exclusive=("n", lambda s: int((s == 1).sum())),
        rarity_sum_sqrt=("w_sqrt", "sum"),
        rarity_mean_sqrt=("w_sqrt", "mean"),
        rarity_sum_idf=("w_idf", "sum"),
        rarity_mean_idf=("w_idf", "mean"),
        rarity_sum_log=("w_log", "sum"),
        rarity_mean_log=("w_log", "mean"),
        total_len_m=("len_m", "sum"),
        lw_sqrt_sum=("lw_sqrt", "sum"),
        median_street_m=("len_m", "median"),
        mean_street_m=("len_m", "mean"),
    ).reset_index()

    merged = per.merge(cities_df, on="city_id", how="inner")

    city_samples: dict[str, tuple[list[str], list[dict[str, Any]]]] = {}
    for cid, grp in dedup.groupby("city_id"):
        uniq_keys = sorted(grp.loc[grp["n"] == 1, "norm_key"].tolist())
        if len(uniq_keys) > 8:
            rng = random.Random(hash(str(cid)) & 0xFFFFFFFF)
            uniq_pick = sorted(rng.sample(uniq_keys, 8))
        else:
            uniq_pick = uniq_keys
        uniq_disp = [canon_display[k] for k in uniq_pick]

        common_rows = grp[grp["n"] > 1].sort_values(["n", "norm_key"], ascending=[False, True]).head(8)
        common_disp = [
            {"name": canon_display[str(r["norm_key"])], "key": str(r["norm_key"]), "n": int(r["n"])}
            for _, r in common_rows.iterrows()
        ]
        city_samples[str(cid)] = (uniq_disp, common_disp)

    cities_out: list[dict[str, Any]] = []
    for _, r in merged.iterrows():
        cid = str(r["city_id"])
        streets_n = int(r["streets"])
        excl_n = int(r["pure_exclusive"])
        num_n = int(numbered_per_city.get(r["city_id"], 0))
        numbered_pct = round(num_n / (streets_n + num_n) * 100.0, 1) if (streets_n + num_n) > 0 else 0.0

        pop = int(r["population"]) if pd.notna(r["population"]) else 0
        muni_area_km2 = round(float(r["muni_area_km2"]), 2) if pd.notna(r["muni_area_km2"]) and float(r["muni_area_km2"]) > 0 else None
        built_area_km2 = round(float(r["built_area_km2"]), 2) if pd.notna(r["built_area_km2"]) and float(r["built_area_km2"]) > 0 else muni_area_km2
        built_share_pct = round(min(100.0, built_area_km2 / muni_area_km2 * 100.0), 1) if (built_area_km2 and muni_area_km2) else None
        # Vast non-urban territory flag (#8): extreme polygon, tiny built share.
        # Prefer the extractor's flag; recompute for older city caches.
        if "vast_territory" in merged.columns and pd.notna(r.get("vast_territory")):
            vast_territory = bool(r["vast_territory"])
        else:
            vast_territory = bool(
                muni_area_km2 and muni_area_km2 > 25_000
                and built_share_pct is not None and built_share_pct < 0.2
            )

        total_len_m = float(r["total_len_m"])
        total_street_km = round(total_len_m / 1000.0, 2)
        med_m = round(float(r["median_street_m"]), 1)
        mean_m = round(float(r["mean_street_m"]), 1)

        mean_sqrt = round(float(r["rarity_mean_sqrt"]) * 100.0, 1)
        sum_sqrt = round(float(r["rarity_sum_sqrt"]), 1)
        mean_idf = round(float(r["rarity_mean_idf"]) * 100.0, 1)
        sum_idf = round(float(r["rarity_sum_idf"]), 1)
        mean_log = round(float(r["rarity_mean_log"]) * 100.0, 1)
        sum_log = round(float(r["rarity_sum_log"]), 1)
        excl_pct = round(excl_n / streets_n * 100.0, 1)

        rarity_len_sqrt = round((float(r["lw_sqrt_sum"]) / total_len_m) * 100.0, 1) if total_len_m > 0 else mean_sqrt
        cliche_gap = round(mean_sqrt - rarity_len_sqrt, 1)

        # Primary density metrics use ACTIVE BUILT-UP URBAN AREA (built_area_km2)
        pop_density = round(pop / built_area_km2, 1) if built_area_km2 and pop > 0 else None
        muni_pop_density = round(pop / muni_area_km2, 1) if muni_area_km2 and pop > 0 else None
        street_km_per_km2 = round(total_street_km / built_area_km2, 2) if built_area_km2 else None
        pop_per_street = round(pop / streets_n, 1) if pop > 0 else None
        pop_per_street_km = round(pop / total_street_km, 1) if total_street_km > 0 and pop > 0 else None

        assert 0 <= excl_n <= streets_n, f"pure_exclusive > streets in {code}:{r['name']}"
        assert sum_sqrt <= streets_n + 0.2, f"sum_sqrt > streets in {code}:{r['name']}"
        assert 0.0 <= mean_sqrt <= 100.0
        assert 0.0 <= rarity_len_sqrt <= 100.0
        assert 0.0 <= mean_idf <= 100.0
        assert 0.0 <= mean_log <= 100.0

        uniq_disp, common_disp = city_samples.get(cid, ([], []))
        cities_out.append({
            "id": cid,
            "country": code,
            "name": str(r["name"]).strip(),
            "local_name": str(r["local_name"]).strip() if pd.notna(r["local_name"]) else None,
            "region": str(r["region"]).strip() if pd.notna(r["region"]) else None,
            "population": pop,
            "built_area_km2": built_area_km2,
            "muni_area_km2": muni_area_km2,
            "built_share_pct": built_share_pct,
            "vast_territory": vast_territory,
            "pop_density": pop_density,
            "muni_pop_density": muni_pop_density,
            "lat": round(float(r["lat"]), 5),
            "lon": round(float(r["lon"]), 5),
            "streets": streets_n,
            "pure_exclusive": excl_n,
            "exclusive_pct": excl_pct,
            "numbered_pct": numbered_pct,
            "total_street_km": total_street_km,
            "street_km_per_km2": street_km_per_km2,
            "median_street_m": med_m,
            "mean_street_m": mean_m,
            "pop_per_street": pop_per_street,
            "pop_per_street_km": pop_per_street_km,
            "rarity_mean_sqrt": mean_sqrt,
            "rarity_len_sqrt": rarity_len_sqrt,
            "cliche_gap": cliche_gap,
            "rarity_sum_sqrt": sum_sqrt,
            "rarity_mean_idf": mean_idf,
            "rarity_sum_idf": sum_idf,
            "rarity_mean_log": mean_log,
            "rarity_sum_log": sum_log,
            "sample_unique": uniq_disp,
            "sample_common": common_disp,
        })

    if country_cfg.get("classify_street_script"):
        disputed_ids = {str(x) for x in country_cfg.get("disputed_mixed_ids", [])}
        raw_by_cid: dict[str, list[str]] = defaultdict(list)
        for cid_v, sname in zip(streets_df["city_id"].tolist(), streets_df["street_name"].tolist()):
            raw_by_cid[str(cid_v)].append(str(sname))
        keys_by_cid: dict[str, set[str]] = defaultdict(set)
        for cid_v, k in zip(dedup["city_id"].tolist(), dedup["norm_key"].tolist()):
            keys_by_cid[str(cid_v)].add(str(k))

        grp_key_counts: dict[str, Counter[str]] = {"jewish": Counter(), "arab": Counter()}
        for c in cities_out:
            cid_s = str(c["id"])
            grp, src, he_pct, ar_pct = classify_settlement_group(
                cid_s, raw_by_cid.get(cid_s, []), disputed_mixed_ids=disputed_ids
            )
            c["settlement_group"] = grp
            c["settlement_group_source"] = src
            c["he_script_pct"] = he_pct
            c["ar_script_pct"] = ar_pct
            if grp in grp_key_counts:
                for k in keys_by_cid.get(cid_s, ()):
                    grp_key_counts[grp][k] += 1

        il_search_path = DATA_DIR / "search" / "IL.json"
        il_streets: dict[str, list[Any]] = {}
        if il_search_path.exists():
            il_streets = json.loads(il_search_path.read_text(encoding="utf-8")).get("streets", {})

        for c in cities_out:
            cid_s = str(c["id"])
            keys = keys_by_cid.get(cid_s, set())
            grp = c["settlement_group"]
            if grp in grp_key_counts and keys:
                gc = grp_key_counts[grp]
                c["within_group_rarity_sqrt"] = round(
                    100.0 * sum(1.0 / math.sqrt(gc[k]) for k in keys) / len(keys), 1
                )
                c["within_group_exclusive_pct"] = round(
                    100.0 * sum(1 for k in keys if gc[k] == 1) / len(keys), 1
                )
            else:
                c["within_group_rarity_sqrt"] = None
                c["within_group_exclusive_pct"] = None
            if il_streets and keys:
                c["il_overlap_pct"] = round(
                    100.0 * sum(1 for k in keys if k in il_streets) / len(keys), 1
                )
                c["il_pool_rarity_sqrt"] = round(
                    100.0 * sum((1.0 / math.sqrt(il_streets[k][1] + 1)) if k in il_streets else 1.0 for k in keys) / len(keys),
                    1,
                )
            else:
                c["il_overlap_pct"] = None
                c["il_pool_rarity_sqrt"] = None

    cities_out.sort(key=lambda x: (-x["rarity_mean_sqrt"], -x["streets"], x["name"]))

    city_index_map = {c["id"]: idx for idx, c in enumerate(cities_out)}
    city_names_ordered = [c["name"] for c in cities_out]
    street_to_idxs: dict[str, list[int]] = defaultdict(list)
    for cid, k in zip(dedup["city_id"].tolist(), dedup["norm_key"].tolist()):
        idx = city_index_map.get(str(cid))
        if idx is not None:
            street_to_idxs[k].append(idx)

    orig_keys_by_ck: dict[str, set[str]] = defaultdict(set)
    for ck, ok in zip(dedup["norm_key"].tolist(), dedup["orig_key"].tolist()):
        if ok and ok != ck:
            orig_keys_by_ck[ck].add(ok)

    search_streets: dict[str, list[Any]] = {}
    for k, idxs in street_to_idxs.items():
        if len(idxs) >= 2:
            uniq_idxs = sorted(set(idxs))
            aliases = sorted(
                a for a in (orig_keys_by_ck.get(k, set()) | equiv_groups.get(k, set())) if a != k
            )
            if aliases:
                search_streets[k] = [canon_display[k], len(uniq_idxs), uniq_idxs, aliases]
            else:
                search_streets[k] = [canon_display[k], len(uniq_idxs), uniq_idxs]

    search_index = {
        "country": code,
        "cities_count": len(cities_out),
        "cities": city_names_ordered,
        "streets": search_streets,
    }

    top_shared_keys = n_by_key.sort_values(ascending=False).head(15)
    top_shared = [
        {
            "key": str(k),
            "name": canon_display[str(k)],
            "n_cities": int(cnt),
            "pct_cities": round(int(cnt) / n_cities * 100.0, 1),
            "weight_sqrt": round(1.0 / math.sqrt(int(cnt)), 3),
            "weight_idf": round(1.0 - math.log(int(cnt)) / log_c, 3),
            "weight_log": round(1.0 / math.log2(1 + int(cnt)), 3),
        }
        for k, cnt in top_shared_keys.items()
    ]

    cdf = pd.DataFrame(cities_out)
    scaling = {
        "streets_vs_built_area": _power_law_fit(cdf["built_area_km2"], cdf["streets"]),
        "pop_vs_built_area": _power_law_fit(cdf["built_area_km2"], cdf["population"]),
        "streets_vs_muni_area": _power_law_fit(cdf["muni_area_km2"], cdf["streets"]),
        "streets_vs_pop": _power_law_fit(cdf["population"], cdf["streets"]),
        "street_km_vs_built_area": _power_law_fit(cdf["built_area_km2"], cdf["total_street_km"]),
    }

    country_summary = {
        "code": code,
        "name": country_cfg["name"],
        "color": country_cfg["color"],
        "center": country_cfg["center"],
        "zoom": country_cfg["zoom"],
        "bbox": country_cfg["bbox"],
        "languages": langs,
        "cities_count": n_cities,
        "vast_territory_cities": int(sum(1 for c in cities_out if c.get("vast_territory"))),
        "total_city_streets": int(len(dedup)),
        "unique_norm_streets": int(len(n_by_key)),
        "pure_exclusive_streets": int((n_by_key == 1).sum()),
        "searchable_shared_streets": len(search_streets),
        "raw_valid_rows": raw_valid_rows,
        "mean_rarity_sqrt": round(float(cdf["rarity_mean_sqrt"].mean()), 1),
        "median_rarity_sqrt": round(float(cdf["rarity_mean_sqrt"].median()), 1),
        "median_rarity_len_sqrt": round(float(cdf["rarity_len_sqrt"].median()), 1),
        "median_cliche_gap": round(float(cdf["cliche_gap"].median()), 1),
        "pct_longer_more_generic": round(float((cdf["cliche_gap"] > 0).mean() * 100.0), 1),
        "mean_rarity_idf": round(float(cdf["rarity_mean_idf"].mean()), 1),
        "median_rarity_idf": round(float(cdf["rarity_mean_idf"].median()), 1),
        "mean_rarity_log": round(float(cdf["rarity_mean_log"].mean()), 1),
        "median_rarity_log": round(float(cdf["rarity_mean_log"].median()), 1),
        "mean_exclusive_pct": round(float(cdf["exclusive_pct"].mean()), 1),
        "mean_numbered_pct": round(float(cdf["numbered_pct"].mean()), 2),
        "median_built_area_km2": _safe_median(cdf["built_area_km2"], 1),
        "median_muni_area_km2": _safe_median(cdf["muni_area_km2"], 1),
        "median_built_share_pct": _safe_median(cdf["built_share_pct"], 1),
        "median_pop_density": _safe_median(cdf["pop_density"], 1),
        "median_street_km_per_km2": _safe_median(cdf["street_km_per_km2"], 2),
        "median_pop_per_street": _safe_median(cdf["pop_per_street"], 1),
        "median_pop_per_street_km": _safe_median(cdf["pop_per_street_km"], 1),
        "median_street_m": _safe_median(cdf["median_street_m"], 1),
        "mean_street_m": _safe_median(cdf["mean_street_m"], 1),
        "spearman_built_area_rarity": _spearman(cdf["built_area_km2"], cdf["rarity_mean_sqrt"]),
        "spearman_muni_area_rarity": _spearman(cdf["muni_area_km2"], cdf["rarity_mean_sqrt"]),
        "scaling": scaling,
        "length_by_tier": length_by_tier,
        "most_unique_city": {"name": cities_out[0]["name"], "score_sqrt": cities_out[0]["rarity_mean_sqrt"], "streets": cities_out[0]["streets"]},
        "most_generic_city": {"name": cities_out[-1]["name"], "score_sqrt": cities_out[-1]["rarity_mean_sqrt"], "streets": cities_out[-1]["streets"]},
        "top_shared": top_shared,
    }
    if country_cfg.get("is_benchmark"):
        country_summary["is_benchmark"] = True

    street_prevalence = {str(k): (canon_display[str(k)], int(cnt)) for k, cnt in n_by_key.items() if int(cnt) >= 3}
    sa = scaling["streets_vs_built_area"]
    pa = scaling["pop_vs_built_area"]
    print(
        f"[{code}] Done: {n_cities} cities | built={country_summary['median_built_area_km2']}km² (muni {country_summary['median_muni_area_km2']}km², {country_summary['median_built_share_pct']}%) | "
        f"med_len={country_summary['median_street_m']}m | gap={country_summary['median_cliche_gap']:+.1f}% | "
        f"streets~built^{sa['exponent'] if sa else '?'} (r={sa['r'] if sa else '?'}) | "
        f"pop~built^{pa['exponent'] if pa else '?'} (r={pa['r'] if pa else '?'})",
        flush=True,
    )
    return country_summary, cities_out, search_index, street_prevalence


def main() -> None:
    parser = argparse.ArgumentParser(description="Build World Street Rarity datasets.")
    parser.add_argument("--countries", default="", help="Comma-separated ISO2 country codes (default: all configured)")
    parser.add_argument("--force-extract", action="store_true", help="Ignore local Parquet cache and re-query Overture S3")
    parser.add_argument("--workers", type=int, default=1, help="Parallel S3 extraction workers (default: 1)")
    args = parser.parse_args()

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    release = cfg["overture_release"]
    min_pop = cfg["defaults"]["min_population"]
    min_streets = cfg["defaults"]["min_streets"]
    min_named_streets = int(cfg["defaults"].get("min_named_streets", 5))
    fallback_min_streets_no_pop = int(cfg["defaults"].get("fallback_min_streets_no_pop", 50))
    lang_rules = load_lang_rules()

    selected_codes = {c.strip().upper() for c in args.countries.split(",") if c.strip()}
    country_cfgs = [c for c in cfg["countries"] if not selected_codes or c["code"] in selected_codes]
    if not country_cfgs:
        raise SystemExit(f"No matching countries for: {args.countries}")

    (DATA_DIR / "countries").mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "search").mkdir(parents=True, exist_ok=True)

    summary_path = DATA_DIR / "summary.json"
    existing_summaries: dict[str, dict[str, Any]] = {}
    existing_cross_shared: list[dict[str, Any]] = []
    old_total_founded: int | None = None
    old_total_width: int | None = None
    old_ms_drop: str | None = None
    if summary_path.exists():
        old = json.loads(summary_path.read_text(encoding="utf-8"))
        if selected_codes:
            for cs in old.get("countries", []):
                existing_summaries[cs["code"]] = cs
            existing_cross_shared = old.get("cross_country_shared", [])
            if "total_with_founded_year" in old:
                old_total_founded = int(old["total_with_founded_year"])
            if "total_with_road_width" in old:
                old_total_width = int(old["total_with_road_width"])
        if "ms_road_detections_drop" in old:
            old_ms_drop = str(old["ms_road_detections_drop"])

    # Pre-extract any uncached countries concurrently via ThreadPoolExecutor (each uses its own DuckDB connection)
    all_cfgs_by_code = {c["code"]: c for c in cfg["countries"]}
    use_pool_extract = args.workers > 1 and len(country_cfgs) > 1
    if use_pool_extract:
        extract_targets: dict[str, dict[str, Any]] = {}
        for c_cfg in country_cfgs:
            extract_targets[c_cfg["code"]] = c_cfg
            src_cc = c_cfg.get("absorb_hebrew_majority_from")
            if src_cc and src_cc in all_cfgs_by_code:
                extract_targets[src_cc] = all_cfgs_by_code[src_cc]

        def _extract_one(c_cfg: dict[str, Any]) -> str:
            c_min_p = int(c_cfg.get("min_population", min_pop))
            extract_country(c_cfg, release=release, min_population=c_min_p, force=args.force_extract)
            return c_cfg["code"]

        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = [pool.submit(_extract_one, c_cfg) for c_cfg in extract_targets.values()]
            for fut in as_completed(futs):
                fut.result()

    all_prevalence: dict[str, dict[str, tuple[str, int]]] = {}
    rebuilt_with_width = 0
    for c_cfg in country_cfgs:
        cs, cities_out, search_idx, prev = process_country(
            c_cfg,
            release,
            min_pop,
            min_streets,
            lang_rules,
            force_extract=args.force_extract and not use_pool_extract,
            min_named_streets=min_named_streets,
            fallback_min_streets_no_pop=fallback_min_streets_no_pop,
            all_country_cfgs=all_cfgs_by_code,
        )
        code = c_cfg["code"]
        cpath = DATA_DIR / "countries" / f"{code}.json"
        src_cc = c_cfg.get("absorb_hebrew_majority_from")
        extra_old_cpaths = [DATA_DIR / "countries" / f"{src_cc}.json"] if src_cc else None
        _preserve_founded_metadata(cities_out, cs, cpath, extra_old_cpaths=extra_old_cpaths)
        _preserve_width_metadata(cities_out, cs, cpath, extra_old_cpaths=extra_old_cpaths)
        rebuilt_with_width += sum(1 for c in cities_out if c.get("mean_width_m") is not None)
        existing_summaries[code] = cs
        all_prevalence[code] = prev

        cpath.write_text(
            json.dumps(cities_out, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        (DATA_DIR / "search" / f"{code}.json").write_text(
            json.dumps(search_idx, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    cfg_order = {c["code"]: i for i, c in enumerate(cfg["countries"])}
    ordered_summaries = sorted(
        (v for k, v in existing_summaries.items() if k in cfg_order),
        key=lambda x: cfg_order[x["code"]],
    )
    bench_cfg_codes = {c["code"] for c in cfg["countries"] if c.get("is_benchmark")}
    for cs in ordered_summaries:
        if cs["code"] in bench_cfg_codes:
            cs["is_benchmark"] = True
        else:
            cs.pop("is_benchmark", None)
    benchmark_codes = {cs["code"] for cs in ordered_summaries if cs.get("is_benchmark")}
    non_bench = [c for c in ordered_summaries if not c.get("is_benchmark")]

    for cs in ordered_summaries:
        cc = cs["code"]
        if cc not in all_prevalence:
            spath = DATA_DIR / "search" / f"{cc}.json"
            if spath.exists():
                sdata = json.loads(spath.read_text(encoding="utf-8"))
                all_prevalence[cc] = {
                    k: (v[0], int(v[1]))
                    for k, v in sdata.get("streets", {}).items()
                    if isinstance(v, list) and len(v) >= 2 and int(v[1]) >= 3
                }

    cross_hits: dict[str, dict[str, int]] = defaultdict(dict)
    cross_disp: dict[str, str] = {}
    for code, prev in all_prevalence.items():
        if code in benchmark_codes:
            continue
        for k, (disp, cnt) in prev.items():
            if len(k) >= 4:
                cross_hits[k][code] = cnt
                if k not in cross_disp:
                    cross_disp[k] = disp

    cross_shared = [
        {
            "key": k,
            "name": cross_disp[k],
            "countries_count": len(cmap),
            "total_cities": sum(cmap.values()),
            "by_country": cmap,
        }
        for k, cmap in cross_hits.items()
        if len(cmap) >= 3
    ]
    cross_shared.sort(key=lambda x: (-x["countries_count"], -x["total_cities"], x["key"]))

    total_founded_non_bench = 0
    total_width_non_bench = 0
    has_founded_any = False
    has_width_any = False
    for cs in non_bench:
        cpath = DATA_DIR / "countries" / f"{cs['code']}.json"
        if not cpath.exists():
            continue
        clist = json.loads(cpath.read_text(encoding="utf-8"))
        for city in clist:
            if "founded_year" in city:
                has_founded_any = True
                if city.get("founded_year") is not None:
                    total_founded_non_bench += 1
            if "mean_width_m" in city:
                has_width_any = True
                if city.get("mean_width_m") is not None:
                    total_width_non_bench += 1

    now_utc = datetime.now(timezone.utc)
    summary = {
        "updated_at": now_utc.strftime("%Y-%m-%d"),
        "updated_at_iso": now_utc.strftime("%Y-%m-%d %H:%M UTC"),
        "overture_release": release,
        "default_metric": "sqrt",
        "min_population": min_pop,
        "min_streets": min_streets,
        "min_named_streets": min_named_streets,
        "total_countries": len(non_bench),
        "total_cities": sum(c["cities_count"] for c in non_bench),
        "total_city_streets": sum(c.get("total_city_streets", 0) for c in non_bench),
        "countries": ordered_summaries,
        "cross_country_shared": cross_shared[:25] if cross_shared else existing_cross_shared,
    }
    if has_founded_any or old_total_founded is not None:
        summary["total_with_founded_year"] = total_founded_non_bench
    if has_width_any or old_total_width is not None:
        summary["total_with_road_width"] = total_width_non_bench
        summary["ms_road_detections_drop"] = old_ms_drop or MS_ROAD_DETECTIONS_DROP
    elif not selected_codes and rebuilt_with_width > 0:
        summary["total_with_road_width"] = rebuilt_with_width
        summary["ms_road_detections_drop"] = old_ms_drop or MS_ROAD_DETECTIONS_DROP
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    manifest = write_manifest(summary, DATA_DIR)
    print(f"\nWrote {summary_path} ({summary['total_countries']} countries, {summary['total_cities']:,} cities)")
    print(f"Wrote data/manifest.json ({manifest['dataset_version']})")


if __name__ == "__main__":
    main()
