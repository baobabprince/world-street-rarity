#!/usr/bin/env python3
"""Pilot comparison of urban-core filters for issue #8 (local only).

Rebuilds the joined road segments for a country from the local Overture
cache (same join as extract_overture.extract_country), then applies several
core filters and scores each through the real build_data.process_country
pipeline by temporarily swapping the streets cache parquet:

  - none            no filter (published v1 behaviour)
  - grid            current pilot rule: active 250m cells + 500m buffer
  - grid_soft       >=2 segments/cell activity
  - dbscan_*        DBSCAN density clustering on segment endpoints;
                    a segment survives if both endpoints sit in a kept
                    cluster or its midpoint is within 250m of one
  - dbscan_bldg_*   DBSCAN on Overture building centroids defines the core;
                    a segment survives if its midpoint is within 250m of a
                    kept-cluster building (breaks the streets-filtering-
                    streets circularity)

DBSCAN is implemented here (weighted, grid-hashed) to avoid adding
scikit-learn/scipy as dependencies for a pilot.
"""
from __future__ import annotations

import json
import math
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from extract_overture import (  # noqa: E402
    CACHE_DIR,
    _build_cities_sql,
    _connect,
    _road_band_select,
    streets_cache_path,
)
from normalize import load_lang_rules, resolve_country_lang_tags  # noqa: E402
from urban_core import dbscan_labels  # noqa: E402,F401  (re-exported for tests)
from overture_fast import fetch_segments_for_cities, local_division_cache_paths  # noqa: E402

ROOT = SCRIPT_DIR.parent
RELEASE = "2026-11-18.0"


# --- weighted DBSCAN ---------------------------------------------------------

def _unique_points(xy: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compress duplicate coordinates; return (unique_xy, weights, inverse)."""
    uniq, inverse, counts = np.unique(
        np.round(xy, 1), axis=0, return_inverse=True, return_counts=True)
    return uniq, counts.astype(np.float64), inverse


def _near_any(points_xy: np.ndarray, targets_xy: np.ndarray, dist: float) -> np.ndarray:
    """True where a point lies within dist metres of any target point."""
    out = np.zeros(len(points_xy), dtype=bool)
    if len(targets_xy) == 0 or len(points_xy) == 0:
        return out
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    tcell = np.floor(targets_xy / dist).astype(np.int64)
    for i, (cx, cy) in enumerate(tcell):
        grid[(int(cx), int(cy))].append(i)
    pcell = np.floor(points_xy / dist).astype(np.int64)
    pgrid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for i, (cx, cy) in enumerate(pcell):
        pgrid[(int(cx), int(cy))].append(i)
    for (cx, cy), idxs in pgrid.items():
        cand: list[int] = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                cand.extend(grid.get((cx + dx, cy + dy), ()))
        if not cand:
            continue
        a = np.asarray(idxs)
        b = np.asarray(cand)
        d2 = np.sum((points_xy[a][:, None, :] - targets_xy[b][None, :, :]) ** 2,
                    axis=2)
        out[a] = np.min(d2, axis=1) <= dist * dist
    return out


# --- segment rebuild ---------------------------------------------------------

def joined_segments(country_cfg: dict) -> pd.DataFrame:
    """Rebuild joined_roads (with endpoints) from the local cache."""
    code = country_cfg["code"]
    cache = CACHE_DIR / f"pilot_joined_{code}_{RELEASE}.parquet"
    if cache.exists():
        return pd.read_parquet(cache)
    lang_tags = [t for t, _ in resolve_country_lang_tags(country_cfg)]
    area_mode = country_cfg.get("area_mode", "locality")
    overture_country = country_cfg.get("overture_country", code)
    req = ({"country", "dependency", "locality"} if area_mode == "country_polygon"
           else {"locality", "localadmin", "county", "region"})
    local_divs = local_division_cache_paths(RELEASE, overture_country, required_subtypes=req)
    assert local_divs, f"no local division cache for {code}"
    con = _connect()
    con.execute(_build_cities_sql(country_cfg, release=RELEASE, min_population=10000,
                                  div_url=local_divs[0].as_posix(),
                                  area_url=local_divs[1].as_posix()))
    city_bb = [(float(r[0]), float(r[1]), float(r[2]), float(r[3]))
               for r in con.execute(
                   "SELECT bbox.xmin, bbox.ymin, bbox.xmax, bbox.ymax FROM cities_geom").fetchall()
               if all(v is not None for v in r)]
    road_bboxes = country_cfg.get("road_bboxes") or [country_cfg["bbox"]]
    seg_paths = fetch_segments_for_cities(RELEASE, city_bb, road_bboxes, label=code)
    assert seg_paths, f"no cached segments for {code}"
    lang_cols = "".join(f"\n               r.name_{lg}," for lg in lang_tags)
    frames = []
    for bx1, by1, bx2, by2 in road_bboxes:
        band_sql = _road_band_select(
            [p.as_posix() for p in seg_paths], bx1, by1, bx2, by2,
            mid_lon_filter=(f"(s.bbox.xmin + s.bbox.xmax) / 2.0 >= {bx1} "
                            f"AND (s.bbox.xmin + s.bbox.xmax) / 2.0 <= {bx2} "
                            f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 >= {by1} "
                            f"AND (s.bbox.ymin + s.bbox.ymax) / 2.0 <= {by2}"),
            lang_tags=lang_tags or None)
        df = con.execute(f"""
            WITH roads AS ({band_sql})
            SELECT c.city_id, c.lat AS city_lat, c.lon AS city_lon,
                   r.street_name,{lang_cols}
                   CASE WHEN r.road_class IN ('primary','secondary','tertiary')
                             AND r.is_oneway
                        THEN ST_Length_Spheroid(r.geometry) * 0.5
                        ELSE ST_Length_Spheroid(r.geometry) END AS adj_len_m,
                   r.mid_lon, r.mid_lat,
                   ST_X(ST_StartPoint(r.geometry)) AS x1,
                   ST_Y(ST_StartPoint(r.geometry)) AS y1,
                   ST_X(ST_EndPoint(r.geometry)) AS x2,
                   ST_Y(ST_EndPoint(r.geometry)) AS y2,
                   CAST(FLOOR(r.mid_lon * 111320.0 * COS(RADIANS(c.lat)) / 250.0) AS BIGINT) AS gx,
                   CAST(FLOOR(r.mid_lat * 111320.0 / 250.0) AS BIGINT) AS gy
            FROM cities_geom c
            JOIN roads r ON ST_Within(r.pt, c.geom)
        """).fetchdf()
        frames.append(df)
    con.close()
    out = pd.concat(frames, ignore_index=True).drop_duplicates()
    out.to_parquet(cache)
    print(f"[{code}] joined segments: {len(out):,} across {out.city_id.nunique()} cities")
    return out


def _project(lon: np.ndarray, lat: np.ndarray, lat0: float) -> np.ndarray:
    return np.column_stack([lon * 111320.0 * math.cos(math.radians(lat0)),
                            lat * 111320.0])


# --- filters (return boolean keep-mask over segments) ------------------------

def grid_mask(df: pd.DataFrame, soft: bool = False) -> np.ndarray:
    keep = np.zeros(len(df), dtype=bool)
    for _, idx in df.groupby("city_id").groups.items():
        sub = df.loc[idx]
        cells = sub.groupby(["gx", "gy"]).agg(
            streets=("street_name", "nunique"), segs=("street_name", "size"))
        if soft:
            active = cells[cells.segs >= 2]
        else:
            active = cells[(cells.streets >= 2) | (cells.segs >= 3)]
        expanded = set()
        for gx, gy in active.index:
            for dx in range(-2, 3):
                for dy in range(-2, 3):
                    expanded.add((gx + dx, gy + dy))
        keep[df.index.get_indexer(idx)] = [
            (gx, gy) in expanded for gx, gy in zip(sub.gx, sub.gy)]
    return keep


def dbscan_mask(df: pd.DataFrame, eps: float, min_samples: int,
                multi: bool = False, buffer_m: float = 250.0,
                multi_min: float = 50.0, multi_frac: float = 0.02,
                keep_mode: str = "both") -> np.ndarray:
    keep = np.zeros(len(df), dtype=bool)
    pos = {idx: i for i, idx in enumerate(df.index)}
    for _, idx in df.groupby("city_id").groups.items():
        sub = df.loc[idx]
        lat0 = float(sub.city_lat.iloc[0])
        ends = np.vstack([_project(sub.x1.to_numpy(), sub.y1.to_numpy(), lat0),
                          _project(sub.x2.to_numpy(), sub.y2.to_numpy(), lat0)])
        uniq, weights, inverse = _unique_points(ends)
        labels = dbscan_labels(uniq, weights, eps, min_samples)
        if (labels >= 0).sum() == 0:
            continue
        sizes = np.bincount(labels[labels >= 0], weights=weights[labels >= 0])
        largest = int(np.argmax(sizes))
        if multi:
            kept_clusters = {c for c in range(len(sizes))
                             if sizes[c] >= max(multi_min, multi_frac * sizes[largest])}
        else:
            kept_clusters = {largest}
        in_core = np.isin(labels, list(kept_clusters))
        seg_in = in_core[inverse].reshape(2, len(sub))
        mid = _project(sub.mid_lon.to_numpy(), sub.mid_lat.to_numpy(), lat0)
        near = _near_any(mid, uniq[in_core], buffer_m)
        if keep_mode == "both":
            sel = (seg_in[0] & seg_in[1]) | near
        elif keep_mode == "either":
            sel = seg_in[0] | seg_in[1] | near
        elif keep_mode == "mid":
            sel = near
        else:
            raise ValueError(keep_mode)
        rows = np.array([pos[i] for i in idx])
        keep[rows] = sel
    return keep


# --- buildings core ----------------------------------------------------------

def building_centroids(country_cfg: dict, df: pd.DataFrame) -> pd.DataFrame:
    """Fetch Overture building bbox centroids near the joined segments.

    Only bbox columns are read, row groups pruned by per-city segment
    bounding boxes; centroids are assigned to a city when they fall in that
    city's segment bbox (expanded ~1km). Cached under .cache/.
    """
    code = country_cfg["code"]
    cache = CACHE_DIR / f"pilot_buildings_{code}_{RELEASE}.parquet"
    if cache.exists():
        return pd.read_parquet(cache)
    from concurrent.futures import ThreadPoolExecutor, as_completed

    from overture_fast import _fetch_json, _asset_href, _rg_bbox_stats, \
        get_parquet_meta, read_rg_columns_parallel

    stac_cache = CACHE_DIR / "pilot_buildings_stac.json"
    if stac_cache.exists():
        items = json.loads(stac_cache.read_text())
    else:
        col = _fetch_json(
            f"https://stac.overturemaps.org/{RELEASE}/buildings/building/collection.json")
        hrefs = [l["href"] for l in col["links"] if l.get("rel") == "item"]

        def _get(href: str) -> dict:
            it = _fetch_json(href)
            assets = it["assets"]
            return {"id": str(it["id"]), "bbox": [float(x) for x in it["bbox"]],
                    "aws_url": _asset_href(assets["aws"]),
                    "azure_url": _asset_href(assets["azure"]) if "azure" in assets
                    else _asset_href(assets["aws"])}

        with ThreadPoolExecutor(max_workers=16) as pool:
            items = list(pool.map(_get, hrefs))
        stac_cache.write_text(json.dumps(items))

    bb = df.groupby("city_id").agg(x1=("mid_lon", "min"), x2=("mid_lon", "max"),
                                    y1=("mid_lat", "min"), y2=("mid_lat", "max"))
    boxes = [(cid, r.x1 - 0.01, r.y1 - 0.01, r.x2 + 0.01, r.y2 + 0.01)
             for cid, r in bb.iterrows()]

    def overlaps(b, x1, y1, x2, y2):
        return not (b[2] < x1 or b[0] > x2 or b[3] < y1 or b[1] > y2)

    todo = []
    for it in items:
        if not any(overlaps(it["bbox"], b[1], b[2], b[3], b[4]) for b in boxes):
            continue
        size, meta, footer = get_parquet_meta(RELEASE, "building", it)
        cols = [meta.row_group(0).column(i).path_in_schema
                for i in range(meta.num_columns)]
        idx = {n: i for i, n in enumerate(cols)}
        for rg in range(meta.num_row_groups):
            b = _rg_bbox_stats(meta.row_group(rg), idx)
            if b and not any(overlaps(b, x[1], x[2], x[3], x[4]) for x in boxes):
                continue
            todo.append((it, size, meta, footer, rg))
    print(f"[{code}] buildings: {len(todo)} row groups to fetch", flush=True)

    frames = []
    downloaded = 0

    def _fetch(cand):
        it, size, meta, footer, rg = cand
        tbl, nbytes = read_rg_columns_parallel(
            it, size, meta, footer, rg,
            ["bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax"])
        b = tbl.column("bbox").combine_chunks()
        lon = ((b.field("xmin").to_numpy(zero_copy_only=False)
                + b.field("xmax").to_numpy(zero_copy_only=False)) / 2.0)
        lat = ((b.field("ymin").to_numpy(zero_copy_only=False)
                + b.field("ymax").to_numpy(zero_copy_only=False)) / 2.0)
        return lon, lat, nbytes

    with ThreadPoolExecutor(max_workers=8) as pool:
        for fut in as_completed([pool.submit(_fetch, c) for c in todo]):
            lon, lat, nbytes = fut.result()
            downloaded += nbytes
            frames.append(pd.DataFrame({"lon": lon, "lat": lat}))
    pts = pd.concat(frames, ignore_index=True)
    print(f"[{code}] buildings fetched: {len(pts):,} centroids, "
          f"{downloaded/1e6:.0f} MB bbox columns", flush=True)

    # Assign centroids to cities by true polygon containment (segment
    # bboxes of huge rural municipalities overlap neighbouring cities and
    # would inflate their building counts by orders of magnitude).
    area_mode = country_cfg.get("area_mode", "locality")
    overture_country = country_cfg.get("overture_country", code)
    req = ({"country", "dependency", "locality"} if area_mode == "country_polygon"
           else {"locality", "localadmin", "county", "region"})
    local_divs = local_division_cache_paths(RELEASE, overture_country,
                                            required_subtypes=req)
    assert local_divs, f"no local division cache for {code}"
    con = _connect()
    con.execute(_build_cities_sql(country_cfg, release=RELEASE,
                                  min_population=10000,
                                  div_url=local_divs[0].as_posix(),
                                  area_url=local_divs[1].as_posix()))
    con.register("bldg_pts", pts.drop_duplicates())
    out = con.execute("""
        SELECT c.city_id, p.lon, p.lat
        FROM cities_geom c
        JOIN bldg_pts p
          ON p.lon >= c.bbox.xmin AND p.lon <= c.bbox.xmax
         AND p.lat >= c.bbox.ymin AND p.lat <= c.bbox.ymax
         AND ST_Within(ST_Point(p.lon, p.lat), c.geom)
    """).fetchdf()
    con.close()
    out.to_parquet(cache)
    print(f"[{code}] buildings assigned: {len(out):,} across "
          f"{out.city_id.nunique()} cities", flush=True)
    return out


def building_core_points(df: pd.DataFrame, buildings: pd.DataFrame,
                         eps: float, min_samples: int,
                         multi_min: float = 100.0,
                         multi_frac: float = 0.01) -> dict:
    """Per-city kept-cluster building cells (50m grid, weighted DBSCAN)."""
    cores: dict = {}
    bldg_by_city = dict(tuple(buildings.groupby("city_id")))
    for cid, idx in df.groupby("city_id").groups.items():
        sub = df.loc[idx]
        b = bldg_by_city.get(cid)
        if b is None or len(b) == 0:
            continue
        lat0 = float(sub.city_lat.iloc[0])
        xy = _project(b.lon.to_numpy(), b.lat.to_numpy(), lat0)
        cells = np.floor(xy / 50.0) * 50.0 + 25.0
        uniq, weights, _ = _unique_points(cells)
        labels = dbscan_labels(uniq, weights, eps, min_samples)
        if (labels >= 0).sum() == 0:
            continue
        sizes = np.bincount(labels[labels >= 0], weights=weights[labels >= 0])
        largest = sizes.max()
        kept = {c for c in range(len(sizes))
                if sizes[c] >= max(multi_min, multi_frac * largest)}
        cores[cid] = (lat0, uniq[np.isin(labels, list(kept))])
    return cores


def dbscan_building_mask(df: pd.DataFrame, buildings: pd.DataFrame,
                         eps: float, min_samples: int,
                         buffer_m: float = 250.0,
                         cores: dict | None = None) -> np.ndarray:
    """Core = DBSCAN clusters of building centroids (50m cells, weighted).

    A segment survives when its midpoint is within buffer_m of a kept
    cluster's building cells.
    """
    if cores is None:
        cores = building_core_points(df, buildings, eps, min_samples)
    keep = np.zeros(len(df), dtype=bool)
    pos = {idx: i for i, idx in enumerate(df.index)}
    for cid, idx in df.groupby("city_id").groups.items():
        if cid not in cores:
            continue
        lat0, targets = cores[cid]
        sub = df.loc[idx]
        mid = _project(sub.mid_lon.to_numpy(), sub.mid_lat.to_numpy(), lat0)
        rows = np.array([pos[i] for i in idx])
        keep[rows] = _near_any(mid, targets, buffer_m)
    return keep


# --- weighted grid+buildings cores -------------------------------------------
#
# Continuous weighting of the soft grid rule with building density, instead
# of the binary AND/OR hybrid measured earlier. Each 250m cell gets
#   score = w * street_activity + (1 - w) * building_density
# with both terms capped at 1 (street_activity: segments/3, building
# density: buildings/50 per cell — the pilot countries' median occupied
# cell holds ~50-70 buildings, IL ~27). A cell is active when its score
# reaches the threshold; the usual 500m (2-cell) buffer applies.

def _building_cell_counts(df: pd.DataFrame,
                          buildings: pd.DataFrame) -> pd.Series:
    """Building counts per (city_id, gx, gy) on the segments' 250m grid."""
    lat = df.groupby("city_id").city_lat.first()
    b = buildings.copy()
    b["lat0"] = b.city_id.map(lat)
    b = b.dropna(subset=["lat0"])
    b["gx"] = np.floor(b.lon * 111320.0
                       * np.cos(np.radians(b.lat0)) / 250.0).astype("int64")
    b["gy"] = np.floor(b.lat * 111320.0 / 250.0).astype("int64")
    return b.groupby(["city_id", "gx", "gy"]).size().rename("bldg")


def _cell_active_mask(df: pd.DataFrame, active_cells: pd.DataFrame) -> np.ndarray:
    """Keep segments whose cell is within the 500m buffer of an active cell.

    active_cells: frame indexed by (city_id, gx, gy) with an `active` bool.
    """
    keep = np.zeros(len(df), dtype=bool)
    pos = {idx: i for i, idx in enumerate(df.index)}
    active_by_city: dict = {}
    for (cid, gx, gy), on in active_cells["active"].items():
        if on:
            active_by_city.setdefault(cid, set()).add((gx, gy))
    for cid, idx in df.groupby("city_id").groups.items():
        cells = active_by_city.get(cid)
        if not cells:
            continue
        expanded = set()
        for gx, gy in cells:
            for dx in range(-2, 3):
                for dy in range(-2, 3):
                    expanded.add((gx + dx, gy + dy))
        sub = df.loc[idx]
        rows = np.array([pos[i] for i in idx])
        keep[rows] = [(gx, gy) in expanded for gx, gy in zip(sub.gx, sub.gy)]
    return keep


def _cells_frame(df: pd.DataFrame, buildings: pd.DataFrame) -> pd.DataFrame:
    cells = df.groupby(["city_id", "gx", "gy"]).agg(
        segs=("street_name", "size"), names=("street_name", "nunique"))
    cells = cells.join(_building_cell_counts(df, buildings)).fillna({"bldg": 0})
    return cells


def weighted_mask(df: pd.DataFrame, buildings: pd.DataFrame, w_street: float,
                  thresh: float, seg_scale: float = 3.0,
                  bldg_scale: float = 50.0,
                  cells: pd.DataFrame | None = None) -> np.ndarray:
    cells = _cells_frame(df, buildings) if cells is None else cells.copy()
    street_act = np.minimum(cells.segs / seg_scale, 1.0)
    bldg_den = np.minimum(cells.bldg / bldg_scale, 1.0)
    cells["active"] = (w_street * street_act
                       + (1.0 - w_street) * bldg_den) >= thresh
    return _cell_active_mask(df, cells)


def rescue_mask(df: pd.DataFrame, buildings: pd.DataFrame,
                bldg_min: float,
                cells: pd.DataFrame | None = None) -> np.ndarray:
    """Soft grid, plus single-segment cells validated by building density."""
    cells = _cells_frame(df, buildings) if cells is None else cells.copy()
    cells["active"] = (cells.segs >= 2) | ((cells.segs >= 1)
                                           & (cells.bldg >= bldg_min))
    return _cell_active_mask(df, cells)


def validate_mask(df: pd.DataFrame, buildings: pd.DataFrame,
                  cells: pd.DataFrame | None = None) -> np.ndarray:
    """Buildings validate borderline cells only: >=3 segs always active,
    2-seg cells need >=10 buildings, 1-seg cells need >=40."""
    cells = _cells_frame(df, buildings) if cells is None else cells.copy()
    cells["active"] = ((cells.segs >= 3)
                       | ((cells.segs == 2) & (cells.bldg >= 10))
                       | ((cells.segs == 1) & (cells.bldg >= 40)))
    return _cell_active_mask(df, cells)


def fallback_mask(df: pd.DataFrame, grid_keep: np.ndarray,
                  bldg_keep: np.ndarray, min_names: int = 20) -> np.ndarray:
    """Per-city adaptive weighting: soft grid normally, but a city that
    would fall below the inclusion street count under the grid falls back
    to the building core (retention where the grid is too strict, strong
    filtering everywhere else)."""
    keep = grid_keep.copy()
    pos = {idx: i for i, idx in enumerate(df.index)}
    for _, idx in df.groupby("city_id").groups.items():
        rows = np.array([pos[i] for i in idx])
        sub = df.loc[idx]
        if sub.loc[grid_keep[rows], "street_name"].nunique() < min_names:
            keep[rows] = bldg_keep[rows]
    return keep


def run_weighted() -> None:
    cfg = json.loads((ROOT / "config" / "countries.json").read_text())
    by_code = {c["code"]: c for c in cfg["countries"]}
    results: dict[str, dict[str, dict]] = {}
    if (CACHE_DIR / "pilot_core_compare.json").exists():
        results = json.loads((CACHE_DIR / "pilot_core_compare.json").read_text())
    for code in ["BO", "HN", "NI", "IL"]:
        ccfg = dict(by_code[code])
        ccfg.pop("absorb_hebrew_majority_from", None)
        df = joined_segments(ccfg)
        bldg = building_centroids(ccfg, df)
        lang_tags = [t for t, _ in resolve_country_lang_tags(ccfg)]
        results.setdefault(code, {})
        grid_soft = grid_mask(df, soft=True)
        import pickle
        core_cache = CACHE_DIR / f"pilot_bldg_cores_{code}_{RELEASE}.pkl"
        if core_cache.exists():
            cores20, cores100 = pickle.loads(core_cache.read_bytes())
        else:
            cores20 = building_core_points(df, bldg, 300, 20)
            cores100 = building_core_points(df, bldg, 300, 100)
            core_cache.write_bytes(pickle.dumps((cores20, cores100)))
        bldg_core = dbscan_building_mask(df, bldg, 300, 20, buffer_m=250,
                                         cores=cores20)
        bldg_core100 = dbscan_building_mask(df, bldg, 300, 100, buffer_m=250,
                                            cores=cores100)
        cells = _cells_frame(df, bldg)
        variants: list[tuple[str, np.ndarray]] = []
        for w in (0.3, 0.5, 0.7):
            for t in (0.34, 0.5):
                variants.append((f"weighted_w{int(w*100)}_t{int(t*100)}",
                                 weighted_mask(df, bldg, w, t, cells=cells)))
        for bmin in (10, 20, 40):
            variants.append((f"rescue_b{bmin}", rescue_mask(df, bldg, bmin, cells=cells)))
        variants += [
            ("validate_borderline", validate_mask(df, bldg, cells=cells)),
            ("union_gridsoft_bldg", grid_soft | bldg_core),
            ("union_gridsoft_bldg100", grid_soft | bldg_core100),
            ("fallback_bldg", fallback_mask(df, grid_soft, bldg_core)),
            ("fallback_union", fallback_mask(df, grid_soft,
                                             grid_soft | bldg_core)),
            ("fallback_union30", fallback_mask(df, grid_soft,
                                               grid_soft | bldg_core,
                                               min_names=30)),
            ("fallback_union40", fallback_mask(df, grid_soft,
                                               grid_soft | bldg_core,
                                               min_names=40)),
        ]
        for name, keep in variants:
            t0 = time.time()
            pct = 100.0 * keep.mean()
            if code == "IL":
                results[code][name] = {"seg_kept_pct": round(float(pct), 1)}
            else:
                results[code][name] = score(
                    ccfg, aggregate(df, keep, lang_tags), pct)
            print(code, name, results[code][name],
                  f"({time.time()-t0:.0f}s)", flush=True)
    out = CACHE_DIR / "pilot_core_compare.json"
    out.write_text(json.dumps(results, indent=1))
    print("wrote", out)


# --- scoring through the real pipeline ---------------------------------------

def aggregate(df: pd.DataFrame, keep: np.ndarray, lang_tags: list[str]) -> pd.DataFrame:
    sub = df[keep]
    agg: dict[str, tuple[str, str]] = {"len_m": ("adj_len_m", "sum")}
    for lg in lang_tags:
        agg[f"name_{lg}"] = (f"name_{lg}", "first")
    out = sub.groupby(["city_id", "street_name"], as_index=False).agg(**agg)
    out["len_m"] = out["len_m"].round(1)
    cols = ["city_id", "street_name"] + [f"name_{lg}" for lg in lang_tags] + ["len_m"]
    return out[cols]


def score(country_cfg: dict, streets: pd.DataFrame, seg_kept_pct: float) -> dict:
    from build_data import process_country
    code = country_cfg["code"]
    pq = streets_cache_path(code, RELEASE)
    backup = pq.read_bytes() if pq.exists() else None
    try:
        streets.to_parquet(pq)
        cs, cities_out, _, _ = process_country(
            country_cfg, release=RELEASE, min_population=10000, min_streets=20,
            lang_rules=load_lang_rules())
    finally:
        if backup is None:
            pq.unlink(missing_ok=True)
        else:
            pq.write_bytes(backup)
    return {
        "cities": cs["cities_count"],
        "median_street_m": cs["median_street_m"],
        "mean_street_m": cs["mean_street_m"],
        "median_rarity": cs["median_rarity_sqrt"],
        "city_streets": int(sum(c["streets"] for c in cities_out)),
        "seg_kept_pct": round(seg_kept_pct, 1),
    }


def main() -> None:
    cfg = json.loads((ROOT / "config" / "countries.json").read_text())
    by_code = {c["code"]: c for c in cfg["countries"]}
    variants: list[tuple[str, object]] = [
        ("none", lambda df: np.ones(len(df), dtype=bool)),
        ("grid", lambda df: grid_mask(df)),
        ("grid_soft", lambda df: grid_mask(df, soft=True)),
        ("dbscan_e200_m5", lambda df: dbscan_mask(df, 200, 5)),
        ("dbscan_e300_m5", lambda df: dbscan_mask(df, 300, 5)),
        ("dbscan_e300_m5_multi", lambda df: dbscan_mask(df, 300, 5, multi=True)),
        ("dbscan_e300_m10", lambda df: dbscan_mask(df, 300, 10)),
        ("dbscan_e500_m5", lambda df: dbscan_mask(df, 500, 5)),
        ("dbscan_e500_m10_multi", lambda df: dbscan_mask(df, 500, 10, multi=True)),
        ("dbscan_e500_m3_multilow", lambda df: dbscan_mask(
            df, 500, 3, multi=True, multi_min=10, multi_frac=0.005)),
        ("dbscan_e500_m3_multilow_mid500", lambda df: dbscan_mask(
            df, 500, 3, multi=True, multi_min=10, multi_frac=0.005,
            keep_mode="mid", buffer_m=500)),
        ("dbscan_e300_m3_multilow_mid500", lambda df: dbscan_mask(
            df, 300, 3, multi=True, multi_min=10, multi_frac=0.005,
            keep_mode="mid", buffer_m=500)),
    ]
    only = sys.argv[1] if len(sys.argv) > 1 else ""
    if only:
        variants = [v for v in variants if only in v[0]]
    results: dict[str, dict[str, dict]] = {}
    if (CACHE_DIR / "pilot_core_compare.json").exists():
        results = json.loads((CACHE_DIR / "pilot_core_compare.json").read_text())
    for code in ["BO", "HN", "NI", "IL"]:
        ccfg = dict(by_code[code])
        ccfg.pop("absorb_hebrew_majority_from", None)  # IL sanity only
        df = joined_segments(ccfg)
        lang_tags = [t for t, _ in resolve_country_lang_tags(ccfg)]
        results.setdefault(code, {})
        if not only or any(s in only for s in ("bldg", "m100", "hybrid")):
            bldg = building_centroids(ccfg, df)
            cores_cache: dict = {}
            for name, eps, ms, buf in [
                    ("dbscan_bldg_e300_m20", 300, 20, 250),
                    ("dbscan_bldg_e300_m20_buf500", 300, 20, 500),
                    ("dbscan_bldg_e500_m20_buf500", 500, 20, 500),
                    ("dbscan_bldg_e200_m10", 200, 10, 250),
                    ("dbscan_bldg_e300_m100", 300, 100, 250),
                    ("hybrid_gridsoft_and_bldg", 300, 20, 250)]:
                if only and only not in name:
                    continue
                t0 = time.time()
                if (eps, ms) not in cores_cache:
                    cores_cache[(eps, ms)] = building_core_points(df, bldg, eps, ms)
                keep = dbscan_building_mask(
                    df, bldg, eps, ms, buffer_m=buf,
                    cores=cores_cache[(eps, ms)])
                if name.startswith("hybrid"):
                    keep = keep & grid_mask(df, soft=True)
                pct = 100.0 * keep.mean()
                if code == "IL":
                    results[code][name] = {"seg_kept_pct": round(float(pct), 1)}
                else:
                    results[code][name] = score(
                        ccfg, aggregate(df, keep, lang_tags), pct)
                print(code, name, results[code][name],
                      f"({time.time()-t0:.0f}s)", flush=True)
        for name, fn in variants:
            t0 = time.time()
            keep = fn(df)
            pct = 100.0 * keep.mean()
            if code == "IL":
                results[code][name] = {"seg_kept_pct": round(pct, 1)}
            else:
                results[code][name] = score(ccfg, aggregate(df, keep, lang_tags), pct)
            print(code, name, results[code][name], f"({time.time()-t0:.0f}s)", flush=True)
    out = CACHE_DIR / "pilot_core_compare.json"
    out.write_text(json.dumps(results, indent=1))
    print("wrote", out)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "weighted":
        run_weighted()
    else:
        main()
