#!/usr/bin/env python3
"""Build data/name_categories.json from classification results (#11).

Joins model classifications (keyed by display name, from
data/classify_pilot/results_*.jsonl) onto normalized name keys from
data/search/*.json, so the site build can shard them lazily
(app/scripts/build-indexes.mjs -> categories/<shard>.json +
categories-summary.json). Keyed by normalized name, NOT by city or
geometry: a geometry/data rebuild (e.g. geometry-fix) keeps these
valid for every key that survives; new keys simply have no category
until classified, vanished keys are dropped at site-build time.

Encoding: entries[key] = [category_index, confidence_percent].
Confidence < 85 is "uncertain" at display time (benchmark: at the
0.85 threshold, 86% coverage at 94.9% accuracy).
"""
from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import classify_pilot as cp

ROOT = cp.ROOT
CONFIDENCE_THRESHOLD = 0.85

CATEGORY_COLORS = {
    "person": "#e11d48", "place_geography": "#64748b",
    "nature_cosmos": "#06b6d4", "flora": "#10b981", "fauna": "#84cc16",
    "religion_tradition": "#a855f7", "abstract_ideal": "#f59e0b",
    "civic_institution": "#3b82f6", "arts_culture": "#ec4899",
    "event_date": "#f97316", "number_direction": "#14b8a6",
    "other": "#78716c", "unknown": "#9ca3af",
}


def load_classifications() -> dict[str, dict]:
    """display -> {choice, confidence}; later files win (expand > run1)."""
    out: dict[str, dict] = {}
    for name in ("results_run1.jsonl", "results_expand.jsonl"):
        path = cp.OUT / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                out[rec["display"]] = rec
    return out


def main() -> None:
    classifications = load_classifications()
    cat_ids = list(cp.CATEGORIES)
    cat_index = {c: i for i, c in enumerate(cat_ids)}

    # key -> {cities, displays:set}
    keys: dict[str, dict] = {}
    for path in sorted((ROOT / "data" / "search").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for key, val in data["streets"].items():
            rec = keys.setdefault(key, {"cities": 0, "displays": set()})
            rec["cities"] += val[1]
            rec["displays"].add(val[0])

    entries: dict[str, list[int]] = {}
    for key, rec in keys.items():
        hits = [classifications[d] for d in rec["displays"]
                if d in classifications]
        if not hits:
            continue
        best = max(hits, key=lambda h: h.get("confidence") or 0)
        entries[key] = [cat_index[best["choice"]],
                        round(100 * (best.get("confidence") or 0))]

    total_keys = len(keys)
    total_inc = sum(r["cities"] for r in keys.values())
    covered_inc = sum(keys[k]["cities"] for k in entries)
    confident = {k: v for k, v in entries.items()
                 if v[1] >= CONFIDENCE_THRESHOLD * 100}
    confident_inc = sum(keys[k]["cities"] for k in confident)

    by_cat: dict[str, dict] = {}
    for cid in cat_ids:
        ks = [k for k, v in confident.items() if cat_ids[v[0]] == cid]
        by_cat[cid] = {
            "names": len(ks),
            "incidences": sum(keys[k]["cities"] for k in ks),
        }

    ledger_path = cp.OUT / "expand_ledger.json"
    total_cost = None
    if ledger_path.exists():
        total_cost = json.loads(
            ledger_path.read_text(encoding="utf-8"))["total_pilot_usd"]

    payload = {
        "meta": {
            "model": cp.MODEL,
            "source": "Gemini Decision 2 (Google), street-name category "
                      "classification pilot #11",
            "classified_at": date.today().isoformat(),
            "confidence_threshold": CONFIDENCE_THRESHOLD,
            "benchmark": {
                "gold_names": 6176,
                "accuracy_corrected": 0.920,
                "run_agreement": 0.983,
                "at_threshold": "86% coverage at 94.9% accuracy",
            },
            "cost_usd_total": total_cost,
            "displays_classified": len(classifications),
            "coverage": {
                "shared_name_keys": total_keys,
                "keys_classified": len(entries),
                "keys_confident": len(confident),
                "shared_incidences": total_inc,
                "incidences_classified": covered_inc,
                "incidences_confident": confident_inc,
            },
            "by_category_confident": by_cat,
            "limitations": "Model judgment from the name alone; opaque "
                           "names are unknown/uncertain rather than "
                           "guessed. Coverage is frequency-first: the "
                           "most repeated shared names are classified, "
                           "the long tail (and single-city names) is not.",
        },
        "categories": [
            {"id": cid, "label": cp.CATEGORIES[cid][0],
             "color": CATEGORY_COLORS[cid]}
            for cid in cat_ids
        ],
        "entries": entries,
    }
    out_path = ROOT / "data" / "name_categories.json"
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    cov = payload["meta"]["coverage"]
    print(f"wrote {out_path} ({len(text)/1e6:.2f} MB)")
    print(f"keys classified {cov['keys_classified']}/{total_keys} "
          f"({cov['keys_classified']/total_keys:.1%}), confident "
          f"{cov['keys_confident']} ({cov['keys_confident']/total_keys:.1%})")
    print(f"incidences classified {covered_inc}/{total_inc} "
          f"({covered_inc/total_inc:.1%}), confident "
          f"{confident_inc/total_inc:.1%}")
    print("by category (confident):",
          {k: v["names"] for k, v in by_cat.items()})


if __name__ == "__main__":
    main()
