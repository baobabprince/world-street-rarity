#!/usr/bin/env python3
"""Extract city boundaries (municipal area + 250m active built-up urban area) and
dual-carriageway-corrected street lengths from Overture Maps via DuckDB."""
from __future__ import annotations

import os
import re
import sys
import time
from pathlib import Path
from typing import Any

import duckdb

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from normalize import resolve_country_lang_tags  # noqa: E402
from overture_fast import fetch_segments_for_cities, local_division_cache_paths  # noqa: E402

ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"
_LANG_TAG_RE = re.compile(r"^[a-z]{2,3}$")


def lang_pairs_cache_path(code: str, release: str) -> Path:
    """Return the Parquet cache path for per-language name pairs."""
    return CACHE_DIR / f"{code}_{release}_lang_pairs_v4.parquet"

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
    threads = min(16, max(4, os.cpu_count() or 4))
    con.execute(
        "INSTALL spatial; LOAD spatial; "
        "INSTALL httpfs; LOAD httpfs; "
        "SET s3_region='us-west-2'; "
        "SET geometry_always_xy = true; "
        f"SET threads = {threads};"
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
    div_bbox_filter = (
        f"AND d.bbox.xmin >= {px1} AND d.bbox.xmax <= {px2}\n"
        f"                  AND d.bbox.ymin >= {py1} AND d.bbox.ymax <= {py2}"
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
        f"AND a.bbox.xmin >= {px1} AND a.bbox.xmax <= {px2}\n"
        f"             AND a.bbox.ymin >= {py1} AND a.bbox.ymax <= {py2}"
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
                          AND l2.bbox.xmin >= {px1} AND l2.bbox.xmax <= {px2}
                          AND l2.bbox.ymin >= {py1} AND l2.bbox.ymax <= {py2}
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

    cities_pq = CACHE_DIR / f"{code}_{release}_cities_v3.parquet"
    streets_pq = CACHE_DIR / f"{code}_{release}_streets_v4.parquet"
    pairs_pq: Path | None = lang_pairs_cache_path(code, release) if len(lang_tags) >= 2 else None
    if not force and cities_pq.exists() and streets_pq.exists() and (pairs_pq is None or pairs_pq.exists()):
        print(f"[{code}] Using cached v4 Overture Parquet files", flush=True)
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

    con.execute(
        f"""
        CREATE TEMP TABLE joined_roads (
            city_id VARCHAR,
            street_name VARCHAR{lang_schema_cols},
            adj_len_m DOUBLE,
            gx BIGINT,
            gy BIGINT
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
                SELECT c.city_id,
                       r.street_name,{joined_lang_cols}
                       CASE
                         WHEN r.road_class IN ('primary', 'secondary', 'tertiary')
                          AND r.is_oneway
                         THEN ST_Length_Spheroid(r.geometry) * 0.5
                         ELSE ST_Length_Spheroid(r.geometry)
                       END AS adj_len_m,
                       CAST(FLOOR(r.mid_lon * 111320.0 * COS(RADIANS(c.lat)) / 250.0) AS BIGINT) AS gx,
                       CAST(FLOOR(r.mid_lat * 111320.0 / 250.0) AS BIGINT) AS gy
                FROM band_cities c
                JOIN roads r
                  ON ST_Within(r.pt, c.geom)
                """
            )
            if len(road_bboxes) > 1:
                print(f"[{code}]   Band {bi + 1}/{len(road_bboxes)} ({bx1}..{bx2}, {by1}..{by2}) done in {time.time() - tb:.1f}s", flush=True)

    # Save cities with BOTH muni_area_km2 and built_area_km2 (active 250m x 250m urban cells: >=2 streets OR >=300m road)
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
            )
            SELECT c.city_id, c.name, c.local_name, c.region, c.population,
                   c.muni_area_km2,
                   ROUND(LEAST(c.muni_area_km2, GREATEST(0.06, COALESCE(b.raw_built_km2, 0.06))), 2) AS built_area_km2,
                   c.lat, c.lon
            FROM cities_geom c
            LEFT JOIN built b ON b.city_id = c.city_id
        ) TO '{cities_pq.as_posix()}' (FORMAT PARQUET)
        """
    )

    # Save deduplicated (city_id, raw street_name, [lang_names...,] adj_len_m)
    agg_lang_cols = "".join(
        f", ANY_VALUE(name_{lg}) FILTER (WHERE name_{lg} IS NOT NULL) AS name_{lg}"
        for lg in lang_tags
    )
    con.execute(
        f"""
        COPY (
            SELECT city_id, street_name{agg_lang_cols}, ROUND(SUM(adj_len_m), 1) AS len_m
            FROM joined_roads
            GROUP BY city_id, street_name
        ) TO '{streets_pq.as_posix()}' (FORMAT PARQUET)
        """
    )

    n_pairs = con.execute(f"SELECT COUNT(*) FROM read_parquet('{streets_pq.as_posix()}')").fetchone()[0]
    print(f"[{code}] Extracted {n_pairs:,} adjusted (city, street, len_m) rows + built_area_km2 in {time.time() - t1:.1f}s", flush=True)

    if pairs_pq is not None:
        t2 = time.time()
        lang_select = ", ".join(f"name_{lg}" for lg in lang_tags)
        tag_count_expr = " + ".join(
            f"(CASE WHEN name_{lg} IS NOT NULL THEN 1 ELSE 0 END)" for lg in lang_tags
        )
        con.execute(
            f"""
            COPY (
                SELECT street_name, {lang_select}
                FROM joined_roads
                WHERE ({tag_count_expr}) >= 2
                GROUP BY street_name, {lang_select}
            ) TO '{pairs_pq.as_posix()}' (FORMAT PARQUET)
            """
        )
        n_multi = con.execute(f"SELECT COUNT(*) FROM read_parquet('{pairs_pq.as_posix()}')").fetchone()[0]
        print(f"[{code}] Derived {n_multi:,} distinct multilingual tuples ({','.join(lang_tags)}) from joined_roads in {time.time() - t2:.1f}s", flush=True)

    con.close()
    return cities_pq, streets_pq
