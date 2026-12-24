import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import classify_pilot as cp


def test_taxonomy_is_closed_and_defined():
    assert len(cp.CATEGORIES) == 13
    for cid, (label, definition, examples) in cp.CATEGORIES.items():
        assert label and definition and examples, cid


def test_budget_hard_cap():
    b = cp.Budget(cap_usd=5.0)
    b.check(49_000_000)          # $4.90 fits
    b.charge(49_000_000)
    try:
        b.check(2_000_000)       # would exceed $5
        raise AssertionError("cap not enforced")
    except SystemExit:
        pass
    assert abs(b.spent - 4.90) < 1e-9


def test_estimate_within_budget():
    e = cp.estimate(cp.SAMPLE_SIZE, repeats=2)
    assert e["est_cost_usd"] < cp.BUDGET_USD


def test_question_shape():
    q = cp.question_for("Rue de Paris")
    assert q["type"] == "choice"
    assert set(q["criteria"]) == set(cp.CATEGORIES)
    assert "Rue de Paris" in q["instructions"]


def test_evaluate_metrics():
    gold = [{"display": "A", "category": "person"},
            {"display": "B", "category": "flora"},
            {"display": "C", "category": "flora"},
            {"display": "D", "category": "person"}]
    results = {"A": {"choice": "person", "confidence": 0.99},
               "B": {"choice": "flora", "confidence": 0.9},
               "C": {"choice": "nature_cosmos", "confidence": 0.6},
               "D": {"choice": "person", "confidence": 0.8}}
    r = cp.evaluate(gold, results)
    assert r["n"] == 4 and r["accuracy"] == 0.75
    assert r["per_category"]["person"]["precision"] == 1.0
    assert r["per_category"]["flora"]["recall"] == 0.5
    assert r["top_confusions"][0] == {"gold": "flora",
                                      "pred": "nature_cosmos", "n": 1}
    assert r["thresholds"]["0.95"]["accuracy"] == 1.0
    assert 0 <= r["ece"] <= 1


def test_hand_gold_categories_valid():
    for _name, cat in cp.HAND_GOLD:
        assert cat in cp.CATEGORIES


def test_script_and_stratum():
    assert cp.script_group("רחוב הים") == "HEBREW"
    assert cp.script_group("Rue de Paris") == "LATIN"
    assert cp.freq_stratum(2) == "2"
    assert cp.freq_stratum(5) == "3-9"
    assert cp.freq_stratum(50) == "10+"


def test_expand_budget_math():
    import classify_expand as ce
    # $5 total, $1.28 already spent on the pilot's paid portion.
    assert abs(ce.REMAINING_USD - 3.72) < 1e-9
    # Padded estimate must cover the measured ~170 tokens/name.
    assert ce.EST_TOKENS_PER_NAME >= 180
    max_names = int(ce.REMAINING_USD / ce.est_cost(1))
    assert ce.est_cost(max_names) <= ce.REMAINING_USD
    assert 150_000 < max_names < 250_000
