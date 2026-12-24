#!/usr/bin/env python3
"""Before/after report for the geometry-fix expansion (#8).

Compares the published dataset snapshot (.cache/before_summary.json +
.cache/before_cities.json, taken from git HEAD before the rebuild) with
the rebuilt data/ and the per-country core stats sidecars, and writes
docs/geometry-fix-expansion.md.
"""
from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
CACHE_DIR = ROOT / ".cache"


def main() -> None:
    before = json.loads((CACHE_DIR / "before_summary.json").read_text())
    before_cities = json.loads((CACHE_DIR / "before_cities.json").read_text())
    after = json.loads((ROOT / "data" / "summary.json").read_text())
    manifest = json.loads((ROOT / "data" / "manifest.json").read_text())
    checkpoint = {}
    ck = CACHE_DIR / "geometry_expand_checkpoint.json"
    if ck.exists():
        checkpoint = json.loads(ck.read_text())

    b_by = {c["code"]: c for c in before["countries"]}
    a_by = {c["code"]: c for c in after["countries"]}

    rows = []
    total_rescued_candidates = 0
    total_fallback_cities = 0
    no_building_countries = []
    degraded = []
    seg_all = seg_final = 0
    for code in sorted(set(b_by) | set(a_by)):
        b, a = b_by.get(code, {}), a_by.get(code, {})
        stats = checkpoint.get(code, {}).get("stats", {})
        total_rescued_candidates += stats.get("rescued_candidates", 0)
        total_fallback_cities += stats.get("fallback_cities", 0)
        seg_all += stats.get("segments_all", 0)
        seg_final += stats.get("segments_final", 0)
        if stats.get("no_building_cities"):
            no_building_countries.append(
                (code, len(stats["no_building_cities"])))
        if stats.get("buildings_status") == "error":
            degraded.append(code)
        b_ids = {c["id"] for c in before_cities.get(code, [])}
        a_path = ROOT / "data" / "countries" / f"{code}.json"
        a_cities = json.loads(a_path.read_text()) if a_path.exists() else []
        a_ids = {c["id"] for c in a_cities}
        rows.append({
            "code": code,
            "cities_before": b.get("cities_count", 0),
            "cities_after": a.get("cities_count", 0),
            "lost": len(b_ids - a_ids),
            "gained": len(a_ids - b_ids),
            "median_before": b.get("median_street_m"),
            "median_after": a.get("median_street_m"),
            "mean_before": b.get("mean_street_m"),
            "mean_after": a.get("mean_street_m"),
            "fallback_cities": stats.get("fallback_cities", 0),
            "rescued_candidates": stats.get("rescued_candidates", 0),
            "seg_kept_pct": (100.0 * stats["segments_final"] / stats["segments_all"]
                             if stats.get("segments_all") else None),
        })

    lost_total = sum(r["lost"] for r in rows)
    gained_total = sum(r["gained"] for r in rows)
    med_deltas = [abs(r["median_after"] - r["median_before"]) / r["median_before"]
                  for r in rows
                  if r["median_before"] and r["median_after"]]
    # "Normal" countries: published median already sane (<600m).
    normal = [r for r in rows
              if r["median_before"] and r["median_before"] < 600
              and r["median_after"]]
    normal_deltas = [abs(r["median_after"] - r["median_before"]) / r["median_before"]
                     for r in normal]
    biggest = sorted(
        (r for r in rows if r["median_before"] and r["median_after"]),
        key=lambda r: (r["median_after"] - r["median_before"]) / r["median_before"])[:15]
    most_lost = sorted(rows, key=lambda r: -r["lost"])[:10]

    def fmt(v, nd=0):
        return "—" if v is None else f"{v:,.{nd}f}"

    lines = [
        "# Geometry fix expansion (#8) — before/after report",
        "",
        "Method: soft-grid urban core (250m cells with >=2 segments + 500m "
        "buffer); cities left below 20 distinct street names fall back to "
        "grid ∪ DBSCAN building core (eps 300m, min_samples 20, 250m "
        "buffer). Local only, not published. "
        f"Dataset {manifest['dataset_version']}, "
        f"schema v{manifest['schema_version']}, "
        f"metric v{manifest['metric_version']}.",
        "",
        "## Global",
        "",
        f"- Countries: {before['total_countries']} -> {after['total_countries']}",
        f"- Cities: {before['total_cities']:,} -> {after['total_cities']:,} "
        f"({after['total_cities'] - before['total_cities']:+,})",
        f"- City street incidences: {before['total_city_streets']:,} -> "
        f"{after['total_city_streets']:,}",
        f"- Cities lost vs published: {lost_total:,}; "
        f"cities gained: {gained_total:,}",
        f"- Segments kept by core filter: {seg_final:,}/{seg_all:,} "
        f"({100.0 * seg_final / seg_all:.1f}%)" if seg_all else "- Segments: n/a",
        f"- Fallback cities (below 20 grid names): {total_fallback_cities:,}; "
        f"rescued to >=20 names by building core: "
        f"{total_rescued_candidates:,}",
        f"- Median country median-street-length change: "
        f"{100 * statistics.median(med_deltas):.1f}% absolute; "
        f"for previously-sane countries (median <600m, n={len(normal)}): "
        f"{100 * statistics.median(normal_deltas):.1f}%",
        f"- Countries with fallback cities lacking building data: "
        f"{len(no_building_countries)}"
        + (f" ({', '.join(f'{c}:{n}' for c, n in no_building_countries)})"
           if no_building_countries else ""),
        f"- Countries where building fetch failed (grid result kept): "
        f"{', '.join(degraded) if degraded else 'none'}",
        "",
        "## Largest median street-length drops",
        "",
        "| Country | Cities | Median m | Mean m | Lost | Gained | Rescued |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in biggest:
        lines.append(
            f"| {r['code']} | {r['cities_before']} -> {r['cities_after']} "
            f"| {fmt(r['median_before'])} -> {fmt(r['median_after'])} "
            f"| {fmt(r['mean_before'])} -> {fmt(r['mean_after'])} "
            f"| {r['lost']} | {r['gained']} | {r['rescued_candidates']} |")
    lines += ["", "## Most cities lost", "",
              "| Country | Cities | Lost | Gained | Median m |",
              "|---|---|---|---|---|"]
    for r in most_lost:
        if r["lost"] == 0:
            continue
        lines.append(
            f"| {r['code']} | {r['cities_before']} -> {r['cities_after']} "
            f"| {r['lost']} | {r['gained']} "
            f"| {fmt(r['median_before'])} -> {fmt(r['median_after'])} |")
    lines += ["", "## Per-country", "",
              "| Country | Cities | Lost | Gained | Median m | Mean m | "
              "Fallback | Rescued | Segs kept |",
              "|---|---|---|---|---|---|---|---|---|"]
    for r in rows:
        lines.append(
            f"| {r['code']} | {r['cities_before']} -> {r['cities_after']} "
            f"| {r['lost']} | {r['gained']} "
            f"| {fmt(r['median_before'])} -> {fmt(r['median_after'])} "
            f"| {fmt(r['mean_before'])} -> {fmt(r['mean_after'])} "
            f"| {r['fallback_cities']} | {r['rescued_candidates']} "
            f"| {fmt(r['seg_kept_pct'], 1)}% |")
    out = ROOT / "docs" / "geometry-fix-expansion.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote {out}")
    print("\n".join(lines[:30]))


if __name__ == "__main__":
    main()
