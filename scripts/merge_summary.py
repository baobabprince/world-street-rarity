#!/usr/bin/env python3
"""Merge per-batch build outputs into data/summary.json + data/manifest.json.

Each batch job runs build_data.py for its own countries; that writes a
summary.json whose entries for the batch's countries are fresh and whose
other entries are carried over from the checkout. Batch artifacts therefore
include that summary.json as a fragment. This script takes, for every
configured country, the entry from the fragment of the batch that owns it
(config/batches.json), recomputes the global fields exactly as the tail of
build_data.py does (totals, cross-country shared streets from the search
indexes, founded-year / road-width coverage from the country files), and
writes the merged summary and manifest.

Integrity checks run before anything is written: every configured country
must appear in exactly one batch fragment, its country and search files
must exist (plain .json or .json.partNN chunks) and be non-empty, and the
total city count must not drift from the previous summary by more than
--max-city-drift-pct (default 5%).
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from build_manifest import write_manifest  # noqa: E402

DATA_DIR = ROOT / "data"
CONFIG_PATH = ROOT / "config" / "countries.json"
BATCHES_PATH = ROOT / "config" / "batches.json"


def read_logical_json(path: Path):
    """Read a plain .json file, else concatenate sorted .json.partNN chunks."""
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    parts = sorted(path.parent.glob(path.name + ".part*"))
    if not parts:
        raise FileNotFoundError(f"no file for {path} (and no .partNN chunks)")
    return json.loads("".join(p.read_text(encoding="utf-8") for p in parts))


def logical_size(path: Path) -> int:
    if path.exists():
        return path.stat().st_size
    return sum(p.stat().st_size for p in sorted(path.parent.glob(path.name + ".part*")))


def merge(
    fragments: dict[int, dict],
    batches: list[dict],
    config: dict,
    base_summary: dict,
    data_dir: Path,
    max_city_drift_pct: float = 5.0,
) -> dict:
    cfg_order = {c["code"]: i for i, c in enumerate(config["countries"])}
    bench_codes = {c["code"] for c in config["countries"] if c.get("is_benchmark")}

    entries: dict[str, dict] = {}
    for batch in batches:
        fragment = fragments.get(batch["batch"])
        if fragment is None:
            raise SystemExit(f"missing summary fragment for batch {batch['batch']}")
        frag_entries = {c["code"]: c for c in fragment.get("countries", [])}
        for code in batch["countries"]:
            if code not in frag_entries:
                raise SystemExit(f"batch {batch['batch']} fragment lacks country {code}")
            if code in entries:
                raise SystemExit(f"country {code} appears in more than one batch")
            entries[code] = frag_entries[code]

    missing = [code for code in cfg_order if code not in entries]
    if missing:
        raise SystemExit(f"configured countries not covered by batches: {missing}")

    for code in cfg_order:
        for sub in ("countries", "search"):
            path = data_dir / sub / f"{code}.json"
            if logical_size(path) == 0:
                raise SystemExit(f"missing or empty {sub} file for {code}: {path}")

    ordered = sorted(entries.values(), key=lambda c: cfg_order[c["code"]])
    for cs in ordered:
        if cs["code"] in bench_codes:
            cs["is_benchmark"] = True
        else:
            cs.pop("is_benchmark", None)
    non_bench = [c for c in ordered if not c.get("is_benchmark")]

    total_cities = sum(c["cities_count"] for c in non_bench)
    old_total = base_summary.get("total_cities")
    if old_total:
        drift_pct = abs(total_cities - old_total) / old_total * 100.0
        if drift_pct > max_city_drift_pct:
            raise SystemExit(
                f"total cities drifted {drift_pct:.1f}% "
                f"({old_total:,} -> {total_cities:,}), over the "
                f"{max_city_drift_pct}% limit; refusing to merge"
            )

    # Cross-country shared streets, mirroring build_data.py: prevalence
    # comes from each search index (streets in >=3 cities of the country),
    # benchmark countries are excluded, keys need >=4 chars, shared by
    # >=3 countries, top 25 by (countries, cities).
    cross_hits: dict[str, dict[str, int]] = defaultdict(dict)
    cross_disp: dict[str, str] = {}
    for cs in ordered:
        code = cs["code"]
        if code in bench_codes:
            continue
        sdata = read_logical_json(data_dir / "search" / f"{code}.json")
        for key, val in sdata.get("streets", {}).items():
            if not (isinstance(val, list) and len(val) >= 2 and int(val[1]) >= 3):
                continue
            if len(key) < 4:
                continue
            cross_hits[key][code] = int(val[1])
            cross_disp.setdefault(key, val[0])
    cross_shared = [
        {
            "key": key,
            "name": cross_disp[key],
            "countries_count": len(cmap),
            "total_cities": sum(cmap.values()),
            "by_country": cmap,
        }
        for key, cmap in cross_hits.items()
        if len(cmap) >= 3
    ]
    # Display names are first-seen and order-dependent; keep the previous
    # summary's name for a key when it has one, so merges stay stable.
    base_names = {c["key"]: c["name"] for c in base_summary.get("cross_country_shared", [])}
    for item in cross_shared:
        if item["key"] in base_names:
            item["name"] = base_names[item["key"]]
    cross_shared.sort(key=lambda x: (-x["countries_count"], -x["total_cities"], x["key"]))

    total_founded = 0
    total_width = 0
    has_founded = False
    has_width = False
    for cs in non_bench:
        cities = read_logical_json(data_dir / "countries" / f"{cs['code']}.json")
        for city in cities:
            if "founded_year" in city:
                has_founded = True
                if city.get("founded_year") is not None:
                    total_founded += 1
            if "mean_width_m" in city:
                has_width = True
                if city.get("mean_width_m") is not None:
                    total_width += 1

    now_utc = datetime.now(timezone.utc)
    summary = {
        "updated_at": now_utc.strftime("%Y-%m-%d"),
        "updated_at_iso": now_utc.strftime("%Y-%m-%d %H:%M UTC"),
        "overture_release": config["overture_release"],
        "default_metric": base_summary.get("default_metric", "sqrt"),
        "min_population": config["defaults"]["min_population"],
        "min_streets": config["defaults"]["min_streets"],
        "min_named_streets": int(config["defaults"].get("min_named_streets", 5)),
        "total_countries": len(non_bench),
        "total_cities": total_cities,
        "total_city_streets": sum(c.get("total_city_streets", 0) for c in non_bench),
        "countries": ordered,
        "cross_country_shared": cross_shared[:25],
    }
    if has_founded or "total_with_founded_year" in base_summary:
        summary["total_with_founded_year"] = total_founded
    if has_width or "total_with_road_width" in base_summary:
        summary["total_with_road_width"] = total_width
        if base_summary.get("ms_road_detections_drop"):
            summary["ms_road_detections_drop"] = base_summary["ms_road_detections_drop"]
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--artifacts-dir",
        type=Path,
        required=True,
        help="Directory holding batch-<n>/summary.json fragments",
    )
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--max-city-drift-pct", type=float, default=5.0)
    args = parser.parse_args()

    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    batches = json.loads(BATCHES_PATH.read_text(encoding="utf-8"))["batches"]
    base_summary = json.loads((args.data_dir / "summary.json").read_text(encoding="utf-8"))
    fragments = {}
    for batch in batches:
        frag_path = args.artifacts_dir / f"batch-{batch['batch']}" / "summary.json"
        if frag_path.exists():
            fragments[batch["batch"]] = json.loads(frag_path.read_text(encoding="utf-8"))

    summary = merge(
        fragments, batches, config, base_summary, args.data_dir,
        max_city_drift_pct=args.max_city_drift_pct,
    )
    out = args.data_dir / "summary.json"
    out.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    manifest = write_manifest(summary, args.data_dir)
    print(
        f"Wrote {out} ({summary['total_countries']} countries, "
        f"{summary['total_cities']:,} cities, "
        f"{summary['total_city_streets']:,} streets)"
    )
    print(f"Wrote data/manifest.json ({manifest['dataset_version']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
