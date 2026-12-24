#!/usr/bin/env python3
"""Regenerate lang-pairs caches from all country segments.

Pairs are unification evidence, not streets: bridging tuples often sit
in municipalities excluded from the city set (e.g. Molenstraat/Rue du
Moulin in Brussels communes with no recorded population), so deriving
them from core_roads or joined_roads silently breaks equivalences
(BE molen 163 -> 97 cities). Derive from every segment in the country
bbox, matching extract_overture. Regenerates only the pairs parquet
per multilingual country from the warm segment cache; streets/cities
caches are untouched.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

ROOT = SCRIPT_DIR.parent


def regen_one(args: tuple[dict, str, int]) -> tuple[str, int, float]:
    cfg, release, min_pop = args
    code = cfg["code"]
    t0 = time.time()
    from extract_overture import (
        _connect,
        _road_band_select,
        lang_pairs_cache_path,
        resolve_country_lang_tags,
    )
    from overture_fast import fetch_segments_for_cities

    lang_tags = [tag for tag, _ in resolve_country_lang_tags(cfg)]
    con = _connect()
    road_bboxes = cfg.get("road_bboxes") or [cfg["bbox"]]
    seg_paths = fetch_segments_for_cities(
        release, [tuple(cfg["bbox"])], road_bboxes, label=code)
    seg_source = [p.as_posix() for p in seg_paths]

    lang_select = ", ".join(f"name_{lg}" for lg in lang_tags)
    tag_count = " + ".join(
        f"(CASE WHEN name_{lg} IS NOT NULL THEN 1 ELSE 0 END)"
        for lg in lang_tags)
    pairs_pq = lang_pairs_cache_path(code, release)
    tmp_pq = pairs_pq.with_suffix(".tmp.parquet")

    con.execute(
        "CREATE TEMP TABLE pairs_acc (street_name VARCHAR, "
        + ", ".join(f"name_{lg} VARCHAR" for lg in lang_tags) + ")")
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
            band_sql = _road_band_select(
                seg_source, bx1, by1, bx2, by2,
                mid_lon_filter=mid_filter,
                pad=0.1 if len(road_bboxes) > 1 else 0.0,
                lang_tags=lang_tags)
            con.execute(f"""
                INSERT INTO pairs_acc
                SELECT DISTINCT street_name, {lang_select}
                FROM ({band_sql})
                WHERE ({tag_count}) >= 2
            """)
    con.execute(f"""
        COPY (SELECT street_name, {lang_select} FROM pairs_acc
              GROUP BY street_name, {lang_select})
        TO '{tmp_pq.as_posix()}' (FORMAT PARQUET)""")
    n = con.execute(
        f"SELECT COUNT(*) FROM read_parquet('{tmp_pq.as_posix()}')"
    ).fetchone()[0]
    con.close()
    tmp_pq.replace(pairs_pq)
    return code, int(n), round(time.time() - t0, 1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--countries", default="")
    parser.add_argument("--workers", type=int, default=2)
    args = parser.parse_args()
    cfg = json.loads((ROOT / "config" / "countries.json").read_text())
    release = cfg["overture_release"]
    min_pop = cfg["defaults"]["min_population"]
    selected = {c.strip().upper() for c in args.countries.split(",") if c.strip()}
    from extract_overture import resolve_country_lang_tags
    jobs = [(c, release, int(c.get("min_population", min_pop)))
            for c in cfg["countries"]
            if len(resolve_country_lang_tags(c)) >= 2
            and (not selected or c["code"] in selected)]
    print(f"{len(jobs)} multilingual countries", flush=True)
    done = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(regen_one, j) for j in jobs]
        for fut in as_completed(futs):
            code, n, secs = fut.result()
            done += 1
            print(f"[{done}/{len(jobs)}] {code}: {n:,} tuples in {secs}s",
                  flush=True)


if __name__ == "__main__":
    main()
