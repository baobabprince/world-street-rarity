#!/usr/bin/env python3
"""Expand the #11 classification pilot to a $5 total budget.

Pilot already spent $1.28 (paid portion). This run may spend at most
$3.72 more: hard stop, estimated cost reserved before every batch,
actual token cost charged after. Single run (agreement already proven
at 0.983). Names: shared names (>=2 cities) not yet classified, most
frequent first. Checkpoint: data/classify_pilot/results_expand.jsonl,
resumable. Ledger: data/classify_pilot/expand_ledger.json.
"""
from __future__ import annotations

import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import classify_pilot as cp

OUT = cp.OUT
CKPT = OUT / "results_expand.jsonl"
LEDGER = OUT / "expand_ledger.json"
import os
SPENT_BEFORE_USD = float(os.environ.get("SPENT_BEFORE_USD", "1.28"))
TOTAL_BUDGET_USD = 5.00
REMAINING_USD = TOTAL_BUDGET_USD - SPENT_BEFORE_USD   # 3.72
EST_TOKENS_PER_NAME = 190        # measured ~171-174; padded for safety
WORKERS = 4

lock = threading.Lock()
state = {"reserved_usd": 0.0, "spent_usd": 0.0, "tokens": 0, "names": 0}


def est_cost(n: int) -> float:
    return n * EST_TOKENS_PER_NAME / 1_000_000 * cp.PRICE_PER_MTOK


def classified_displays() -> set[str]:
    done = set()
    for name in ("results_run1.jsonl", "results_expand.jsonl"):
        path = OUT / name
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    done.add(json.loads(line)["display"])
    return done


def main() -> None:
    names = cp.load_names()
    done = classified_displays()
    pending = sorted(
        (r for r in names.values() if r["display"] not in done),
        key=lambda r: (-r["cities"], r["display"]))
    # How many fit in the remaining budget at the padded estimate?
    max_names = int(REMAINING_USD / est_cost(1))
    seen: set[str] = set()
    todo = []
    for r in pending:
        if r["display"] not in seen:
            seen.add(r["display"])
            todo.append(r["display"])
        if len(todo) >= max_names:
            break
    print(f"shared names {len(names)}, already classified displays "
          f"{len(done)}, pending {len(pending)}", flush=True)
    print(f"budget remaining ${REMAINING_USD:.2f} -> up to {max_names} "
          f"names at {EST_TOKENS_PER_NAME} tok/name est; "
          f"todo {len(todo)}, min cities in todo "
          f"{pending[len(todo)-1]['cities'] if todo else '-'}", flush=True)

    batches = [todo[i:i + cp.BATCH] for i in range(0, len(todo), cp.BATCH)]
    fh = CKPT.open("a", encoding="utf-8")

    def work(batch: list[str]) -> int:
        with lock:
            if state["spent_usd"] + state["reserved_usd"] + est_cost(len(batch)) > REMAINING_USD:
                return 0
            state["reserved_usd"] += est_cost(len(batch))
        answers, tokens = cp.run_batch(batch)
        actual = tokens / 1_000_000 * cp.PRICE_PER_MTOK
        with lock:
            state["reserved_usd"] -= est_cost(len(batch))
            state["spent_usd"] += actual
            state["tokens"] += tokens
            state["names"] += len(answers)
            for display, ans in answers.items():
                fh.write(json.dumps({"display": display, **ans},
                                    ensure_ascii=False) + "\n")
            fh.flush()
            print(f"  {state['names']}/{len(todo)} tokens={state['tokens']} "
                  f"spent=${state['spent_usd']:.4f} "
                  f"(total pilot ${SPENT_BEFORE_USD + state['spent_usd']:.4f})",
                  flush=True)
            LEDGER.write_text(json.dumps({
                "spent_before_usd": SPENT_BEFORE_USD,
                "expand_spent_usd": round(state["spent_usd"], 4),
                "total_pilot_usd": round(SPENT_BEFORE_USD + state["spent_usd"], 4),
                "expand_tokens": state["tokens"],
                "expand_names": state["names"],
            }, indent=2), encoding="utf-8")
        return len(answers)

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = [pool.submit(work, b) for b in batches]
        for fut in as_completed(futures):
            fut.result()
    fh.close()
    print(f"done. expand names={state['names']} tokens={state['tokens']} "
          f"spent=${state['spent_usd']:.4f} "
          f"total pilot=${SPENT_BEFORE_USD + state['spent_usd']:.4f}",
          flush=True)


if __name__ == "__main__":
    main()
