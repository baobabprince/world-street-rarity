#!/usr/bin/env python3
"""Extract city boundaries (municipal area + 250m active built-up urban area) and
dual-carriageway-corrected street lengths from Overture Maps via DuckDB."""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from normalize import resolve_country_lang_tags  # noqa: E402
from overture_fast import (  # noqa: E402
    fetch_building_centroids,
    fetch_segments_for_cities,
    local_division_cache_paths,
)
from urban_core import (FALLBACK_MIN_NAMES, building_core_mask,
                        building_core_points, fallback_union_mask)  # noqa: E402

ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"
_LANG_TAG_RE = re.compile(r"^[a-z]{2,3}$")


def lang_pairs_cache_path(code: str, release: str) -> Path:
    """Return the Parquet cache path for per-language name pairs."""
    return CACHE_DIR / f"{code}_{release}_lang_pairs_v6.parquet"


def cities_cache_path(code: str, release: str) -> Path:
    """Cities Parquet cache (v4: adds vast_territory flag, #8)."""
    return CACHE_DIR / f"{code}_{release}_cities_v4.parquet"


def streets_cache_path(code: str, release: str) -> Path:
    """Streets Parquet cache (v6: soft-grid core + building fallback, #8)."""
    return CACHE_DIR / f"{code}_{release}_streets_v6.parquet"


def core_stats_path(code: str, release: str) -> Path:
    """Per-country urban-core extraction stats (JSON sidecar, #8 report)."""
    return CACHE_DIR / f"{code}_{release}_core_stats_v6.json"


# --- Urban-core scoping (#8) -------------------------------------------------
# Huge rural administrative polygons (county_spatial / region_spatial) pull
# long inter-city highways into per-city street lengths. Street aggregation
# is therefore restricted to segments whose midpoint cell lies within the
# active urban core: 250m cells with >=2 segments (the pilot's soft grid
# rule), expanded by a 500m (2-cell) buffer. The older built-area cell
# rule (>=2 names OR >=300m) is NOT reused here: a single long rural
# segment contributes its whole length to its midpoint cell, so it would
# self-activate and survive the filter. Built-area computation itself is
# unchanged, so built_share_pct stays comparable with the baseline.
#
# Cities the soft grid would push below the inclusion street count fall
# back to a DBSCAN core of Overture building centroids (fallback_union,
# scripts/urban_core.py): strong filtering for cities that survive it,
# buildings only rescue cities the grid would have excluded entirely.
# A city/country with no building data simply keeps the grid result.
CORE_BUFFER_CELLS = 2  # 2 x 250m = 500m buffer around active cells
CORE_MIN_CELL_SEGMENTS = 2

# Vast non-urban territories are flagged (not dropped: the town is real,
# only its polygon is not municipal). Criterion from issue #8.
VAST_MUNI_AREA_KM2 = 25_000.0
VAST_BUILT_SHARE_PCT = 0.2


def _core_roads_sql(source_table: str, partition_cols: str = "") -> str:
    """SQL creating temp table `core_roads` from a joined-roads table.

    The source table must have city_id, street_name, gx, gy columns (plus
    any payload columns, carried through). `partition_cols` is an optional
    comma-separated prefix (e.g. "country,") for tables spanning several
    countries, so cells never leak across partitions.
    """
    part = f"{partition_cols} " if partition_cols else ""
    join_part = "".join(
        f"AND r.{c.strip()} = e.{c.strip()} "
        for c in partition_cols.split(",") if c.strip()
    )
    return f"""
        CREATE TEMP TABLE core_roads AS
        WITH cells AS (
            SELECT {part}city_id, gx, gy,
                   COUNT(DISTINCT street_name) AS cell_streets,
                   COUNT(*) AS cell_segments
            FROM {source_table}
            GROUP BY {part}city_id, gx, gy
        ),
        active AS (
            SELECT {part}city_id, gx, gy
            FROM cells
            WHERE cell_segments >= {CORE_MIN_CELL_SEGMENTS}
        ),
        expanded AS (
            SELECT DISTINCT {part}city_id, gx + dx AS gx, gy + dy AS gy
            FROM active
            CROSS JOIN (SELECT unnest(range(-{CORE_BUFFER_CELLS}, {CORE_BUFFER_CELLS + 1})) AS dx) AS xs
            CROSS JOIN (SELECT unnest(range(-{CORE_BUFFER_CELLS}, {CORE_BUFFER_CELLS + 1})) AS dy) AS ys
        )
        SELECT r.*
        FROM {source_table} r
        JOIN expanded e
          ON {join_part}r.city_id = e.city_id AND r.gx = e.gx AND r.gy = e.gy
        """


def _apply_building_fallback(con, code: str, release: str,
                             force: bool = False) -> dict[str, Any]:
    """Rescue cities the soft grid pushes below the inclusion street count.

    ``joined_roads`` (all segments, with seg_id/mid_lon/mid_lat/city_lat)
    and ``core_roads`` (soft-grid survivors) must exist, as must
    ``cities_geom`` for building assignment. Extra segments kept by the
    building core are inserted into ``core_roads``. Returns stats for the
    per-country sidecar; on any building-fetch failure the grid result
    stands and the error is recorded instead of raised.
    """
    grid_names = dict(con.execute(
        "SELECT city_id, COUNT(DISTINCT street_name) FROM core_roads "
        "GROUP BY city_id").fetchall())
    city_rows = con.execute(
        "SELECT city_id, MIN(mid_lon), MAX(mid_lon), MIN(mid_lat), "
        "MAX(mid_lat), ANY_VALUE(city_lat) FROM joined_roads "
        "GROUP BY city_id").fetchall()
    fallback = sorted(
        (r for r in city_rows
         if grid_names.get(r[0], 0) < FALLBACK_MIN_NAMES),
        key=lambda r: r[0])
    stats: dict[str, Any] = {
        "fallback_cities": len(fallback),
        "fallback_city_ids": [r[0] for r in fallback],
        "grid_names_fallback": {r[0]: int(grid_names.get(r[0], 0))
                                for r in fallback},
        "buildings_status": "not_needed" if not fallback else "pending",
        "no_building_cities": [],
        "no_building_core_cities": [],
        "rescued_candidates": 0,
        "fallback_segments_added": 0,
        "buildings_downloaded_mb": 0.0,
    }
    if not fallback:
        return stats
    fallback_ids = [r[0] for r in fallback]
    try:
        bldg_cache = CACHE_DIR / f"{code}_{release}_fallback_buildings_v1.parquet"
        parts_dir = CACHE_DIR / f"{code}_{release}_bldg_parts"
        if bldg_cache.exists() and not force:
            bldg_source = f"read_parquet('{bldg_cache}')"
            stats["buildings_status"] = "cached"
        else:
            # Process fallback cities in small groups: dense countries
            # (IN/JP) have >100M building centroids in total and holding
            # them all OOMs the worker. Per group, fetch centroids for
            # just those cities' boxes (row-group cache is shared),
            # assign to polygons aggregated to ~50m weighted cells
            # (the building core clusters 50m cells anyway), then free.
            parts_dir.mkdir(parents=True, exist_ok=True)
            downloaded = 0
            group = 10
            for g in range(0, len(fallback), group):
                if (parts_dir / f"group_{g}.done").exists() and not force:
                    continue
                rows_g = fallback[g:g + group]
                boxes = [(float(r[1]) - 0.01, float(r[3]) - 0.01,
                          float(r[2]) + 0.01, float(r[4]) + 0.01)
                         for r in rows_g]
                lon, lat, dl = fetch_building_centroids(
                    release, boxes, label=code)
                downloaded += dl
                con.register("fallback_ids", pd.DataFrame(
                    {"city_id": [r[0] for r in rows_g]}))
                step = 2_000_000
                for i in range(0, len(lon), step):
                    pts = pd.DataFrame(
                        {"lon": lon[i:i + step],
                         "lat": lat[i:i + step]}).drop_duplicates()
                    con.register("bldg_pts", pts)
                    part = con.execute(
                        """
                        SELECT c.city_id,
                               (FLOOR(p.lon / 0.000449) + 0.5) * 0.000449
                                   AS lon,
                               (FLOOR(p.lat / 0.000449) + 0.5) * 0.000449
                                   AS lat,
                               COUNT(*) AS weight
                        FROM cities_geom c
                        JOIN fallback_ids f ON f.city_id = c.city_id
                        JOIN bldg_pts p
                          ON p.lon >= c.bbox.xmin AND p.lon <= c.bbox.xmax
                         AND p.lat >= c.bbox.ymin AND p.lat <= c.bbox.ymax
                         AND ST_Within(ST_Point(p.lon, p.lat), c.geom)
                        GROUP BY 1, 2, 3
                        """).fetchdf()
                    if len(part):
                        part.to_parquet(
                            parts_dir / f"part_{g}_{i}.parquet")
                    del part
                    con.unregister("bldg_pts")
                    del pts
                con.unregister("fallback_ids")
                del lon, lat
                (parts_dir / f"group_{g}.done").write_text("ok")
            stats["buildings_downloaded_mb"] = round(downloaded / 1e6, 1)
            part_files = sorted(parts_dir.glob("part_*.parquet"))
            if part_files:
                files_sql = ", ".join(
                    "'" + str(f).replace("'", "''") + "'"
                    for f in part_files)
                bldg_source = f"read_parquet([{files_sql}])"
            else:
                bldg_source = None
            stats["buildings_status"] = "fetched"
    except Exception as exc:  # no building data: grid result stands
        stats["buildings_status"] = "error"
        stats["buildings_error"] = f"{type(exc).__name__}: {exc}"
        stats["no_building_cities"] = fallback_ids
        print(f"[{code}] Building fallback unavailable ({exc}); "
              f"keeping soft-grid result for {len(fallback)} cities",
              flush=True)
        return stats

    have_bldg = set()
    if bldg_source:
        have_bldg = {r[0] for r in con.execute(
            f"SELECT DISTINCT city_id FROM {bldg_source}").fetchall()}
    stats["no_building_cities"] = [c for c in fallback_ids
                                   if c not in have_bldg]
    con.register("fallback_ids", pd.DataFrame({"city_id": fallback_ids}))
    segs = con.execute(
        "SELECT j.seg_id, j.city_id, j.street_name, j.city_lat, "
        "j.mid_lon, j.mid_lat, "
        "(c.seg_id IS NOT NULL) AS in_grid "
        "FROM joined_roads j "
        "JOIN fallback_ids f ON f.city_id = j.city_id "
        "LEFT JOIN core_roads c ON c.seg_id = j.seg_id").fetchdf()
    con.unregister("fallback_ids")
    if segs.empty:
        return stats
    grid_keep = segs["in_grid"].to_numpy(dtype=bool)
    # Stream building cells city by city: dense countries have tens of
    # millions of cells and loading them all OOMs the worker.
    cores: dict = {}
    if bldg_source:
        segs_by_city = dict(tuple(segs.groupby("city_id")))
        for cid in fallback_ids:
            if cid not in have_bldg or cid not in segs_by_city:
                continue
            cells = con.execute(
                f"SELECT city_id, lon, lat, SUM(weight) AS weight "
                f"FROM {bldg_source} WHERE city_id = ? "
                f"GROUP BY 1, 2, 3", [cid]).fetchdf()
            cores.update(building_core_points(segs_by_city[cid], cells))
            del cells
    bldg_keep = building_core_mask(
        segs, pd.DataFrame(columns=["city_id", "lon", "lat"]), cores=cores)
    # Persist the assigned-cells cache and clean parts (fetched path).
    if stats["buildings_status"] == "fetched":
        if bldg_source:
            con.execute(
                f"COPY (SELECT city_id, lon, lat, SUM(weight) AS weight "
                f"FROM {bldg_source} GROUP BY 1, 2, 3) "
                f"TO '{bldg_cache}' (FORMAT PARQUET)")
        else:
            pd.DataFrame(columns=["city_id", "lon", "lat", "weight"]
                         ).to_parquet(bldg_cache)
        for f in parts_dir.glob("*"):
            f.unlink()
    final_keep = fallback_union_mask(segs, grid_keep, bldg_keep)
    extra_ids = segs.loc[final_keep & ~grid_keep, "seg_id"].tolist()
    if extra_ids:
        con.register("extra_ids", pd.DataFrame({"seg_id": extra_ids}))
        con.execute(
            "INSERT INTO core_roads SELECT j.* FROM joined_roads j "
            "JOIN extra_ids e ON e.seg_id = j.seg_id")
        con.unregister("extra_ids")
    stats["fallback_segments_added"] = len(extra_ids)
    final_names = (segs[final_keep].groupby("city_id")["street_name"]
                   .nunique().to_dict())
    stats["final_names_fallback"] = {c: int(final_names.get(c, 0))
                                     for c in fallback_ids}
    stats["rescued_candidates"] = sum(
        1 for c in fallback_ids
        if final_names.get(c, 0) >= FALLBACK_MIN_NAMES)
    # Cities with buildings but no dense cluster kept nothing extra.
    bldg_kept_cities = set(segs.loc[bldg_keep, "city_id"].unique())
    stats["no_building_core_cities"] = [
        c for c in fallback_ids
        if c in have_bldg and c not in bldg_kept_cities]
    print(f"[{code}] Building fallback: {len(fallback)} cities below "
          f"{FALLBACK_MIN_NAMES} grid names, "
          f"{stats['rescued_candidates']} rescued to >={FALLBACK_MIN_NAMES}, "
          f"+{len(extra_ids):,} segments, "
          f"{len(stats['no_building_cities'])} without buildings",
          flush=True)
    return stats


# Real urban street classes only (exclude motorway, trunk, service, footway, cycleway, path, track, steps)
URBAN_ROAD_CLASSES = (
    "'primary', 'secondary', 'tertiary', 'residential', "
    "'unclassified', 'living_street', 'pedestrian'"
)

# Oneway detection in Overture Maps access_restrictions
ONEWAY_EXPR = (
    "list_bool_or(list_transform(COALESCE(s.access_restrictions, []), "
    "lambda r: r.access_type = 'denied' AND r.\"when\".heading IN ('backward', 'forward')))"
)


def _connect() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    threads = min(4, max(2, os.cpu_count() or 4))
    con.execute(
        "INSTALL spatial; LOAD spatial; "
        "INSTALL httpfs; LOAD httpfs; "
        "SET s3_region='us-west-2'; "
        "SET geometry_always_xy = true; "
        f"SET threads = {threads}; "
        "SET memory_limit = '2GB'; "
        "SET temp_directory = '.cache/duckdb_tmp';"
    )
    return con


def _parquet_source_sql(source: str | list[str]) -> str:
    if isinstance(source, list):
        quoted = ", ".join("'" + p.replace("'", "''") + "'" for p in source)
        return f"read_parquet([{quoted}], union_by_name=true)"
    return f"read_parquet('{source}')"


def _road_band_select(
    seg_url: str | list[str],
    bx1: float,
    by1: float,
    bx2: float,
    by2: float,
    mid_lon_filter: str = "",
    pad: float = 0.0,
    lang_tags: list[str] | None = None,
) -> str:
    px1, py1, px2, py2 = bx1 - pad, by1 - pad, bx2 + pad, by2 + pad
    extra = f"\n              AND {mid_lon_filter}" if mid_lon_filter else ""
    lang_cols = "".join(
        f"\n                   s.names.common['{lg}'] AS name_{lg}," for lg in (lang_tags or [])
    )
    src_sql = _parquet_source_sql(seg_url)
    return f"""            SELECT s.names.primary AS street_name,{lang_cols}
                   s.geometry,
                   s.class AS road_class,
                   COALESCE(({ONEWAY_EXPR}), false) AS is_oneway,
                   (s.bbox.xmin + s.bbox.xmax) / 2.0 AS mid_lon,
                   (s.bbox.ymin + s.bbox.ymax) / 2.0 AS mid_lat,
                   ST_Point((s.bbox.xmin + s.bbox.xmax) / 2.0, (s.bbox.ymin + s.bbox.ymax) / 2.0) AS pt,
                   s.bbox
            FROM {src_sql} s
            WHERE s.subtype = 'road'
              AND s.names.primary IS NOT NULL
              AND s.class IN ({URBAN_ROAD_CLASSES})
              AND s.bbox.xmin >= {px1} AND s.bbox.xmax <= {px2}
              AND s.bbox.ymin >= {py1} AND s.bbox.ymax <= {py2}{extra}"""


def _build_roads_cte(
    seg_url: str,
    bbox: list[float],
    road_bboxes: list[list[float]] | None,
    lang_tags: list[str] | None = None,
) -> str:
    """Build the Overture road-segment CTE in a single Parquet scan across all road_bboxes."""
    if not road_bboxes or len(road_bboxes) <= 1:
        bx1, by1, bx2, by2 = road_bboxes[0] if road_bboxes else bbox
        return _road_band_select(seg_url, bx1, by1, bx2, by2, lang_tags=lang_tags)

    ox1 = min(b[0] for b in road_bboxes) - 0.1
    oy1 = min(b[1] for b in road_bboxes) - 0.1
    ox2 = max(b[2] for b in road_bboxes) + 0.1
    oy2 = max(b[3] for b in road_bboxes) + 0.1
    band_conds = " OR ".join(
        f"(s.bbox.xmin >= {bx1 - 0.1} AND s.bbox.xmax <= {bx2 + 0.1} "
        f"AND s.bbox.ymin >= {by1 - 0.1} AND s.bbox.ymax <= {by2 + 0.1})"
        for bx1, by1, bx2, by2 in road_bboxes
    )
    lang_cols = "".join(
        f"\n                   s.names.common['{lg}'] AS name_{lg}," for lg in (lang_tags or [])
    )
    return f"""            SELECT s.names.primary AS street_name,{lang_cols}
                   s.geometry,
                   s.class AS road_class,
                   COALESCE(({ONEWAY_EXPR}), false) AS is_oneway,
                   (s.bbox.xmin + s.bbox.xmax) / 2.0 AS mid_lon,
                   (s.bbox.ymin + s.bbox.ymax) / 2.0 AS mid_lat,
                   ST_Point((s.bbox.xmin + s.bbox.xmax) / 2.0, (s.bbox.ymin + s.bbox.ymax) / 2.0) AS pt,
                   s.bbox
            FROM read_parquet('{seg_url}') s
            WHERE s.subtype = 'road'
              AND s.names.primary IS NOT NULL
              AND s.class IN ({URBAN_ROAD_CLASSES})
              AND s.bbox.xmin >= {ox1} AND s.bbox.xmax <= {ox2}
              AND s.bbox.ymin >= {oy1} AND s.bbox.ymax <= {oy2}
              AND ({band_conds})"""


def _build_pairs_sql(
    seg_url: str,
    bbox: list[float],
    road_bboxes: list[list[float]] | None,
    lang_tags: list[str],
    out_path: Path,
) -> str:
    """Build COPY SQL extracting lightweight distinct multilingual name tuples without geometry."""
    lang_select = ", ".join(f"s.names.common['{lg}'] AS name_{lg}" for lg in lang_tags)
    tag_count_expr = " + ".join(f"(CASE WHEN s.names.common['{lg}'] IS NOT NULL THEN 1 ELSE 0 END)" for lg in lang_tags)
    group_cols = ", ".join(["street_name"] + [f"name_{lg}" for lg in lang_tags])

    def _band(bx1: float, by1: float, bx2: float, by2: float, mid_filter: str = "", pad: float = 0.0) -> str:
        px1, py1, px2, py2 = bx1 - pad, by1 - pad, bx2 + pad, by2 + pad
        extra = f"\n              AND {mid_filter}" if mid_filter else ""
        return f"""            SELECT s.names.primary AS street_name, {lang_select}
            FROM read_parquet('{seg_url}') s
            WHERE s.subtype = 'road'
              AND s.names.primary IS NOT NULL
              AND s.class IN ({URBAN_ROAD_CLASSES})
              AND s.bbox.xmin >= {px1} AND s.bbox.xmax <= {px2}
              AND s.bbox.ymin >= {py1} AND s.bbox.ymax <= {py2}
              AND ({tag_count_expr}) >= 2{extra}"""

    if not road_bboxes or len(road_bboxes) <= 1:
        bx1, by1, bx2, by2 = road_bboxes[0] if road_bboxes else bbox
        inner = _band(bx1, by1, bx2, by2)
    else:
        bands: list[str] = []
        last_idx = len(road_bboxes) - 1
        for i, (bx1, by1, bx2, by2) in enumerate(road_bboxes):
            op = "<=" if i == last_idx else "<"
            mid_filter = f"(s.bbox.xmin + s.bbox.xmax) / 2.0 >= {bx1} AND (s.bbox.xmin + s.bbox.xmax) / 2.0 {op} {bx2}"
            bands.append(_band(bx1, by1, bx2, by2, mid_filter=mid_filter, pad=0.1))
        inner = "\n            UNION ALL\n".join(bands)

    return f"""
        COPY (
            SELECT {group_cols}
            FROM (
{inner}
            ) p
            GROUP BY {group_cols}
        ) TO '{out_path.as_posix()}' (FORMAT PARQUET)
        """


def _overture_country_sql(col: str, overture_country: str | list[str]) -> str:
    """Build SQL equality or IN predicate for one or multiple Overture country codes."""
    if isinstance(overture_country, list):
        quoted = ", ".join("'" + str(c).replace("'", "''") + "'" for c in overture_country)
        return f"{col} IN ({quoted})"
    esc = str(overture_country).replace("'", "''")
    return f"{col} = '{esc}'"


def _build_cities_sql(
    country_cfg: dict[str, Any],
    release: str,
    min_population: int,
    div_url: str | None = None,
    area_url: str | None = None,
) -> str:
    """Build the SQL statement creating `cities_geom`, including optional `unify_regions`."""
    code = country_cfg["code"]
    xmin, ymin, xmax, ymax = country_cfg["bbox"]
    px1, py1, px2, py2 = xmin - 1.0, ymin - 1.0, xmax + 1.0, ymax + 1.0
    area_mode = country_cfg.get("area_mode", "locality")
    overture_country = country_cfg.get("overture_country", code)
    overture_region = country_cfg.get("overture_region")
    exclude_names = country_cfg.get("exclude_names", [])
    unify_regions = country_cfg.get("unify_regions", [])

    region_filter_d = f"AND d.region = '{overture_region}'" if overture_region else ""
    region_filter_a = f"AND a.region = '{overture_region}'" if overture_region else ""
    # Overlap, not containment: multipolygon divisions with distant
    # islands/exclaves (City of Cape Town incl. Prince Edward Islands,
    # Valparaiso incl. Juan Fernandez) have bboxes far outside the
    # country box and containment silently dropped those cities (#8).
    div_bbox_filter = (
        f"AND d.bbox.xmax >= {px1} AND d.bbox.xmin <= {px2}\n"
        f"                  AND d.bbox.ymax >= {py1} AND d.bbox.ymin <= {py2}"
    )
    exclude_filter_d = ""
    if exclude_names:
        quoted = ", ".join("'" + n.replace("'", "''") + "'" for n in exclude_names)
        exclude_filter_d = f"AND d.names.primary NOT IN ({quoted})"
    pop_filter_d = (
        f"(d.population >= {min_population} OR d.population IS NULL)"
        if country_cfg.get("include_null_pop")
        else f"d.population >= {min_population}"
    )

    unify_exclude_d = ""
    unify_exclude_a = ""
    if unify_regions:
        rc_list = [u["overture_region"] for u in unify_regions if u.get("overture_region")]
        did_list = [u["division_id"] for u in unify_regions if u.get("division_id")]
        cid_list = [cid for u in unify_regions for cid in (u.get("county_ids") or [])]
        ex_d_parts = []
        ex_a_parts = []
        if rc_list:
            rc_quoted = ", ".join("'" + rc.replace("'", "''") + "'" for rc in rc_list)
            ex_d_parts.append(f"(d.region IS NULL OR d.region NOT IN ({rc_quoted}))")
            ex_a_parts.append(f"(a.region IS NULL OR a.region NOT IN ({rc_quoted}))")
        if did_list:
            did_quoted = ", ".join("'" + did.replace("'", "''") + "'" for did in did_list)
            ex_d_parts.append(f"d.id NOT IN ({did_quoted})")
            ex_a_parts.append(f"a.division_id NOT IN ({did_quoted})")
        if cid_list:
            cid_quoted = ", ".join("'" + cid.replace("'", "''") + "'" for cid in cid_list)
            ex_d_parts.append(f"d.id NOT IN ({cid_quoted})")
            ex_a_parts.append(f"a.division_id NOT IN ({cid_quoted})")
        unify_exclude_d = "AND " + " AND ".join(ex_d_parts) if ex_d_parts else ""
        unify_exclude_a = "AND " + " AND ".join(ex_a_parts) if ex_a_parts else ""

    div_url = div_url or f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division/*"
    area_url = area_url or f"s3://overturemaps-us-west-2/release/{release}/theme=divisions/type=division_area/*"

    region_expr = (
        "COALESCE("
        "  list_extract(list_transform(list_filter(d.hierarchies[1], lambda h: h.subtype = 'county'), lambda h: h.name), 1),"
        "  list_extract(list_transform(list_filter(d.hierarchies[1], lambda h: h.subtype = 'region'), lambda h: h.name), 1),"
        "  d.region"
        ")"
        if overture_region
        else (
            "COALESCE("
            "  list_extract(list_transform(list_filter(d.hierarchies[1], lambda h: h.subtype = 'region'), lambda h: h.name), 1),"
            "  d.region"
            ")"
        )
    )

    area_bbox_filter = (
        f"AND a.bbox.xmax >= {px1} AND a.bbox.xmin <= {px2}\n"
        f"             AND a.bbox.ymax >= {py1} AND a.bbox.ymin <= {py2}"
    )

    unify_parts: list[str] = []
    for u in unify_regions:
        county_ids = u.get("county_ids")
        if county_ids:
            cid_quoted = ", ".join("'" + str(c).replace("'", "''") + "'" for c in county_ids)
            ucity_id = str(u["city_id"]).replace("'", "''")
            uname = str(u["name"]).replace("'", "''")
            ulocal = str(u.get("local_name", u["name"])).replace("'", "''")
            ureg = str(u.get("region", ulocal)).replace("'", "''")
            upop = int(u["population"]) if u.get("population") is not None else "NULL"
            unify_parts.append(
                f"""
                UNION ALL
                SELECT
                    '{ucity_id}' AS city_id,
                    '{uname}' AS name,
                    '{ulocal}' AS local_name,
                    '{ureg}' AS region,
                    {upop} AS population,
                    ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                    ROUND(ST_Y(ST_Centroid(ST_Union_Agg(a.geometry))), 5) AS lat,
                    ROUND(ST_X(ST_Centroid(ST_Union_Agg(a.geometry))), 5) AS lon,
                    ST_Union_Agg(a.geometry) AS geom,
                    {{'xmin': CAST(ST_XMin(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'xmax': CAST(ST_XMax(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'ymin': CAST(ST_YMin(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'ymax': CAST(ST_YMax(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT)}} AS bbox
                FROM read_parquet('{area_url}') a
                WHERE {_overture_country_sql('a.country', overture_country)}
                  AND a.division_id IN ({cid_quoted})
                  AND a.subtype = 'county'
                  AND a.is_land = true
                  {area_bbox_filter}
                """
            )
            continue
        rc = u.get("overture_region")
        did = u.get("division_id")
        uname = u.get("name")
        ulocal = u.get("local_name")
        upop = u.get("population")
        name_expr = (
            "'" + uname.replace("'", "''") + "'"
            if uname
            else "COALESCE(ANY_VALUE(d.names.common['en']), ANY_VALUE(d.names.primary))"
        )
        local_expr = (
            "'" + ulocal.replace("'", "''") + "'"
            if ulocal
            else "ANY_VALUE(d.names.primary)"
        )
        if did:
            did_esc = did.replace("'", "''")
            a_match = f"AND a.division_id = '{did_esc}'"
            d_match = f"AND d.id = '{did_esc}'"
            pop_expr = (
                f"{int(upop)}"
                if upop is not None
                else "MAX(d.population)"
            )
        else:
            rc_esc = str(rc).replace("'", "''")
            a_match = f"AND a.region = '{rc_esc}'"
            d_match = f"AND d.region = '{rc_esc}'"
            pop_expr = (
                f"COALESCE(MAX(d.population), {int(upop)})"
                if upop is not None
                else (
                    f"""COALESCE(
                    MAX(d.population),
                    (
                        SELECT MAX(l2.population)
                        FROM read_parquet('{div_url}') l2
                        WHERE {_overture_country_sql('l2.country', overture_country)}
                          AND l2.region = '{rc_esc}'
                          AND l2.subtype = 'locality'
                          AND l2.population >= {min_population}
                          AND l2.bbox.xmax >= {px1} AND l2.bbox.xmin <= {px2}
                          AND l2.bbox.ymax >= {py1} AND l2.bbox.ymin <= {py2}
                    )
                )"""
                )
            )
        unify_parts.append(
            f"""
            UNION ALL
            SELECT
                d.id AS city_id,
                {name_expr} AS name,
                {local_expr} AS local_name,
                ANY_VALUE(d.names.primary) AS region,
                {pop_expr} AS population,
                ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                ROUND(COALESCE(ANY_VALUE(ST_Y(ST_Centroid(d.geometry))), ST_Y(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lat,
                ROUND(COALESCE(ANY_VALUE(ST_X(ST_Centroid(d.geometry))), ST_X(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lon,
                ANY_VALUE(a.geometry) AS geom,
                ANY_VALUE(a.bbox) AS bbox
            FROM read_parquet('{div_url}') d
            JOIN read_parquet('{area_url}') a
              ON a.division_id = d.id
             AND {_overture_country_sql('a.country', overture_country)}
             {a_match}
             AND a.subtype = 'region'
             AND a.is_land = true
             {area_bbox_filter}
            WHERE {_overture_country_sql('d.country', overture_country)}
              {d_match}
              AND d.subtype = 'region'
              {div_bbox_filter}
            GROUP BY d.id
            """
        )

    unify_sql = "".join(unify_parts)

    spatial_subtypes = {
        "localadmin_spatial": "localadmin",
        "county_spatial": "county",
        "region_spatial": "region",
    }

    if area_mode == "country_polygon":
        uc = country_cfg.get("unify_country") or {}
        uname = uc.get("name")
        ulocal = uc.get("local_name")
        upop = uc.get("population")
        name_expr = (
            "'" + str(uname).replace("'", "''") + "'"
            if uname
            else "COALESCE(ANY_VALUE(d.names.common['en']), ANY_VALUE(d.names.primary), '" + str(country_cfg["name"]).replace("'", "''") + "')"
        )
        local_expr = (
            "'" + str(ulocal).replace("'", "''") + "'"
            if ulocal
            else "COALESCE(ANY_VALUE(d.names.primary), '" + str(country_cfg["name"]).replace("'", "''") + "')"
        )
        pop_expr = (
            f"{int(upop)}"
            if upop is not None
            else (
                f"COALESCE(MAX(d.population), ("
                f"SELECT MAX(l2.population) FROM read_parquet('{div_url}') l2 "
                f"WHERE {_overture_country_sql('l2.country', overture_country)} "
                f"AND l2.subtype = 'locality' "
                f"AND l2.bbox.xmin >= {px1} AND l2.bbox.xmax <= {px2} "
                f"AND l2.bbox.ymin >= {py1} AND l2.bbox.ymax <= {py2}))"
            )
        )
        return f"""
            CREATE TEMP TABLE cities_geom AS
            SELECT
                d.id AS city_id,
                {name_expr} AS name,
                {local_expr} AS local_name,
                CAST(NULL AS VARCHAR) AS region,
                {pop_expr} AS population,
                ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                ROUND(ST_Y(ST_Centroid(ST_Union_Agg(a.geometry))), 5) AS lat,
                ROUND(ST_X(ST_Centroid(ST_Union_Agg(a.geometry))), 5) AS lon,
                ST_Union_Agg(a.geometry) AS geom,
                {{'xmin': CAST(ST_XMin(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'xmax': CAST(ST_XMax(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'ymin': CAST(ST_YMin(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT), 'ymax': CAST(ST_YMax(ST_Envelope(ST_Union_Agg(a.geometry))) AS FLOAT)}} AS bbox
            FROM read_parquet('{div_url}') d
            JOIN read_parquet('{area_url}') a
              ON a.division_id = d.id
             AND {_overture_country_sql('a.country', overture_country)}
             AND a.subtype IN ('country', 'dependency')
             AND a.is_land = true
             {area_bbox_filter}
            WHERE {_overture_country_sql('d.country', overture_country)}
              AND d.subtype IN ('country', 'dependency')
              {div_bbox_filter}
            GROUP BY d.id
            """

    if area_mode in ("region_direct", "county_direct"):
        direct_subtype = "region" if area_mode == "region_direct" else "county"
        return f"""
            CREATE TEMP TABLE cities_geom AS
            WITH admins AS (
                SELECT
                    d.id AS city_id,
                    COALESCE(ANY_VALUE(d.names.common['en']), ANY_VALUE(a.names.common['en']), ANY_VALUE(d.names.primary), ANY_VALUE(a.names.primary)) AS name,
                    COALESCE(ANY_VALUE(d.names.primary), ANY_VALUE(a.names.primary)) AS local_name,
                    COALESCE(ANY_VALUE(d.region), ANY_VALUE(a.region)) AS region,
                    MAX(d.population) AS div_pop,
                    ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                    ST_Union_Agg(a.geometry) AS geom,
                    ST_Envelope(ST_Union_Agg(a.geometry)) AS env
                FROM read_parquet('{div_url}') d
                JOIN read_parquet('{area_url}') a
                  ON a.division_id = d.id
                 AND {_overture_country_sql('a.country', overture_country)}
                 {region_filter_a}
                 {unify_exclude_a}
                 AND a.subtype = '{direct_subtype}'
                 AND a.is_land = true
                 {area_bbox_filter}
                WHERE {_overture_country_sql('d.country', overture_country)}
                  {region_filter_d}
                  {exclude_filter_d}
                  {unify_exclude_d}
                  AND d.subtype = '{direct_subtype}'
                  {div_bbox_filter}
                GROUP BY d.id
            ),
            loc_pops AS (
                SELECT
                    ad.city_id,
                    MAX(l.population) AS max_loc_pop
                FROM admins ad
                JOIN read_parquet('{div_url}') l
                  ON {_overture_country_sql('l.country', overture_country)}
                 AND l.subtype = 'locality'
                 AND l.population IS NOT NULL
                 AND l.bbox.xmin >= ST_XMin(ad.env) AND l.bbox.xmax <= ST_XMax(ad.env)
                 AND l.bbox.ymin >= ST_YMin(ad.env) AND l.bbox.ymax <= ST_YMax(ad.env)
                 AND ST_Within(l.geometry, ad.geom)
                GROUP BY ad.city_id
            )
            SELECT
                ad.city_id,
                ad.name,
                ad.local_name,
                ad.region,
                COALESCE(ad.div_pop, lp.max_loc_pop) AS population,
                ad.muni_area_km2,
                ROUND(ST_Y(ST_Centroid(ad.geom)), 5) AS lat,
                ROUND(ST_X(ST_Centroid(ad.geom)), 5) AS lon,
                ad.geom,
                {{'xmin': CAST(ST_XMin(ad.env) AS FLOAT), 'xmax': CAST(ST_XMax(ad.env) AS FLOAT), 'ymin': CAST(ST_YMin(ad.env) AS FLOAT), 'ymax': CAST(ST_YMax(ad.env) AS FLOAT)}} AS bbox
            FROM admins ad
            LEFT JOIN loc_pops lp ON lp.city_id = ad.city_id
            {unify_sql}
            """

    if area_mode == "country_union":
        uc = country_cfg.get("unify_country") or {}
        uname = uc.get("name")
        ulocal = uc.get("local_name")
        upop = uc.get("population")
        name_expr = (
            "'" + str(uname).replace("'", "''") + "'"
            if uname
            else "COALESCE(l.name, '" + str(country_cfg["name"]).replace("'", "''") + "')"
        )
        local_expr = (
            "'" + str(ulocal).replace("'", "''") + "'"
            if ulocal
            else "COALESCE(l.local_name, '" + str(country_cfg["name"]).replace("'", "''") + "')"
        )
        pop_expr = f"{int(upop)}" if upop is not None else "l.population"
        return f"""
            CREATE TEMP TABLE cities_geom AS
            WITH top_loc AS (
                SELECT d.id,
                       COALESCE(d.names.common['en'], d.names.primary) AS name,
                       d.names.primary AS local_name,
                       d.population,
                       ST_Y(d.geometry) AS pt_lat,
                       ST_X(d.geometry) AS pt_lon
                FROM read_parquet('{div_url}') d
                WHERE {_overture_country_sql('d.country', overture_country)}
                  AND d.subtype = 'locality'
                  {div_bbox_filter}
                ORDER BY COALESCE(d.population, -1) DESC
                LIMIT 1
            ),
            u_area AS (
                SELECT
                    ST_Union_Agg(a.geometry) AS geom,
                    ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                    ST_Envelope(ST_Union_Agg(a.geometry)) AS env
                FROM read_parquet('{area_url}') a
                WHERE {_overture_country_sql('a.country', overture_country)}
                  AND a.subtype = 'region'
                  AND a.is_land = true
                  {area_bbox_filter}
            )
            SELECT
                l.id AS city_id,
                {name_expr} AS name,
                {local_expr} AS local_name,
                CAST(NULL AS VARCHAR) AS region,
                {pop_expr} AS population,
                u.muni_area_km2,
                ROUND(COALESCE(l.pt_lat, ST_Y(ST_Centroid(u.geom))), 5) AS lat,
                ROUND(COALESCE(l.pt_lon, ST_X(ST_Centroid(u.geom))), 5) AS lon,
                u.geom,
                {{'xmin': CAST(ST_XMin(u.env) AS FLOAT), 'xmax': CAST(ST_XMax(u.env) AS FLOAT), 'ymin': CAST(ST_YMin(u.env) AS FLOAT), 'ymax': CAST(ST_YMax(u.env) AS FLOAT)}} AS bbox
            FROM top_loc l
            CROSS JOIN u_area u
            """

    if area_mode == "locality_or_county_spatial":
        return f"""
            CREATE TEMP TABLE cities_geom AS
            WITH locs AS (
                SELECT d.id,
                       COALESCE(d.names.common['en'], d.names.primary) AS name,
                       d.names.primary AS local_name,
                       {region_expr} AS region_name,
                       d.population,
                       d.geometry,
                       d.bbox,
                       ST_Y(d.geometry) AS pt_lat,
                       ST_X(d.geometry) AS pt_lon
                FROM read_parquet('{div_url}') d
                WHERE {_overture_country_sql('d.country', overture_country)}
                  {region_filter_d}
                  {exclude_filter_d}
                  {unify_exclude_d}
                  AND d.subtype = 'locality'
                  AND {pop_filter_d}
                  {div_bbox_filter}
            ),
            loc_areas AS (
                SELECT a.division_id, a.geometry, a.bbox
                FROM read_parquet('{area_url}') a
                WHERE {_overture_country_sql('a.country', overture_country)}
                  {region_filter_a}
                  {unify_exclude_a}
                  AND a.subtype = 'locality'
                  AND a.is_land = true
                  {area_bbox_filter}
            ),
            loc_matched AS (
                SELECT
                    l.id AS city_id,
                    ANY_VALUE(l.name) AS name,
                    ANY_VALUE(l.local_name) AS local_name,
                    ANY_VALUE(l.region_name) AS region,
                    MAX(l.population) AS population,
                    ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                    ROUND(COALESCE(ANY_VALUE(l.pt_lat), ST_Y(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lat,
                    ROUND(COALESCE(ANY_VALUE(l.pt_lon), ST_X(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lon,
                    ANY_VALUE(a.geometry) AS geom,
                    ANY_VALUE(a.bbox) AS bbox,
                    ANY_VALUE(l.geometry) AS pt
                FROM locs l
                JOIN loc_areas a ON a.division_id = l.id
                GROUP BY l.id
            ),
            missing_locs AS (
                SELECT l.*
                FROM locs l
                WHERE l.id NOT IN (SELECT city_id FROM loc_matched)
            ),
            counties AS (
                SELECT a.division_id, a.names.primary AS area_name, a.names.common['en'] AS area_en,
                       a.region, a.geometry, a.bbox
                FROM read_parquet('{area_url}') a
                WHERE {_overture_country_sql('a.country', overture_country)}
                  {region_filter_a}
                  {unify_exclude_a}
                  AND a.is_land = true
                  AND a.subtype = 'county'
                  {area_bbox_filter}
            ),
            county_cands AS (
                SELECT
                    c.division_id,
                    c.area_name,
                    c.area_en,
                    c.region,
                    c.geometry AS c_geom,
                    c.bbox AS c_bbox,
                    m.name AS loc_name,
                    m.local_name AS loc_local_name,
                    m.region_name AS loc_region_name,
                    m.population
                FROM counties c
                JOIN missing_locs m
                  ON m.bbox.xmin >= c.bbox.xmin AND m.bbox.xmax <= c.bbox.xmax
                 AND m.bbox.ymin >= c.bbox.ymin AND m.bbox.ymax <= c.bbox.ymax
                 AND ST_Within(m.geometry, c.geometry)
            ),
            county_matched AS (
                SELECT
                    cc.division_id AS city_id,
                    COALESCE(ANY_VALUE(cc.area_en), ARG_MAX(cc.loc_name, cc.population) FILTER (WHERE cc.loc_name IS NOT NULL), ANY_VALUE(cc.area_name)) AS name,
                    ANY_VALUE(cc.area_name) AS local_name,
                    COALESCE(ANY_VALUE(cc.loc_region_name), ANY_VALUE(cc.region)) AS region,
                    MAX(cc.population) AS population,
                    ROUND(ST_Area_Spheroid(ANY_VALUE(cc.c_geom)) / 1e6, 2) AS muni_area_km2,
                    ROUND(ST_Y(ST_Centroid(ANY_VALUE(cc.c_geom))), 5) AS lat,
                    ROUND(ST_X(ST_Centroid(ANY_VALUE(cc.c_geom))), 5) AS lon,
                    ANY_VALUE(cc.c_geom) AS geom,
                    ANY_VALUE(cc.c_bbox) AS bbox
                FROM county_cands cc
                WHERE (
                    LOWER(cc.area_name) IN (
                        LOWER(cc.loc_local_name),
                        'city of ' || LOWER(cc.loc_local_name),
                        'municipality of ' || LOWER(cc.loc_local_name),
                        'town of ' || LOWER(cc.loc_local_name),
                        'ville de ' || LOWER(cc.loc_local_name)
                    )
                    OR NOT EXISTS (
                        SELECT 1 FROM loc_matched lm
                        WHERE ST_Within(lm.pt, cc.c_geom)
                    )
                )
                GROUP BY cc.division_id
            )
            SELECT city_id, name, local_name, region, population, muni_area_km2, lat, lon, geom, bbox
            FROM loc_matched
            UNION ALL
            SELECT city_id, name, local_name, region, population, muni_area_km2, lat, lon, geom, bbox
            FROM county_matched
            {unify_sql}
            """

    if area_mode in spatial_subtypes:
        area_subtype = spatial_subtypes[area_mode]
        return f"""
            CREATE TEMP TABLE cities_geom AS
            WITH locs AS (
                SELECT d.id, d.names.primary AS loc_name, d.names.common['en'] AS en_name,
                       d.population, d.geometry, d.bbox,
                       {region_expr} AS region_name
                FROM read_parquet('{div_url}') d
                WHERE {_overture_country_sql('d.country', overture_country)}
                  {region_filter_d}
                  {exclude_filter_d}
                  {unify_exclude_d}
                  AND d.subtype = 'locality'
                  AND {pop_filter_d}
                  {div_bbox_filter}
            ),
            areas AS (
                SELECT a.division_id, a.names.primary AS area_name, a.names.common['en'] AS area_en,
                       a.region, a.geometry, a.bbox
                FROM read_parquet('{area_url}') a
                WHERE {_overture_country_sql('a.country', overture_country)}
                  {region_filter_a}
                  {unify_exclude_a}
                  AND a.is_land = true
                  AND a.subtype = '{area_subtype}'
                  {area_bbox_filter}
            )
            SELECT
                a.division_id AS city_id,
                COALESCE(ANY_VALUE(a.area_en), ARG_MAX(l.en_name, l.population) FILTER (WHERE l.en_name IS NOT NULL), ANY_VALUE(a.area_name)) AS name,
                ANY_VALUE(a.area_name) AS local_name,
                COALESCE(ANY_VALUE(l.region_name), ANY_VALUE(a.region)) AS region,
                MAX(l.population) AS population,
                ROUND(ST_Area_Spheroid(ANY_VALUE(a.geometry)) / 1e6, 2) AS muni_area_km2,
                ROUND(ST_Y(ST_Centroid(ANY_VALUE(a.geometry))), 5) AS lat,
                ROUND(ST_X(ST_Centroid(ANY_VALUE(a.geometry))), 5) AS lon,
                ANY_VALUE(a.geometry) AS geom,
                ANY_VALUE(a.bbox) AS bbox
            FROM areas a
            JOIN locs l
              ON l.bbox.xmin >= a.bbox.xmin AND l.bbox.xmax <= a.bbox.xmax
             AND l.bbox.ymin >= a.bbox.ymin AND l.bbox.ymax <= a.bbox.ymax
             AND ST_Within(l.geometry, a.geometry)
            GROUP BY a.division_id
            {unify_sql}
            """
    return f"""
            CREATE TEMP TABLE cities_geom AS
            WITH locs AS (
                SELECT d.id,
                       COALESCE(d.names.common['en'], d.names.primary) AS name,
                       d.names.primary AS local_name,
                       {region_expr} AS region_name,
                       d.population,
                       ST_Y(d.geometry) AS pt_lat,
                       ST_X(d.geometry) AS pt_lon
                FROM read_parquet('{div_url}') d
                WHERE {_overture_country_sql('d.country', overture_country)}
                  {region_filter_d}
                  {exclude_filter_d}
                  {unify_exclude_d}
                  AND d.subtype = 'locality'
                  AND {pop_filter_d}
                  {div_bbox_filter}
            )
            SELECT
                l.id AS city_id,
                ANY_VALUE(l.name) AS name,
                ANY_VALUE(l.local_name) AS local_name,
                ANY_VALUE(l.region_name) AS region,
                MAX(l.population) AS population,
                ROUND(SUM(ST_Area_Spheroid(a.geometry)) / 1e6, 2) AS muni_area_km2,
                ROUND(COALESCE(ANY_VALUE(l.pt_lat), ST_Y(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lat,
                ROUND(COALESCE(ANY_VALUE(l.pt_lon), ST_X(ST_Centroid(ANY_VALUE(a.geometry)))), 5) AS lon,
                ANY_VALUE(a.geometry) AS geom,
                ANY_VALUE(a.bbox) AS bbox
            FROM locs l
            JOIN read_parquet('{area_url}') a
              ON a.division_id = l.id
             AND {_overture_country_sql('a.country', overture_country)}
             {region_filter_a}
             AND a.subtype = 'locality'
             AND a.is_land = true
             {area_bbox_filter}
            GROUP BY l.id
            {unify_sql}
            """


def extract_country(
    country_cfg: dict[str, Any],
    release: str,
    min_population: int = 10000,
    force: bool = False,
) -> tuple[Path, Path]:
    """Extract city metadata (with muni_area_km2 & built_area_km2) and adjusted street lengths."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    code = country_cfg["code"]
    lang_tags = [tag for tag, _ in resolve_country_lang_tags(country_cfg)]
    for lg in lang_tags:
        if not _LANG_TAG_RE.match(lg):
            raise ValueError(f"Invalid language tag {lg!r} for {code}")

    cities_pq = cities_cache_path(code, release)
    streets_pq = streets_cache_path(code, release)
    pairs_pq: Path | None = lang_pairs_cache_path(code, release) if len(lang_tags) >= 2 else None
    if not force and cities_pq.exists() and streets_pq.exists() and (pairs_pq is None or pairs_pq.exists()):
        print(f"[{code}] Using cached v6 Overture Parquet files", flush=True)
        return cities_pq, streets_pq

    area_mode = country_cfg.get("area_mode", "locality")
    overture_country = country_cfg.get("overture_country", code)
    req_subtypes = (
        {"country", "dependency", "locality"}
        if area_mode == "country_polygon"
        else {"locality", "localadmin", "county", "region"}
    )
    local_divs = local_division_cache_paths(release, overture_country, required_subtypes=req_subtypes)
    div_src = local_divs[0].as_posix() if local_divs else None
    area_src = local_divs[1].as_posix() if local_divs else None

    con = _connect()
    t0 = time.time()
    src_note = "local cache" if local_divs else "S3"
    print(f"[{code}] Extracting divisions + municipal area (mode={area_mode}, pop>={min_population}, src={src_note})...", flush=True)
    con.execute(_build_cities_sql(country_cfg, release=release, min_population=min_population, div_url=div_src, area_url=area_src))

    n_cities = con.execute("SELECT COUNT(*) FROM cities_geom").fetchone()[0]
    print(f"[{code}] Found {n_cities} cities with polygons in {time.time() - t0:.1f}s", flush=True)

    t1 = time.time()
    print(f"[{code}] Extracting urban roads (dual-carriageway adjusted) + 250m active built-up grid...", flush=True)

    joined_lang_cols = "".join(f"\n               r.name_{lg}," for lg in lang_tags)
    lang_schema_cols = "".join(f", name_{lg} VARCHAR" for lg in lang_tags)
    road_bboxes = country_cfg.get("road_bboxes") or [country_cfg["bbox"]]

    city_bb_rows = con.execute(
        "SELECT bbox.xmin, bbox.ymin, bbox.xmax, bbox.ymax FROM cities_geom"
    ).fetchall()
    city_bboxes = [
        (float(r[0]), float(r[1]), float(r[2]), float(r[3]))
        for r in city_bb_rows
        if all(v is not None for v in r)
    ]
    local_seg_paths = fetch_segments_for_cities(
        release,
        city_bboxes,
        road_bboxes,
        label=code,
    )
    seg_source: str | list[str] = [p.as_posix() for p in local_seg_paths] if local_seg_paths else []

    con.execute("CREATE SEQUENCE seg_seq")
    con.execute(
        f"""
        CREATE TEMP TABLE joined_roads (
            seg_id BIGINT,
            city_id VARCHAR,
            street_name VARCHAR{lang_schema_cols},
            adj_len_m DOUBLE,
            gx BIGINT,
            gy BIGINT,
            mid_lon DOUBLE,
            mid_lat DOUBLE,
            city_lat DOUBLE
        )
        """
    )

    if seg_source:
        band_starts = {b[0] for b in road_bboxes}
        for bi, (bx1, by1, bx2, by2) in enumerate(road_bboxes):
            lon_op = "<" if (len(road_bboxes) > 1 and bx2 in band_starts and bx2 != bx1) else "<="
            mid_filter = (
                f"(s.bbox.xmin + s.bbox.xmax) / 2.0 >= {bx1} "
                f"AND (s.bbox.xmin + s.bbox.xmax) / 2.0 {lon_op} {bx2} "
                f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 >= {by1} "
                f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 <= {by2}"
            )
            band_sql = _road_band_select(
                seg_source,
                bx1,
                by1,
                bx2,
                by2,
                mid_lon_filter=mid_filter,
                pad=0.1 if len(road_bboxes) > 1 else 0.0,
                lang_tags=lang_tags or None,
            )
            tb = time.time()
            con.execute(
                f"""
                INSERT INTO joined_roads
                WITH band_cities AS (
                    SELECT * FROM cities_geom
                    WHERE bbox.xmax >= {bx1 - 0.1} AND bbox.xmin <= {bx2 + 0.1}
                      AND bbox.ymax >= {by1 - 0.1} AND bbox.ymin <= {by2 + 0.1}
                ),
                roads AS (
{band_sql}
                )
                SELECT nextval('seg_seq') AS seg_id,
                       c.city_id,
                       r.street_name,{joined_lang_cols}
                       CASE
                         WHEN r.road_class IN ('primary', 'secondary', 'tertiary')
                          AND r.is_oneway
                         THEN ST_Length_Spheroid(r.geometry) * 0.5
                         ELSE ST_Length_Spheroid(r.geometry)
                       END AS adj_len_m,
                       CAST(FLOOR(r.mid_lon * 111320.0 * COS(RADIANS(c.lat)) / 250.0) AS BIGINT) AS gx,
                       CAST(FLOOR(r.mid_lat * 111320.0 / 250.0) AS BIGINT) AS gy,
                       r.mid_lon, r.mid_lat, c.lat AS city_lat
                FROM band_cities c
                JOIN roads r
                  ON ST_Within(r.pt, c.geom)
                """
            )
            if len(road_bboxes) > 1:
                print(f"[{code}]   Band {bi + 1}/{len(road_bboxes)} ({bx1}..{bx2}, {by1}..{by2}) done in {time.time() - tb:.1f}s", flush=True)

    # Urban-core scoping (#8): soft-grid core (active 250m cells + 500m
    # buffer), then building-core fallback for cities it would exclude.
    con.execute(_core_roads_sql("joined_roads"))
    n_seg_all, n_seg_grid = con.execute(
        "SELECT (SELECT COUNT(*) FROM joined_roads), "
        "(SELECT COUNT(*) FROM core_roads)").fetchone()
    core_stats = _apply_building_fallback(con, code, release, force=force)
    n_seg_core, n_cities_core = con.execute(
        "SELECT COUNT(*), COUNT(DISTINCT city_id) FROM core_roads").fetchone()
    core_stats.update({
        "code": code,
        "release": release,
        "cities_with_polygons": int(n_cities),
        "segments_all": int(n_seg_all),
        "segments_grid": int(n_seg_grid),
        "segments_final": int(n_seg_core),
        "cities_in_core": int(n_cities_core),
    })
    core_stats_path(code, release).write_text(
        json.dumps(core_stats), encoding="utf-8")
    print(
        f"[{code}] Urban-core filter: kept {n_seg_core:,}/{n_seg_all:,} segments "
        f"({(100.0 * n_seg_core / n_seg_all if n_seg_all else 0):.1f}%) "
        f"across {n_cities_core}/{n_cities} cities",
        flush=True,
    )

    # Save cities with BOTH muni_area_km2 and built_area_km2 (active 250m x 250m urban cells: >=2 streets OR >=300m road).
    # Built area is computed from ALL joined roads (unchanged from baseline);
    # vast_territory flags extreme non-municipal polygons (#8).
    con.execute(
        f"""
        COPY (
            WITH cells AS (
                SELECT city_id, gx, gy,
                       COUNT(DISTINCT street_name) AS cell_streets,
                       SUM(adj_len_m) AS cell_m
                FROM joined_roads
                GROUP BY city_id, gx, gy
            ),
            built AS (
                SELECT city_id,
                       ROUND(COUNT(*) FILTER (WHERE cell_streets >= 2 OR cell_m >= 300.0) * 0.0625, 2) AS raw_built_km2
                FROM cells
                GROUP BY city_id
            ),
            city_areas AS (
                SELECT c.city_id, c.name, c.local_name, c.region, c.population,
                       c.muni_area_km2,
                       ROUND(LEAST(c.muni_area_km2, GREATEST(0.06, COALESCE(b.raw_built_km2, 0.06))), 2) AS built_area_km2,
                       c.lat, c.lon
                FROM cities_geom c
                LEFT JOIN built b ON b.city_id = c.city_id
            )
            SELECT *,
                   (muni_area_km2 > {VAST_MUNI_AREA_KM2}
                    AND built_area_km2 / NULLIF(muni_area_km2, 0) * 100.0 < {VAST_BUILT_SHARE_PCT}) AS vast_territory
            FROM city_areas
        ) TO '{cities_pq.as_posix()}' (FORMAT PARQUET)
        """
    )

    # Save deduplicated (city_id, raw street_name, [lang_names...,] adj_len_m),
    # aggregated over the urban core only (#8).
    agg_lang_cols = "".join(
        f", ANY_VALUE(name_{lg}) FILTER (WHERE name_{lg} IS NOT NULL) AS name_{lg}"
        for lg in lang_tags
    )
    con.execute(
        f"""
        COPY (
            SELECT city_id, street_name{agg_lang_cols}, ROUND(SUM(adj_len_m), 1) AS len_m
            FROM core_roads
            GROUP BY city_id, street_name
        ) TO '{streets_pq.as_posix()}' (FORMAT PARQUET)
        """
    )

    n_pairs = con.execute(f"SELECT COUNT(*) FROM read_parquet('{streets_pq.as_posix()}')").fetchone()[0]
    print(f"[{code}] Extracted {n_pairs:,} adjusted (city, street, len_m) rows + built_area_km2 in {time.time() - t1:.1f}s", flush=True)

    if pairs_pq is not None:
        # Pairs are unification evidence, not streets: derive them from
        # every segment in the country bbox, not just core/city segments.
        # Bridging tuples often sit in municipalities excluded from the
        # city set (e.g. Molenstraat/Rue du Moulin in Brussels communes
        # with no recorded population); restricting to joined_roads
        # silently breaks those equivalences.
        t2 = time.time()
        lang_select = ", ".join(f"name_{lg}" for lg in lang_tags)
        tag_count_expr = " + ".join(
            f"(CASE WHEN name_{lg} IS NOT NULL THEN 1 ELSE 0 END)" for lg in lang_tags
        )
        band_selects = []
        if seg_source:
            band_starts = {b[0] for b in road_bboxes}
            for bx1, by1, bx2, by2 in road_bboxes:
                lon_op = ("<" if (len(road_bboxes) > 1 and bx2 in band_starts
                                  and bx2 != bx1) else "<=")
                mid_filter = (
                    f"(s.bbox.xmin + s.bbox.xmax) / 2.0 >= {bx1} "
                    f"AND (s.bbox.xmin + s.bbox.xmax) / 2.0 {lon_op} {bx2} "
                    f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 >= {by1} "
                    f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 <= {by2}")
                band_selects.append(_road_band_select(
                    seg_source, bx1, by1, bx2, by2,
                    mid_lon_filter=mid_filter,
                    pad=0.1 if len(road_bboxes) > 1 else 0.0,
                    lang_tags=lang_tags))
        inner = " UNION ALL ".join(
            f"SELECT street_name, {lang_select} FROM ({b})"
            for b in band_selects) or (
            f"SELECT NULL AS street_name, "
            + ", ".join(f"NULL AS name_{lg}" for lg in lang_tags)
            + " WHERE false")
        con.execute(
            f"""
            COPY (
                SELECT street_name, {lang_select}
                FROM ({inner})
                WHERE ({tag_count_expr}) >= 2
                GROUP BY street_name, {lang_select}
            ) TO '{pairs_pq.as_posix()}' (FORMAT PARQUET)
            """
        )
        n_multi = con.execute(f"SELECT COUNT(*) FROM read_parquet('{pairs_pq.as_posix()}')").fetchone()[0]
        print(f"[{code}] Derived {n_multi:,} distinct multilingual tuples ({','.join(lang_tags)}) from country segments in {time.time() - t2:.1f}s", flush=True)

    con.close()
    return cities_pq, streets_pq
