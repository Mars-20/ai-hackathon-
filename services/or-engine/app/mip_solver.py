from __future__ import annotations

import math
import time
from typing import Any

import highspy

from app.solver import SolverCancellation


def solve_portfolio_mip(
    request: dict[str, Any],
    max_deadline_ms: int = 20_000,
    cancellation: SolverCancellation | None = None,
) -> dict[str, Any]:
    spec = request["problem_spec"]
    model = spec["model"]
    limits = request["limits"]
    max_magnitude = float(limits["max_magnitude"])
    deadline = min(int(limits["deadline_ms"]), max_deadline_ms)
    alternatives = model["alternatives"]
    selection = model["selection"]
    resources = model["resource_constraints"]

    highs = highspy.Highs()  # type: ignore[no-untyped-call]
    if cancellation is not None:
        cancellation.bind(highs)
    highs.setOptionValue("output_flag", False)
    highs.setOptionValue("threads", 1)
    highs.setOptionValue("random_seed", max(0, min(int(limits["seed"]), 2_147_483_647)))
    highs.setOptionValue("mip_rel_gap", 0.0)
    highs.setOptionValue("mip_abs_gap", 1e-9)
    highs.setOptionValue("time_limit", max(0.05, deadline / 1000.0))

    var_by_id: dict[str, Any] = {}
    obj_by_id: dict[str, float] = {}
    for alt in alternatives:
        aid = alt["id"]
        obj_val = float(alt["objective_contribution"]["value"])
        obj_by_id[aid] = obj_val
        ub = 1.0 if alt.get("eligible", True) else 0.0
        var_by_id[aid] = highs.addVariable(
            lb=0.0, ub=ub, obj=obj_val, type=highspy.HighsVarType.kInteger, name=aid
        )

    for alt in alternatives:
        for req_id in alt.get("requires", []):
            if req_id in var_by_id:
                highs.addConstr(var_by_id[alt["id"]] - var_by_id[req_id] <= 0)

    sel_sum = sum((var_by_id[a["id"]] for a in alternatives), start=0)
    if selection["mode"] == "exactly":
        highs.addConstr(sel_sum == float(selection["count"]))
    else:
        highs.addConstr(sel_sum <= float(selection["count"]))

    for rc in resources:
        rc_id = rc["id"]
        rhs = float(rc["rhs"]["value"])
        terms = []
        for alt in alternatives:
            for res in alt.get("resources", []):
                if res["resource_id"] == rc_id:
                    terms.append(float(res["consumption"]["value"]) * var_by_id[alt["id"]])
        expr = sum(terms, start=0)
        if rc["sense"] == "le":
            highs.addConstr(expr <= rhs, name=rc_id)
        elif rc["sense"] == "ge":
            highs.addConstr(expr >= rhs, name=rc_id)
        else:
            highs.addConstr(expr == rhs, name=rc_id)

    if model["objective_sense"] == "maximize":
        highs.maximize()
    else:
        highs.minimize()

    started = time.monotonic()
    highs.run()
    elapsed = min(300_000, int((time.monotonic() - started) * 1000))

    if cancellation is not None and cancellation.cancelled:
        return _mip_failure(request, "CANCELLED", elapsed)

    status = highs.getModelStatus()
    info = highs.getInfo()

    if status == highspy.HighsModelStatus.kOptimal:
        sol = highs.getSolution()
        obj_val = float(highs.getObjectiveValue())
        if not math.isfinite(obj_val) or abs(obj_val) > max_magnitude:
            return _mip_failure(request, "NUMERICAL_ERROR", elapsed)
        selected = [alt["id"] for idx, alt in enumerate(alternatives) if sol.col_value[idx] > 0.5]
        # Second-stage deterministic lexicographic tie-break
        tie_selected = _mip_lexicographic_tie_break(
            alternatives=alternatives,
            selection=selection,
            resources=resources,
            objective_sense=model["objective_sense"],
            obj_by_id=obj_by_id,
            optimal_obj=obj_val,
            seed=int(limits["seed"]),
            remaining_ms=max(100, min(2000, deadline - elapsed)),
        )
        if tie_selected is not None:
            selected = tie_selected
        bound = float(info.mip_dual_bound) if math.isfinite(float(info.mip_dual_bound)) else obj_val
        return {
            "schema_version": "or.solver-response.v1",
            "request_id": request["request_id"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "status": "OPTIMAL",
            "duration_ms": min(300_000, int((time.monotonic() - started) * 1000)),
            "incumbent_objective": obj_val,
            "best_bound": bound,
            "gap": 0.0,
            "solution": {
                "family": "portfolio_mip",
                "objective": obj_val,
                "selected_alternative_ids": selected,
            },
        }

    if status == highspy.HighsModelStatus.kTimeLimit:
        sol = highs.getSolution()
        obj_val = float(highs.getObjectiveValue())
        if (
            info.primal_solution_status == highspy.kSolutionStatusFeasible
            and sol.value_valid
            and math.isfinite(obj_val)
            and abs(obj_val) <= max_magnitude
        ):
            selected = [
                alt["id"] for idx, alt in enumerate(alternatives) if sol.col_value[idx] > 0.5
            ]
            bound = float(info.mip_dual_bound)
            response: dict[str, Any] = {
                "schema_version": "or.solver-response.v1",
                "request_id": request["request_id"],
                "model_key": request["model"]["key"],
                "model_version": request["model"]["version"],
                "status": "TIMEOUT_WITH_FEASIBLE",
                "duration_ms": elapsed,
                "incumbent_objective": obj_val,
                "solution": {
                    "family": "portfolio_mip",
                    "objective": obj_val,
                    "selected_alternative_ids": selected,
                },
            }
            if math.isfinite(bound):
                abs_gap = abs(bound - obj_val)
                rel_gap = abs_gap if abs(obj_val) <= 1e-8 else abs_gap / abs(obj_val)
                response["best_bound"] = bound
                if math.isfinite(rel_gap):
                    response["gap"] = rel_gap
            return response
        return _mip_failure(request, "TIMEOUT_NO_SOLUTION", elapsed)

    if status == highspy.HighsModelStatus.kInfeasible:
        return _mip_failure(request, "INFEASIBLE", elapsed)
    return _mip_failure(request, "NUMERICAL_ERROR", elapsed)


def _mip_lexicographic_tie_break(
    *,
    alternatives: list[dict[str, Any]],
    selection: dict[str, Any],
    resources: list[dict[str, Any]],
    objective_sense: str,
    obj_by_id: dict[str, float],
    optimal_obj: float,
    seed: int,
    remaining_ms: int,
) -> list[str] | None:
    if not alternatives or remaining_ms < 50:
        return None
    sorted_ids = sorted(a["id"] for a in alternatives)
    rank_map = {aid: 1.0 / (2.0 ** min(rank, 30)) for rank, aid in enumerate(sorted_ids)}
    tol = 1e-8 * max(1.0, abs(optimal_obj))

    highs = highspy.Highs()  # type: ignore[no-untyped-call]
    highs.setOptionValue("output_flag", False)
    highs.setOptionValue("threads", 1)
    highs.setOptionValue("random_seed", max(0, min(seed, 2_147_483_647)))
    highs.setOptionValue("time_limit", remaining_ms / 1000.0)

    var_by_id = {
        alt["id"]: highs.addVariable(
            lb=0.0,
            ub=1.0 if alt.get("eligible", True) else 0.0,
            obj=rank_map[alt["id"]],
            type=highspy.HighsVarType.kInteger,
            name=alt["id"],
        )
        for alt in alternatives
    }
    for alt in alternatives:
        for req_id in alt.get("requires", []):
            if req_id in var_by_id:
                highs.addConstr(var_by_id[alt["id"]] - var_by_id[req_id] <= 0)
    sel_sum = sum((var_by_id[a["id"]] for a in alternatives), start=0)
    if selection["mode"] == "exactly":
        highs.addConstr(sel_sum == float(selection["count"]))
    else:
        highs.addConstr(sel_sum <= float(selection["count"]))
    for rc in resources:
        rc_id = rc["id"]
        rhs = float(rc["rhs"]["value"])
        terms = []
        for alt in alternatives:
            for res in alt.get("resources", []):
                if res["resource_id"] == rc_id:
                    terms.append(float(res["consumption"]["value"]) * var_by_id[alt["id"]])
        expr = sum(terms, start=0)
        if rc["sense"] == "le":
            highs.addConstr(expr <= rhs)
        elif rc["sense"] == "ge":
            highs.addConstr(expr >= rhs)
        else:
            highs.addConstr(expr == rhs)

    obj_expr = sum((obj_by_id[a["id"]] * var_by_id[a["id"]] for a in alternatives), start=0)
    if objective_sense == "maximize":
        highs.addConstr(obj_expr >= optimal_obj - tol)
    else:
        highs.addConstr(obj_expr <= optimal_obj + tol)
    highs.maximize()
    highs.run()
    if highs.getModelStatus() != highspy.HighsModelStatus.kOptimal:
        return None
    sol = highs.getSolution()
    return [alt["id"] for idx, alt in enumerate(alternatives) if sol.col_value[idx] > 0.5]


def _mip_failure(request: dict[str, Any], status: str, duration_ms: int) -> dict[str, Any]:
    return {
        "schema_version": "or.solver-response.v1",
        "request_id": request["request_id"],
        "model_key": request["model"]["key"],
        "model_version": request["model"]["version"],
        "status": status,
        "duration_ms": duration_ms,
    }
