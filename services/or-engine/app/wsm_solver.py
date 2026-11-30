from __future__ import annotations

import math
import time
from typing import Any

from app.solver import SolverError

WSM_ABS_TOL = 1e-8
WSM_REL_TOL = 1e-9
WSM_TIE_TOL = 1e-8


def _wsm_tolerance(left: float, right: float) -> float:
    return WSM_ABS_TOL + WSM_REL_TOL * max(abs(left), abs(right))


def solve_mcda_wsm(request: dict[str, Any]) -> dict[str, Any]:
    started = time.monotonic()
    spec = request["problem_spec"]
    model = spec["model"]
    criteria: list[dict[str, Any]] = model["criteria"]
    alternatives: list[dict[str, Any]] = model["alternatives"]
    constant_policy: str = model["constant_criterion_policy"]

    score_lookup: dict[tuple[str, str], float] = {}
    for alt in alternatives:
        aid = alt["id"]
        for entry in alt["scores"]:
            raw = entry["value"]
            if raw is None and entry.get("imputation") is not None:
                raw = entry["imputation"]["value"]
            if raw is None:
                raise SolverError("missing criterion score")
            val = float(raw)
            if not math.isfinite(val):
                raise SolverError("non-finite score")
            score_lookup[(aid, entry["criterion_id"])] = val

    active_criteria: list[tuple[dict[str, Any], list[float], bool]] = []
    for crit in criteria:
        cid = crit["id"]
        vals: list[float] = []
        for alt in alternatives:
            key = (alt["id"], cid)
            if key not in score_lookup:
                raise SolverError("missing criterion score")
            vals.append(score_lookup[key])
        is_constant = all(v == vals[0] for v in vals)
        if is_constant:
            if constant_policy == "reject":
                raise SolverError("constant criterion rejected")
            if constant_policy == "exclude":
                continue
        active_criteria.append((crit, vals, is_constant))

    if not active_criteria:
        raise SolverError("no active criteria")

    weight_sum = sum(float(c["weight"]["value"]) for c, _, _ in active_criteria)
    if weight_sum <= 0 or not math.isfinite(weight_sum):
        raise SolverError("invalid weights")

    totals: dict[str, float] = {alt["id"]: 0.0 for alt in alternatives}
    for crit, vals, is_constant in active_criteria:
        cid = crit["id"]
        norm = crit["normalization"]
        direction = crit["direction"]
        weight = float(crit["weight"]["value"]) / weight_sum
        c_min = min(vals)
        c_max = max(vals)
        lb = float(crit["lower_bound"]["value"]) if "lower_bound" in crit else None
        ub = float(crit["upper_bound"]["value"]) if "upper_bound" in crit else None

        for alt in alternatives:
            aid = alt["id"]
            x = score_lookup[(aid, cid)]
            if lb is not None and x < lb:
                raise SolverError("score below lower_bound")
            if ub is not None and x > ub:
                raise SolverError("score above upper_bound")

            if is_constant:
                normalized = 1.0 if constant_policy == "equal_score" else 0.0
            elif norm == "min_max":
                span = c_max - c_min
                normalized = (x - c_min) / span if direction == "benefit" else (c_max - x) / span
            elif norm == "range":
                if lb is None or ub is None or ub <= lb:
                    raise SolverError("invalid range bounds")
                span_b = ub - lb
                normalized = (x - lb) / span_b if direction == "benefit" else (ub - x) / span_b
            elif norm == "ratio":
                if x <= 0 or c_min <= 0 or c_max <= 0:
                    raise SolverError("ratio requires positive values")
                normalized = x / c_max if direction == "benefit" else c_min / x
            else:
                raise SolverError("unsupported normalization")

            totals[aid] += weight * normalized

    # Group ties using the verifier's exact tolerance & tie-group code-point order.
    by_score = sorted(totals.items(), key=lambda item: (-item[1], item[0]))
    ranked: list[dict[str, Any]] = []
    start = 0
    while start < len(by_score):
        anchor = by_score[start][1]
        end = start + 1
        while (
            end < len(by_score)
            and abs(anchor - by_score[end][1])
            <= _wsm_tolerance(anchor, by_score[end][1]) + WSM_TIE_TOL
        ):
            end += 1
        rank = start + 1
        tie_group = sorted(by_score[start:end], key=lambda item: item[0])
        for aid, score in tie_group:
            ranked.append({"alternative_id": aid, "score": score, "rank": rank})
        start = end

    elapsed = min(300_000, int((time.monotonic() - started) * 1000))
    return {
        "schema_version": "or.solver-response.v1",
        "request_id": request["request_id"],
        "model_key": request["model"]["key"],
        "model_version": request["model"]["version"],
        "status": "FEASIBLE",
        "duration_ms": elapsed,
        "solution": {
            "family": "mcda_wsm",
            "ranked_alternatives": ranked,
        },
    }
