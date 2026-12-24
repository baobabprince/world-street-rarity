#!/usr/bin/env python3
"""Expand the geometry fix (#8 fallback_union) to all configured countries.

Phase 1 builds shared regional division caches (one download pass per
region instead of per country). Phase 2 extracts every country with the
soft-grid + building-fallback pipeline (extract_overture.extract_country,
streets cache v6), in parallel, checkpointing each country to
.cache/geometry_expand_checkpoint.json so a failure or interruption loses
nothing: rerunning skips countries whose v6 cache + stats already exist.

Local only: this writes .cache/ files, never data/. Rebuilding data/ is
build_data.py's job, after the before/after report is reviewed.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"
CONFIG_PATH = ROOT / "config" / "countries.json"
CHECKPOINT = CACHE_DIR / "geometry_expand_checkpoint.json"
ALL_SUBTYPES = ("locality", "localadmin", "county", "region",
                "country", "dependency")

# Region -> overall bbox for the shared division cache. Country centres
# (config "center" is [lat, lon]) pick the region; every country's bbox
# must intersect its region bbox (asserted in main).
REGIONS: dict[str, tuple[float, float, float, float]] = {
    # Bboxes are the union of assigned countries' config bboxes: a
    # narrower box silently truncates trans-region countries (RU west
    # of 44E, DZ/TN north coast, CN west of 92E) in the division cache.
    "north_america": (-170.0, 0.0, -11.0, 85.0),
    "south_america": (-92.0, -60.0, -28.0, 15.0),
    "europe": (-25.0, 32.0, 47.0, 82.0),
    "africa": (-26.0, -41.0, 64.0, 38.0),
    "middle_east": (34.0, 11.0, 67.0, 43.0),
    "asia_south_central": (44.0, -13.0, 102.0, 56.0),
    "asia_east": (73.0, -12.0, 147.0, 54.0),
    "asia_north": (19.0, 40.0, 180.0, 72.0),
    "oceania": (110.0, -50.0, 180.0, 25.0),
    "pacific_west": (-180.0, -30.0, -124.0, 25.0),
}


def region_of(country_cfg: dict) -> str:
    lat, lon = country_cfg["center"]
    if lon < -130:
        return "pacific_west"
    if lon > 140:
        return "oceania"
    if lon < -30:
        return "north_america" if lat >= 7 else "south_america"
    if lat <= -10 and lon >= 110:
        return "oceania"
    if lat >= 35 and lon < 45:
        return "europe"
    if 34 <= lon <= 63 and 12 <= lat <= 42:
        return "middle_east"
    if lat < 35 and lon < 58:
        return "africa"
    if lat >= 42:
        return "asia_north"
    if lon >= 100:
        return "asia_east"
    return "asia_south_central"


def overture_codes(country_cfg: dict) -> list[str]:
    oc = country_cfg.get("overture_country", country_cfg["code"])
    return list(oc) if isinstance(oc, list) else [oc]


def _extract_one(args: tuple[dict, str, int, bool]) -> dict:
    country_cfg, release, min_pop, force = args
    code = country_cfg["code"]
    t0 = time.time()
    try:
        from extract_overture import core_stats_path, extract_country

        extract_country(country_cfg, release=release,
                        min_population=min_pop, force=force)
        stats = json.loads(core_stats_path(code, release).read_text())
        return {"code": code, "status": "done",
                "seconds": round(time.time() - t0, 1), "stats": stats}
    except Exception as exc:  # checkpoint the failure, keep going
        return {"code": code, "status": "failed",
                "seconds": round(time.time() - t0, 1),
                "error": f"{type(exc).__name__}: {exc}"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--countries", default="",
                        help="Comma-separated codes (default: all)")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--force", action="store_true",
                        help="Re-extract even if v6 cache exists")
    parser.add_argument("--skip-divisions", action="store_true")
    parser.add_argument("--exclude", default="",
                        help="Comma-separated codes to skip")
    parser.add_argument("--checkpoint", default="",
                        help="Checkpoint file (default: shared); use a "
                             "separate file for parallel runners")
    args = parser.parse_args()

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    release = cfg["overture_release"]
    min_pop = cfg["defaults"]["min_population"]
    selected = {c.strip().upper() for c in args.countries.split(",") if c.strip()}
    excluded = {c.strip().upper() for c in args.exclude.split(",") if c.strip()}
    countries = [c for c in cfg["countries"]
                 if (not selected or c["code"] in selected)
                 and c["code"] not in excluded]
    if not countries:
        raise SystemExit(f"No matching countries: {args.countries}")

    # Sanity: region bbox must contain each country's bbox, else the
    # shared division cache truncates the country.
    for c in countries:
        rb = REGIONS[region_of(c)]
        b = c["bbox"]
        assert b[0] >= rb[0] and b[1] >= rb[1] and b[2] <= rb[2] and b[3] <= rb[3], \
            f"{c['code']} bbox {b} outside region {region_of(c)} {rb}"

    from extract_overture import core_stats_path, streets_cache_path

    ckpt_path = Path(args.checkpoint) if args.checkpoint else CHECKPOINT
    if not ckpt_path.is_absolute():
        ckpt_path = ROOT / ckpt_path
    checkpoint: dict = {}
    if ckpt_path.exists():
        checkpoint = json.loads(ckpt_path.read_text(encoding="utf-8"))
    lock = threading.Lock()

    def save_checkpoint() -> None:
        with lock:
            tmp = ckpt_path.with_suffix(
                f".tmp{os.getpid()}.json")
            tmp.write_text(json.dumps(checkpoint), encoding="utf-8")
            tmp.replace(ckpt_path)

    todo = []
    for c in countries:
        code = c["code"]
        done = (not args.force
                and streets_cache_path(code, release).exists()
                and core_stats_path(code, release).exists())
        if done:
            if checkpoint.get(code, {}).get("status") != "done":
                checkpoint[code] = {
                    "status": "done", "seconds": 0,
                    "stats": json.loads(
                        core_stats_path(code, release).read_text()),
                }
        else:
            todo.append(c)
    save_checkpoint()
    print(f"{len(countries)} countries: {len(countries) - len(todo)} "
          f"already extracted, {len(todo)} to do", flush=True)
    if not todo:
        return

    if not args.skip_divisions:
        from overture_fast import ensure_region_division_cache

        by_region: dict[str, list[dict]] = {}
        for c in todo:
            by_region.setdefault(region_of(c), []).append(c)
        for region, cfgs in sorted(by_region.items()):
            codes = sorted({oc for c in cfgs for oc in overture_codes(c)})
            print(f"[divisions:{region}] {len(cfgs)} countries "
                  f"({','.join(codes)})", flush=True)
            ensure_region_division_cache(
                release, target_countries=codes,
                cache_prefix=f"geo_{region}",
                overall_bbox=REGIONS[region],
                wanted_subtypes=ALL_SUBTYPES)

    # Largest first (by published city-street count) so the long tail
    # starts early; checkpoint after every country.
    old = {}
    summary_path = ROOT / "data" / "summary.json"
    if summary_path.exists():
        old = {c["code"]: c.get("total_city_streets", 0)
               for c in json.loads(summary_path.read_text())["countries"]}
    todo.sort(key=lambda c: -old.get(c["code"], 0))

    t0 = time.time()
    done_n = 0
    jobs = []
    for c in todo:
        ccfg = dict(c)
        jobs.append((ccfg, release,
                     int(c.get("min_population", min_pop)), args.force))
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(_extract_one, j) for j in jobs]
        for fut in as_completed(futs):
            res = fut.result()
            checkpoint[res["code"]] = res
            save_checkpoint()
            done_n += 1
            st = res.get("stats", {})
            print(f"[{done_n}/{len(todo)}] {res['code']} {res['status']} "
                  f"in {res['seconds']}s "
                  f"(elapsed {(time.time() - t0) / 60:.1f}m) "
                  + (f"segs {st.get('segments_final', 0):,}/"
                     f"{st.get('segments_all', 0):,} "
                     f"fallback {st.get('fallback_cities', 0)} "
                     f"rescued {st.get('rescued_candidates', 0)} "
                     f"bldg {st.get('buildings_status', '?')}"
                     if res["status"] == "done" else res.get("error", "")),
                  flush=True)

    failed = [c for c, r in checkpoint.items() if r.get("status") == "failed"]
    print(f"\nDone in {(time.time() - t0) / 60:.1f}m. "
          f"Checkpoint: {ckpt_path} "
          f"({sum(1 for r in checkpoint.values() if r.get('status') == 'done')} done, "
          f"{len(failed)} failed: {','.join(sorted(failed))})", flush=True)


if __name__ == "__main__":
    main()
