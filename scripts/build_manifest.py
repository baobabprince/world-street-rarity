#!/usr/bin/env python3
"""Build data/manifest.json (#37): a machine-readable record of what the
published dataset was built from, so any number on the site can be traced
to a source release, a code revision, and a schema/metric version.

Versioning policy (documented here, the single source of truth):
- SCHEMA_VERSION bumps when fields in data/*.json are added, removed, or
  change meaning/type. Additive optional fields still bump it.
- METRIC_VERSION bumps when any published metric formula, normalization
  rule, or inclusion threshold changes in a way that moves existing
  values. Pure data refreshes (new source release, same formulas) do
  not bump it; they are identified by dataset_version instead.
- dataset_version is "<snapshot date>+overture.<release>", e.g.
  "2026-12-22+overture.2026-11-18.0".

Every build also writes an immutable copy to
data/manifests/<snapshot date>-<git sha8>.json (history for #38 diffs).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"

# v2 (#8 geometry fix): street aggregation scoped to the active urban
# core; cities gain a vast_territory flag. Values move, hence both bump.
SCHEMA_VERSION = 2
METRIC_VERSION = 2


def git_sha(root: Path = ROOT) -> str:
    env = os.environ.get("GITHUB_SHA")
    if env:
        return env
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=root,
            capture_output=True, text=True, timeout=10, check=True,
        )
        return out.stdout.strip()
    except Exception:
        return "unknown"


def _pct(part, whole):
    if part is None or not whole:
        return None
    return round(100.0 * part / whole, 1)


def _name_categories_meta() -> dict | None:
    """#11 classification provenance, when data/name_categories.json exists.
    Keyed by normalized name, so it survives geometry/data rebuilds."""
    path = DATA_DIR / "name_categories.json"
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8")).get("meta")
    except Exception:
        return None


def build_manifest(summary: dict, sha: str, built_at: str) -> dict:
    cities = summary.get("total_cities")
    cat_meta = _name_categories_meta()
    sources = [
        {
            "name": "Overture Maps (places/divisions/transportation, incl. OpenStreetMap)",
            "version": summary.get("overture_release"),
            "license": "ODbL / CDLA-Permissive-2.0 (per theme)",
        },
        {
            "name": "Microsoft ML road detections (road widths)",
            "version": summary.get("ms_road_detections_drop"),
            "license": "ODbL",
        },
        {
            "name": "Wikidata (concepts, founding years, gender)",
            "version": None,
            "license": "CC0",
            "note": "Live API enrichment; no pinned dump version yet.",
        },
    ]
    coverage_extra = {}
    if cat_meta:
        cov = cat_meta.get("coverage", {})
        sources.append({
            "name": "Gemini Decision 2 (Google) — street-name categories (#11)",
            "version": cat_meta.get("classified_at"),
            "license": "Model output; see Google terms",
            "note": (
                f"Model {cat_meta.get('model')}, confidence threshold "
                f"{cat_meta.get('confidence_threshold')}; benchmark "
                f"accuracy {cat_meta.get('benchmark', {}).get('accuracy_corrected')} "
                f"on {cat_meta.get('benchmark', {}).get('gold_names')} gold names. "
                f"{cat_meta.get('limitations', '')}"
            ),
        })
        coverage_extra = {
            "shared_name_keys": cov.get("shared_name_keys"),
            "name_keys_classified": cov.get("keys_classified"),
            "name_keys_classified_pct": _pct(
                cov.get("keys_classified"), cov.get("shared_name_keys")),
            "shared_incidences_classified_pct": _pct(
                cov.get("incidences_classified"), cov.get("shared_incidences")),
            "shared_incidences_confident_pct": _pct(
                cov.get("incidences_confident"), cov.get("shared_incidences")),
        }
    return {
        "dataset": "world-street-rarity",
        "dataset_version": (
            f"{summary.get('updated_at')}+overture.{summary.get('overture_release')}"
        ),
        "schema_version": SCHEMA_VERSION,
        "metric_version": METRIC_VERSION,
        "built_at": built_at,
        "snapshot_date": summary.get("updated_at"),
        "code_revision": sha,
        "sources": sources,
        "inclusion_thresholds": {
            "min_population": summary.get("min_population"),
            "min_streets": summary.get("min_streets"),
            "min_named_streets": summary.get("min_named_streets"),
            "default_metric": summary.get("default_metric"),
        },
        "coverage": {
            "countries": summary.get("total_countries"),
            "cities": cities,
            "city_street_incidences": summary.get("total_city_streets"),
            "cities_with_founded_year": summary.get("total_with_founded_year"),
            "cities_with_founded_year_pct": _pct(
                summary.get("total_with_founded_year"), cities),
            "cities_with_road_width": summary.get("total_with_road_width"),
            "cities_with_road_width_pct": _pct(
                summary.get("total_with_road_width"), cities),
            **coverage_extra,
        },
    }


def write_manifest(summary: dict, data_dir: Path = DATA_DIR,
                   sha: str | None = None, built_at: str | None = None) -> dict:
    manifest = build_manifest(
        summary,
        sha if sha is not None else git_sha(),
        built_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
    text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    (data_dir / "manifest.json").write_text(text, encoding="utf-8")
    history = data_dir / "manifests"
    history.mkdir(exist_ok=True)
    name = f"{manifest['snapshot_date']}-{manifest['code_revision'][:8]}.json"
    (history / name).write_text(text, encoding="utf-8")
    return manifest


def main() -> int:
    summary = json.loads((DATA_DIR / "summary.json").read_text(encoding="utf-8"))
    manifest = write_manifest(summary)
    print(f"Wrote data/manifest.json ({manifest['dataset_version']}, "
          f"schema v{manifest['schema_version']}, metric v{manifest['metric_version']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
