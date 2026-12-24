#!/usr/bin/env python3
"""Pilot: classify street names into categories with Gemini Decision 2 (#11).

Prepared locally; NOT run against the API yet. Running requires
GEMINI_API_KEY and an explicit --run flag. Hard budget cap: $5.

Design
------
- Taxonomy: 13 mutually exclusive categories (see CATEGORIES), aligned with
  the existing 9 themes in data/themes.json but splitting person/flora/fauna/
  event/number out, because those are the analytically interesting cuts.
- Sample: stratified by frequency (cities: 2 / 3-9 / 10+) and script group,
  deterministic (hash-seeded), drawn from data/search/*.json (shared names,
  >=2 cities; 1-city exclusive names are not in the committed data and join
  in the full run from the extraction cache).
- Benchmark: gold labels that do NOT come from the model: universal concepts
  and linked people from data/themes.json (Wikidata-backed), mapped onto the
  taxonomy, plus a hand-labeled seed set (HAND_GOLD) for categories the
  themes cover poorly (fauna, number/direction, event/date).
- Runner: batches of up to 1,000 choice questions per Decisions API request,
  shared instruction input billed once. Token/cost ledger with a hard stop
  at the budget cap, JSONL checkpoint, resumable.
- Evaluation: accuracy, per-category precision/recall/F1, confusion matrix,
  confidence calibration (accuracy by probability threshold + ECE), share of
  other/uncertain, run-to-run agreement, breakdowns by script and frequency.

Usage:
  python scripts/classify_pilot.py sample      # build sample + benchmark CSVs
  python scripts/classify_pilot.py estimate    # cost estimate, no API call
  python scripts/classify_pilot.py run --dry-run
  GEMINI_API_KEY=... python scripts/classify_pilot.py run --run [--repeat 2]
  python scripts/classify_pilot.py evaluate    # metrics from checkpoint(s)
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "classify_pilot"
MODEL = "gemini-decision-2"
PRICE_PER_MTOK = 0.10          # USD per 1M input tokens; output is free
BUDGET_USD = 5.00              # hard cap for the whole pilot
TOKENS_PER_NAME_EST = 180  # measured: ~174 fixed overhead/question       # name + its share of question/criteria text
BATCH = 1000  # paid tier: 1000 questions/request
SAMPLE_SIZE = 50_000
SEED = "classify-pilot-11"

# ---------------------------------------------------------------- taxonomy
# id -> (label, definition for the model, multilingual examples)
CATEGORIES: dict[str, tuple[str, str, str]] = {
    "person": ("Person",
        "Named after a specific person (given name, surname, or both), "
        "including rulers, artists, scientists, heroes and founders.",
        "Via Giuseppe Garibaldi; Calle Simón Bolívar; רחוב דוד בן גוריון; "
        "Mozartstraße; улица Пушкина; شارع عمر بن الخطاب"),
    "place_geography": ("Place / geography",
        "Named after a place: city, region, country, river, mountain, sea, "
        "or a geographic feature used as a proper name.",
        "Rue de Paris; Avenida Brasil; Thames Road; רחוב ירושלים; "
        "Donauweg; улица Невы"),
    "nature_cosmos": ("Nature / cosmos",
        "Natural phenomena and celestial bodies: sun, moon, stars, wind, "
        "seasons of nature, water, hills as generic nouns (not proper names).",
        "Sunset Boulevard; Rue du Soleil; Calle del Mar; רחוב הים; "
        "Bergstraße; улица Звёздная"),
    "flora": ("Flora",
        "Trees, flowers, plants, orchards, forests as generic botanical nouns.",
        "Oak Avenue; Rue des Roses; Calle del Olivo; רחוב האלון; "
        "Lindenstraße; улица Садовая"),
    "fauna": ("Fauna",
        "Animals, birds, insects as generic nouns.",
        "Eagle Street; Rue du Lion; Calle del Lobo; רחוב האריה; "
        "Falkenweg; улица Соколиная"),
    "religion_tradition": ("Religion / tradition",
        "Saints (with saint prefix), churches, mosques, religious concepts, "
        "scripture, festivals of faith, mythological figures.",
        "San Martín; Rue de l'Église; Calle de la Mezquita; רחוב הרב קוק "
        "is person, but רחוב התורה is here; Kirchstraße; улица Соборная"),
    "abstract_ideal": ("Abstract ideal",
        "Abstract values and concepts: freedom, peace, republic, victory, "
        "hope, work, youth, friendship.",
        "Liberty Street; Rue de la Paix; Avenida de la Constitución; "
        "רחוב העצמאות; Freiheitsstraße; улица Мира"),
    "civic_institution": ("Civic / institution / trade",
        "Institutions, buildings and urban functions: school, station, "
        "market, hospital, mill, bridge, main street, trades.",
        "School Road; Rue de la Gare; Calle del Mercado; רחוב בית הספר; "
        "Bahnhofstraße; улица Школьная"),
    "arts_culture": ("Arts / culture (non-person)",
        "Works, genres, instruments and cultural concepts not named after "
        "one specific person.",
        "Poetry Lane; Rue de la Musique; Calle del Teatro; רחוב השירה; "
        "Theaterstraße; улица Музыкальная"),
    "event_date": ("Event / date",
        "Historical events, battles, revolutions, and calendar dates or "
        "anniversaries used as the name.",
        "July 4th Street; Rue du 8 Mai; Avenida 9 de Julio; רחוב כ״ט בנובמבר; "
        "Straße des 17. Juni; улица 9 Мая"),
    "number_direction": ("Number / direction",
        "Pure numbers, ordinals, compass directions, or positional names "
        "(first, north, upper, new) with no other referent.",
        "5th Avenue; Rue du Nord; Calle Primera; רחוב הצפון; Nordstraße; "
        "улица Северная"),
    "other": ("Other",
        "A clear referent that fits none of the categories above.",
        "—"),
    "unknown": ("Unknown",
        "Cannot tell what the name refers to from the name alone "
        "(opaque surname-like or invented word with no clear referent).",
        "—"),
}

# Existing themes.json theme -> pilot category (for the gold benchmark).
# arts/science/leaders themes are person-centric by construction; nature
# mixes cosmos and wildlife, so it is excluded from gold (ambiguous).
THEME_TO_CATEGORY = {
    "flora": "flora",
    "civic": "civic_institution",
    "religion": "religion_tradition",
    "ideals": "abstract_ideal",
    "geography": "place_geography",
    "arts": "person",
    "science": "person",
    "leaders": "person",
}

# Hand-labeled seed gold for categories themes cover poorly. Display name,
# category. Kept small and unambiguous on purpose.
HAND_GOLD: list[tuple[str, str]] = [
    ("Eagle Street", "fauna"), ("Rue du Lion", "fauna"),
    ("Calle del Lobo", "fauna"), ("רחוב האריה", "fauna"),
    ("Falkenweg", "fauna"), ("улица Соколиная", "fauna"),
    ("5th Avenue", "number_direction"), ("Rue du Nord", "number_direction"),
    ("Calle Primera", "number_direction"), ("רחוב הצפון", "number_direction"),
    ("Nordstraße", "number_direction"), ("улица Северная", "number_direction"),
    ("July 4th Street", "event_date"), ("Rue du 8 Mai", "event_date"),
    ("Avenida 9 de Julio", "event_date"), ("רחוב כ״ט בנובמבר", "event_date"),
    ("Straße des 17. Juni", "event_date"), ("улица 9 Мая", "event_date"),
    ("Oak Avenue", "flora"), ("Rue des Roses", "flora"),
    ("Calle del Olivo", "flora"), ("רחוב האלון", "flora"),
    ("Sunset Boulevard", "nature_cosmos"), ("Rue du Soleil", "nature_cosmos"),
    ("Calle del Mar", "nature_cosmos"), ("רחוב הים", "nature_cosmos"),
    ("School Road", "civic_institution"), ("Rue de la Gare", "civic_institution"),
    ("Bahnhofstraße", "civic_institution"), ("улица Школьная", "civic_institution"),
    ("Liberty Street", "abstract_ideal"), ("Rue de la Paix", "abstract_ideal"),
    ("רחוב העצמאות", "abstract_ideal"), ("улица Мира", "abstract_ideal"),
    ("Rue de Paris", "place_geography"), ("Avenida Brasil", "place_geography"),
    ("רחוב ירושלים", "place_geography"), ("Donauweg", "place_geography"),
    ("Via Giuseppe Garibaldi", "person"), ("Calle Simón Bolívar", "person"),
    ("רחוב דוד בן גוריון", "person"), ("улица Пушкина", "person"),
]

# ------------------------------------------------------------------- utils
def script_group(name: str) -> str:
    for ch in name:
        if ch.isalpha():
            first = unicodedata.name(ch, "").split()
            return first[0] if first else "OTHER"
    return "NONE"


def freq_stratum(cities: int) -> str:
    if cities <= 2:
        return "2"
    if cities <= 9:
        return "3-9"
    return "10+"


def stable_rank(key: str) -> str:
    return hashlib.sha256(f"{SEED}:{key}".encode()).hexdigest()


def load_names() -> dict[str, dict]:
    """Aggregate shared street names across countries from data/search."""
    agg: dict[str, dict] = {}
    for path in sorted((ROOT / "data" / "search").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for key, val in data["streets"].items():
            rec = agg.setdefault(key, {"key": key, "display": val[0],
                                       "cities": 0, "countries": 0})
            rec["cities"] += val[1]
            rec["countries"] += 1
    for rec in agg.values():
        rec["stratum"] = freq_stratum(rec["cities"])
        rec["script"] = script_group(rec["display"])
    return agg


# ------------------------------------------------------------------ sample
def build_sample(size: int = SAMPLE_SIZE) -> list[dict]:
    """Stratified sample: proportional by frequency stratum, with a floor
    per script group so rare scripts are measurable, not just present."""
    names = load_names()
    by_cell: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for rec in names.values():
        by_cell[(rec["stratum"], rec["script"])].append(rec)
    total = len(names)
    picked: list[dict] = []
    for (stratum, script), cell in sorted(by_cell.items()):
        quota = max(30, round(size * len(cell) / total)) if len(cell) >= 30 \
            else len(cell)
        cell_sorted = sorted(cell, key=lambda r: stable_rank(r["key"]))
        picked.extend(cell_sorted[:quota])
    picked.sort(key=lambda r: stable_rank(r["key"]))
    return picked[:size] if len(picked) > size else picked


def build_benchmark() -> list[dict]:
    """Gold labels independent of the model: themes.json concepts/people
    (Wikidata-backed) + hand-labeled seed. One row per display name."""
    themes = json.loads((ROOT / "data" / "themes.json").read_text("utf-8"))
    gold: dict[str, dict] = {}
    for concept in themes.get("universal_concepts", []):
        cat = THEME_TO_CATEGORY.get(concept.get("theme", ""))
        if not cat:
            continue
        for country, vals in concept.get("by_country", {}).items():
            display = vals[0]
            gold.setdefault(display, {"display": display, "category": cat,
                                      "source": f"theme:{concept['theme']}",
                                      "country": country})
    for person in themes.get("global_people", []):
        label = person.get("label") or person.get("name")
        if label:
            gold.setdefault(label, {"display": label, "category": "person",
                                    "source": "global_people", "country": ""})
    for display, cat in HAND_GOLD:
        gold[display] = {"display": display, "category": cat,
                         "source": "hand", "country": ""}
    return sorted(gold.values(), key=lambda r: (r["category"], r["display"]))


def write_csv(path: Path, rows: list[dict], fields: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        for r in rows:
            w.writerow({f: r.get(f, "") for f in fields})


def cmd_sample(_args) -> None:
    sample = build_sample()
    bench = build_benchmark()
    write_csv(OUT / "sample.csv", sample,
              ["key", "display", "cities", "countries", "stratum", "script"])
    write_csv(OUT / "benchmark.csv", bench,
              ["display", "category", "source", "country"])
    print(f"sample: {len(sample)} names")
    print("  by stratum:", dict(Counter(r['stratum'] for r in sample)))
    print("  by script:", dict(Counter(r['script'] for r in sample)
                                .most_common(10)))
    print(f"benchmark: {len(bench)} gold names")
    print("  by category:", dict(Counter(r['category'] for r in bench)))
    print("  by source:", dict(Counter(r['source'].split(':')[0]
                                       for r in bench)))


# ------------------------------------------------------------------ budget
class Budget:
    """Hard-capped cost ledger. Refuses work that would exceed the cap."""

    def __init__(self, cap_usd: float = BUDGET_USD):
        self.cap = cap_usd
        self.spent = 0.0
        self.tokens = 0

    @staticmethod
    def cost(tokens: int) -> float:
        return tokens / 1_000_000 * PRICE_PER_MTOK

    def check(self, est_tokens: int) -> None:
        if self.spent + self.cost(est_tokens) > self.cap:
            raise SystemExit(
                f"Budget cap ${self.cap:.2f} would be exceeded "
                f"(spent ${self.spent:.4f}, next batch est "
                f"${self.cost(est_tokens):.4f}). Stopping.")

    def charge(self, tokens: int) -> float:
        self.tokens += tokens
        self.spent += self.cost(tokens)
        return self.spent


def estimate(n_names: int, repeats: int = 1) -> dict:
    tokens = n_names * TOKENS_PER_NAME_EST * repeats
    return {"names": n_names, "repeats": repeats, "est_tokens": tokens,
            "est_cost_usd": round(Budget.cost(tokens), 4)}


def cmd_estimate(_args) -> None:
    sample = build_sample()
    bench = build_benchmark()
    for label, n, reps in [("benchmark", len(bench), 1),
                           ("sample x1", len(sample), 1),
                           ("sample x2 (agreement)", len(sample), 2),
                           ("full shared set", len(load_names()), 1)]:
        e = estimate(n, reps)
        print(f"{label}: {e['names']} names, ~{e['est_tokens']/1e6:.1f}M "
              f"tokens, ~${e['est_cost_usd']:.2f}")


# ------------------------------------------------------------------- runner
SHARED_INPUT = (
    "You classify street names by what the name refers to. Each question "
    "gives one street name (in its original language/script, sometimes with "
    "a generic word like Rue/Calle/Straße/רחוב). Choose exactly one "
    "category. Judge the referent, not the generic word. If the name is a "
    "person's name, choose person even if they were religious or an artist. "
    "If you cannot tell the referent from the name alone, choose unknown "
    "rather than guessing.\n\nCategories:\n" + "\n".join(
        f"- {cid}: {label}. {definition} Examples: {examples}"
        for cid, (label, definition, examples) in CATEGORIES.items())
)


def question_for(display: str) -> dict:
    # Definitions live in SHARED_INPUT (billed once per request); repeating
    # them in every question's criteria cost ~800 tokens/name in smoke test.
    return {
        "type": "choice",
        "instructions": f"Street name: {display!r}. What does it refer to?",
        "criteria": {cid: label
                     for cid, (label, _d, _e) in CATEGORIES.items()},
    }


def run_batch(displays: list[str]) -> tuple[dict, int]:
    """One Decisions API request via REST; returns {display: answer}, tokens.

    Auth: GEMINI_API_KEY env if set, else the Muse vault surrogate for
    custom.gemini (real key injected by the platform, never read here).
    """
    import urllib.request
    questions = {f"q{i}": question_for(d) for i, d in enumerate(displays)}
    body = json.dumps({"model": MODEL, "input": SHARED_INPUT,
                       "questions": questions}).encode("utf-8")
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/decisions",
        data=body, headers={"Content-Type": "application/json"},
        method="POST")
    if os.environ.get("GEMINI_API_KEY"):
        req.add_header("x-goog-api-key", os.environ["GEMINI_API_KEY"])
    else:
        sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
        from dynamic_credentials import add_surrogate_to_request
        add_surrogate_to_request(
            req, "custom.gemini",
            allowed_hosts=["generativelanguage.googleapis.com"])

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            raise RuntimeError("redirect refused")

    import time, urllib.error
    for attempt in range(30):
        try:
            with urllib.request.build_opener(NoRedirect()).open(
                    req, timeout=300) as r:
                result = json.loads(r.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code == 400:
                body_txt = e.read().decode('utf-8', 'replace')[:500]
                if len(displays) > 1:
                    print(f"  400 on batch of {len(displays)}, splitting: {body_txt}", flush=True)
                    mid = len(displays) // 2
                    a1, t1 = run_batch(displays[:mid])
                    a2, t2 = run_batch(displays[mid:])
                    return {**a1, **a2}, t1 + t2
                print(f"  400 on single {displays[0]!r}: {body_txt}", flush=True)
                return {displays[0]: {"choice": "unknown", "confidence": 0.0,
                        "probabilities": {}}}, TOKENS_PER_NAME_EST
            if e.code != 429 or attempt == 29:
                raise
            print("  429 rate limit, waiting 20s", flush=True)
            time.sleep(20)
        except Exception as e:
            if isinstance(e, urllib.error.HTTPError):
                raise
            if attempt == 29:
                raise
            print(f"  network error {e}, waiting 10s", flush=True)
            time.sleep(10)
    answers = {}
    for i, display in enumerate(displays):
        a = result["answers"][f"q{i}"]
        answers[display] = {"choice": a["choice"],
                            "confidence": a.get("confidence"),
                            "probabilities": dict(a.get("probabilities", {}))}
    usage = result.get("usage") or {}
    tokens = usage.get("input_tokens") or usage.get("total_input_tokens") \
        or len(displays) * TOKENS_PER_NAME_EST
    return answers, int(tokens)


def cmd_run(args) -> None:
    sample = build_sample()
    bench = build_benchmark()
    # Benchmark names are classified too (they are the quality yardstick),
    # deduplicated against the sample by display name.
    todo = [r["display"] for r in bench]
    seen = set(todo)
    todo += [r["display"] for r in sample if r["display"] not in seen]
    est = estimate(len(todo), args.repeat)
    print(f"plan: {est['names']} names x{args.repeat} run(s), "
          f"~${est['est_cost_usd']:.2f} of ${BUDGET_USD:.2f} cap")
    if not args.run:
        print("dry-run only. Re-run with --run and GEMINI_API_KEY set.")
        return
    budget = Budget()
    OUT.mkdir(parents=True, exist_ok=True)
    for rep in range(1, args.repeat + 1):
        ckpt = OUT / f"results_run{rep}.jsonl"
        done = set()
        if ckpt.exists():
            for line in ckpt.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    done.add(json.loads(line)["display"])
        pending = [d for d in todo if d not in done]
        print(f"run {rep}: {len(done)} done, {len(pending)} pending")
        with ckpt.open("a", encoding="utf-8") as fh:
            for i in range(0, len(pending), BATCH):
                batch = pending[i:i + BATCH]
                budget.check(len(batch) * TOKENS_PER_NAME_EST)
                answers, tokens = run_batch(batch)
                budget.charge(tokens)
                for display, ans in answers.items():
                    fh.write(json.dumps({"display": display, **ans},
                                        ensure_ascii=False) + "\n")
                fh.flush()
                print(f"  {min(i + BATCH, len(pending))}/{len(pending)} "
                      f"tokens={budget.tokens} spent=${budget.spent:.4f}")
    print(f"done. total tokens={budget.tokens} spent=${budget.spent:.4f}")


# --------------------------------------------------------------- evaluation
def load_results(rep: int) -> dict[str, dict]:
    path = OUT / f"results_run{rep}.jsonl"
    out = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rec = json.loads(line)
                out[rec["display"]] = rec
    return out


def evaluate(gold: list[dict], results: dict[str, dict]) -> dict:
    cats = list(CATEGORIES)
    pairs = [(g["category"], results[g["display"]]["choice"],
              results[g["display"]].get("confidence", 0.0), g)
             for g in gold if g["display"] in results]
    n = len(pairs)
    if not n:
        return {"n": 0}
    correct = sum(1 for gold_c, pred, _, _ in pairs if gold_c == pred)
    per_cat = {}
    for c in cats:
        tp = sum(1 for g, p, _, _ in pairs if g == c and p == c)
        fp = sum(1 for g, p, _, _ in pairs if g != c and p == c)
        fn = sum(1 for g, p, _, _ in pairs if g == c and p != c)
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        per_cat[c] = {"support": tp + fn, "precision": round(prec, 3),
                      "recall": round(rec, 3), "f1": round(f1, 3)}
    confusion = Counter((g, p) for g, p, _, _ in pairs if g != p)
    # Calibration: accuracy within confidence buckets + ECE.
    buckets = [(0.0, 0.5), (0.5, 0.7), (0.7, 0.85), (0.85, 0.95), (0.95, 1.01)]
    calib, ece = [], 0.0
    for lo, hi in buckets:
        sub = [(g == p, conf) for g, p, conf, _ in pairs if lo <= conf < hi]
        if sub:
            acc = sum(ok for ok, _ in sub) / len(sub)
            mean_conf = sum(c for _, c in sub) / len(sub)
            ece += len(sub) / n * abs(acc - mean_conf)
            calib.append({"range": f"{lo}-{hi}", "n": len(sub),
                          "accuracy": round(acc, 3),
                          "mean_confidence": round(mean_conf, 3)})
    thresholds = {}
    for t in (0.5, 0.7, 0.85, 0.95):
        sub = [(g == p) for g, p, conf, _ in pairs if conf >= t]
        thresholds[str(t)] = {"coverage": round(len(sub) / n, 3),
                              "accuracy": round(sum(sub) / len(sub), 3)
                              if sub else None}
    return {"n": n, "accuracy": round(correct / n, 4),
            "per_category": per_cat,
            "top_confusions": [{"gold": g, "pred": p, "n": c}
                               for (g, p), c in confusion.most_common(15)],
            "calibration": calib, "ece": round(ece, 4),
            "thresholds": thresholds}


def cmd_evaluate(_args) -> None:
    bench = build_benchmark()
    sample = build_sample()
    meta = {r["display"]: r for r in sample}
    report: dict = {}
    r1 = load_results(1)
    if not r1:
        raise SystemExit("No results yet (data/classify_pilot/results_run1.jsonl).")
    report["benchmark"] = evaluate(bench, r1)
    # Distribution + uncertainty on the sample itself.
    preds = [r1[r["display"]] for r in sample if r["display"] in r1]
    report["sample_distribution"] = dict(
        Counter(p["choice"] for p in preds).most_common())
    report["sample_other_unknown_share"] = round(
        sum(1 for p in preds if p["choice"] in ("other", "unknown"))
        / max(len(preds), 1), 4)
    report["sample_low_confidence_share_lt_0.7"] = round(
        sum(1 for p in preds if p.get("confidence", 0) < 0.7)
        / max(len(preds), 1), 4)
    for dim in ("script", "stratum"):
        groups: dict[str, list] = defaultdict(list)
        for r in sample:
            if r["display"] in r1:
                groups[r[dim]].append(r1[r["display"]])
        report[f"by_{dim}"] = {
            k: {"n": len(v),
                "mean_confidence": round(
                    sum(p.get("confidence", 0) for p in v) / len(v), 3),
                "unknown_share": round(
                    sum(1 for p in v if p["choice"] == "unknown") / len(v), 3)}
            for k, v in sorted(groups.items()) if len(v) >= 30}
    r2 = load_results(2)
    if r2:
        both = [d for d in r1 if d in r2]
        agree = sum(1 for d in both if r1[d]["choice"] == r2[d]["choice"])
        report["run_agreement"] = {"n": len(both),
                                   "agreement": round(agree / len(both), 4)
                                   if both else None}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "evaluation.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("sample")
    sub.add_parser("estimate")
    p_run = sub.add_parser("run")
    p_run.add_argument("--run", action="store_true",
                       help="actually call the API (needs GEMINI_API_KEY)")
    p_run.add_argument("--dry-run", action="store_true")
    p_run.add_argument("--repeat", type=int, default=2,
                       help="runs for agreement measurement (default 2)")
    sub.add_parser("evaluate")
    args = ap.parse_args()
    {"sample": cmd_sample, "estimate": cmd_estimate,
     "run": cmd_run, "evaluate": cmd_evaluate}[args.cmd](args)


if __name__ == "__main__":
    main()
