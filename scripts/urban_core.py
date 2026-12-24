#!/usr/bin/env python3
"""Urban-core density clustering for the geometry fix (#8).

Production version of the pilot in ``pilot_core_compare.py``: the soft
250m grid rule does the filtering, and cities that would fall below the
inclusion street count under the grid fall back to a DBSCAN core of
Overture building centroids (fallback_union in the pilot report,
docs/geometry-fix-pilot.md).

DBSCAN is implemented here (weighted, grid-hashed) to avoid adding
scikit-learn/scipy as dependencies.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np
import pandas as pd

# Building-core DBSCAN parameters measured in the pilot.
BUILDING_EPS_M = 300.0
BUILDING_MIN_SAMPLES = 20
BUILDING_BUFFER_M = 250.0
BUILDING_CELL_M = 50.0
# A city falls back when the soft grid leaves it fewer distinct street
# names than the inclusion threshold (min_streets=20).
FALLBACK_MIN_NAMES = 20


def dbscan_labels(xy: np.ndarray, weights: np.ndarray, eps: float,
                  min_samples: int) -> np.ndarray:
    """DBSCAN labels (-1 = noise) for points xy (metres) with multiplicities.

    A point is core when the total weight within eps (including itself)
    reaches min_samples. Clusters are connected components of core points;
    non-core points within eps of a core point join its cluster (border).
    """
    n = len(xy)
    labels = np.full(n, -1, dtype=np.int64)
    if n == 0:
        return labels
    cell = np.floor(xy / eps).astype(np.int64)
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    for i, (cx, cy) in enumerate(cell):
        grid[(int(cx), int(cy))].append(i)

    # Neighbour lists via adjacent-cell pair blocks (vectorised per block,
    # so dense building grids stay fast).
    nbrs: list[list[int]] = [[] for _ in range(n)]
    eps2 = eps * eps
    for (cx, cy), idxs in grid.items():
        a = np.asarray(idxs)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                other = grid.get((cx + dx, cy + dy))
                if not other:
                    continue
                b = np.asarray(other)
                d2 = np.sum((xy[a][:, None, :] - xy[b][None, :, :]) ** 2, axis=2)
                hit_i, hit_j = np.nonzero(d2 <= eps2)
                for i, j in zip(a[hit_i].tolist(), b[hit_j].tolist()):
                    nbrs[i].append(j)
    core = np.array([weights[nb].sum() >= min_samples for nb in nbrs])

    parent = list(range(n))

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for i in range(n):
        if not core[i]:
            continue
        for j in nbrs[i]:
            if core[j]:
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[ri] = rj

    roots: dict[int, int] = {}
    for i in range(n):
        if core[i]:
            r = find(i)
            if r not in roots:
                roots[r] = len(roots)
            labels[i] = roots[r]
    for i in range(n):
        if labels[i] < 0:
            for j in nbrs[i]:
                if core[j]:
                    labels[i] = labels[j]
                    break
    return labels


def _unique_points(xy: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compress duplicate coordinates; return (unique_xy, weights, inverse)."""
    uniq, inverse, counts = np.unique(
        np.round(xy, 1), axis=0, return_inverse=True, return_counts=True)
    return uniq, counts.astype(np.float64), inverse


def near_any(points_xy: np.ndarray, targets_xy: np.ndarray,
             dist: float) -> np.ndarray:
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


def project(lon: np.ndarray, lat: np.ndarray, lat0: float) -> np.ndarray:
    return np.column_stack([lon * 111320.0 * math.cos(math.radians(lat0)),
                            lat * 111320.0])


def building_core_points(segments: pd.DataFrame, buildings: pd.DataFrame,
                         eps: float = BUILDING_EPS_M,
                         min_samples: int = BUILDING_MIN_SAMPLES,
                         multi_min: float = 100.0,
                         multi_frac: float = 0.01) -> dict:
    """Per-city kept-cluster building cells (50m grid, weighted DBSCAN).

    ``segments`` needs city_id/city_lat; ``buildings`` needs
    city_id/lon/lat (centroids already assigned to a city polygon).
    Returns {city_id: (lat0, kept cell centres in projected metres)}.
    Cities with no buildings or no dense cluster are absent.
    """
    cores: dict = {}
    if buildings.empty:
        return cores
    bldg_by_city = dict(tuple(buildings.groupby("city_id")))
    for cid, idx in segments.groupby("city_id").groups.items():
        sub = segments.loc[idx]
        b = bldg_by_city.get(cid)
        if b is None or len(b) == 0:
            continue
        lat0 = float(sub.city_lat.iloc[0])
        xy = project(b.lon.to_numpy(), b.lat.to_numpy(), lat0)
        cells = np.floor(xy / BUILDING_CELL_M) * BUILDING_CELL_M + BUILDING_CELL_M / 2
        uniq, weights, inverse = _unique_points(cells)
        if "weight" in b.columns:
            weights = np.bincount(
                inverse, weights=b.weight.to_numpy(dtype=np.float64),
                minlength=len(uniq))
        labels = dbscan_labels(uniq, weights, eps, min_samples)
        if (labels >= 0).sum() == 0:
            continue
        sizes = np.bincount(labels[labels >= 0], weights=weights[labels >= 0])
        largest = sizes.max()
        kept = {c for c in range(len(sizes))
                if sizes[c] >= max(multi_min, multi_frac * largest)}
        cores[cid] = (lat0, uniq[np.isin(labels, list(kept))])
    return cores


def building_core_mask(segments: pd.DataFrame, buildings: pd.DataFrame,
                       eps: float = BUILDING_EPS_M,
                       min_samples: int = BUILDING_MIN_SAMPLES,
                       buffer_m: float = BUILDING_BUFFER_M,
                       cores: dict | None = None) -> np.ndarray:
    """Keep segments whose midpoint is within buffer_m of a kept building
    cluster cell. ``segments`` needs city_id/city_lat/mid_lon/mid_lat."""
    if cores is None:
        cores = building_core_points(segments, buildings, eps, min_samples)
    keep = np.zeros(len(segments), dtype=bool)
    pos = {idx: i for i, idx in enumerate(segments.index)}
    for cid, idx in segments.groupby("city_id").groups.items():
        if cid not in cores:
            continue
        lat0, targets = cores[cid]
        sub = segments.loc[idx]
        mid = project(sub.mid_lon.to_numpy(), sub.mid_lat.to_numpy(), lat0)
        rows = np.array([pos[i] for i in idx])
        keep[rows] = near_any(mid, targets, buffer_m)
    return keep


def fallback_union_mask(segments: pd.DataFrame, grid_keep: np.ndarray,
                        building_keep: np.ndarray,
                        min_names: int = FALLBACK_MIN_NAMES) -> np.ndarray:
    """Soft grid normally; a city left with fewer than ``min_names``
    distinct street names under the grid falls back to grid ∪ building
    core (pilot fallback_union)."""
    keep = grid_keep.copy()
    pos = {idx: i for i, idx in enumerate(segments.index)}
    for _, idx in segments.groupby("city_id").groups.items():
        rows = np.array([pos[i] for i in idx])
        sub = segments.loc[idx]
        if sub.loc[grid_keep[rows], "street_name"].nunique() < min_names:
            keep[rows] = grid_keep[rows] | building_keep[rows]
    return keep
