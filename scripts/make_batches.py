#!/usr/bin/env python3
"""Split configured countries into balanced build batches (config/batches.json).

Balancing key is total_city_streets from data/summary.json, the closest
available proxy for build load. Countries larger than the average batch
target get a solo batch; the rest are assigned largest-first to the
currently lightest batch (LPT scheduling). Re-run after a data refresh
to rebalance; the workflow reads the batches from the generated file.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUMMARY_PATH = ROOT / "data" / "summary.json"
CONFIG_PATH = ROOT / "config" / "countries.json"
OUT_PATH = ROOT / "config" / "batches.json"


def make_batches(streets_by_code: dict[str, int], n_batches: int = 16) -> list[dict]:
    total = sum(streets_by_code.values())
    target = total / n_batches
    ordered = sorted(streets_by_code.items(), key=lambda kv: -kv[1])
    solo = [(code, n) for code, n in ordered if n > target]
    rest = [(code, n) for code, n in ordered if n <= target]
    n_rest_batches = n_batches - len(solo)
    if n_rest_batches < 1:
        raise ValueError("too many solo countries for requested batch count")
    bins: list[list[tuple[str, int]]] = [[] for _ in range(n_rest_batches)]
    loads = [0] * n_rest_batches
    for code, n in rest:
        i = min(range(n_rest_batches), key=lambda j: loads[j])
        bins[i].append((code, n))
        loads[i] += n
    batches = [
        {"batch": i + 1, "countries": [code], "streets": n}
        for i, (code, n) in enumerate(solo)
    ]
    for j, members in enumerate(bins):
        batches.append(
            {
                "batch": len(solo) + j + 1,
                "countries": sorted(code for code, _ in members),
                "streets": loads[j],
            }
        )
    return batches


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batches", type=int, default=16)
    parser.add_argument("--out", type=Path, default=OUT_PATH)
    args = parser.parse_args()

    summary = json.loads(SUMMARY_PATH.read_text(encoding="utf-8"))
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    configured = [c["code"] for c in config["countries"]]
    streets = {c["code"]: int(c.get("total_city_streets", 0)) for c in summary["countries"]}
    missing = [code for code in configured if code not in streets]
    if missing:
        raise SystemExit(f"configured countries missing from summary: {missing}")
    batches = make_batches({code: streets[code] for code in configured}, args.batches)
    payload = {
        "generated_from_summary_updated_at": summary.get("updated_at"),
        "overture_release": summary.get("overture_release"),
        "total_countries": len(configured),
        "total_streets": sum(streets[code] for code in configured),
        "batches": batches,
    }
    args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for b in batches:
        print(f"batch {b['batch']:2d}: {len(b['countries']):2d} countries, {b['streets']:,} streets")
    print(f"Wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
