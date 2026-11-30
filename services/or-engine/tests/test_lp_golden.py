from __future__ import annotations

import copy
import time
from typing import Any

from app.solver import HighsSolver


def _base_lp_request(
    *,
    variables: list[dict[str, Any]],
    objective_terms: list[dict[str, Any]],
    constraints: list[dict[str, Any]],
    sense: str = "maximize",
    request_id: str = "lp-golden-01",
    seed: int = 42,
) -> dict[str, Any]:
    return {
        "schema_version": "or.solve-request.v1",
        "request_id": request_id,
        "idempotency_key": f"idem-{request_id}",
        "spec_digest": "a" * 64,
        "model": {
            "key": "allocation_lp_default",
            "version": "1.0.0",
            "solver_profile_digest": "b" * 64,
        },
        "limits": {
            "deadline_ms": 5000,
            "max_variables": 50,
            "max_constraints": 100,
            "max_magnitude": 1_000_000_000.0,
            "seed": seed,
            "threads": 1,
        },
        "confirmation": {
            "digest": "c" * 64,
            "assumption_ids": [],
            "scenario_ids": [],
        },
        "problem_spec": {
            "schema_version": "or.problem-spec.v1",
            "problem_id": request_id,
            "family": "allocation_lp",
            "assumptions": [],
            "scenarios": [],
            "model": {
                "variables": variables,
                "objective": {
                    "sense": sense,
                    "unit": "USD",
                    "terms": objective_terms,
                },
                "constraints": constraints,
            },
        },
    }


def _meas(mid: str, value: float, unit: str = "USD") -> dict[str, Any]:
    return {
        "id": mid,
        "value": value,
        "unit": unit,
        "provenance": {"source_type": "user_confirmed", "source_ref": f"src_{mid}"},
    }


def test_lp_tied_optimum_lexicographic_tie_break_is_deterministic() -> None:
    req = _base_lp_request(
        request_id="lp-tied-opt",
        variables=[
            {
                "id": "x_a",
                "unit": "item",
                "lower_bound": _meas("lb_a", 0, "item"),
                "upper_bound": _meas("ub_a", 10, "item"),
            },
            {
                "id": "x_b",
                "unit": "item",
                "lower_bound": _meas("lb_b", 0, "item"),
                "upper_bound": _meas("ub_b", 10, "item"),
            },
        ],
        objective_terms=[
            {"variable_id": "x_a", "coefficient": _meas("c_a", 10, "USD/item")},
            {"variable_id": "x_b", "coefficient": _meas("c_b", 10, "USD/item")},
        ],
        constraints=[
            {
                "id": "c_total",
                "sense": "le",
                "unit": "item",
                "terms": [
                    {"variable_id": "x_a", "coefficient": _meas("a1", 1, "1")},
                    {"variable_id": "x_b", "coefficient": _meas("a2", 1, "1")},
                ],
                "rhs": _meas("rhs_total", 10, "item"),
            }
        ],
    )
    solver = HighsSolver()
    first = solver.solve(copy.deepcopy(req))
    second = solver.solve(copy.deepcopy(req))
    assert first["status"] == "OPTIMAL"
    assert first["solution"]["objective"] == 100.0
    assert first["solution"]["variables"] == second["solution"]["variables"]
    # Lexicographic tie-break maximizes earlier variable IDs first (x_a before x_b)
    vals = {v["id"]: v["value"] for v in first["solution"]["variables"]}
    assert vals["x_a"] == 10.0
    assert vals["x_b"] == 0.0


def test_lp_dual_ranges_and_sensitivity_analysis() -> None:
    req = _base_lp_request(
        request_id="lp-sensitivity",
        variables=[
            {
                "id": "x_1",
                "unit": "item",
                "lower_bound": _meas("lb_1", 0, "item"),
                "upper_bound": _meas("ub_1", 100, "item"),
            },
            {
                "id": "x_2",
                "unit": "item",
                "lower_bound": _meas("lb_2", 0, "item"),
                "upper_bound": _meas("ub_2", 100, "item"),
            },
        ],
        objective_terms=[
            {"variable_id": "x_1", "coefficient": _meas("c_1", 40, "USD/item")},
            {"variable_id": "x_2", "coefficient": _meas("c_2", 30, "USD/item")},
        ],
        constraints=[
            {
                "id": "labor",
                "sense": "le",
                "unit": "hour",
                "terms": [
                    {"variable_id": "x_1", "coefficient": _meas("l1", 2, "hour/item")},
                    {"variable_id": "x_2", "coefficient": _meas("l2", 1, "hour/item")},
                ],
                "rhs": _meas("rhs_labor", 100, "hour"),
            },
            {
                "id": "material",
                "sense": "le",
                "unit": "kg",
                "terms": [
                    {"variable_id": "x_1", "coefficient": _meas("m1", 1, "kg/item")},
                    {"variable_id": "x_2", "coefficient": _meas("m2", 1, "kg/item")},
                ],
                "rhs": _meas("rhs_mat", 80, "kg"),
            },
        ],
    )
    solver = HighsSolver()
    analysis = solver.analyze_lp_sensitivity(
        req,
        ranges=[
            {
                "target_type": "constraint_rhs",
                "target_id": "labor",
                "min_value": 80.0,
                "max_value": 160.0,
            },
            {
                "target_type": "objective_coefficient",
                "target_id": "x_1",
                "min_value": 20.0,
                "max_value": 70.0,
            },
        ],
    )
    assert analysis["status"] == "OPTIMAL"
    assert abs(analysis["base_objective"] - 2600.0) < 1e-6
    assert "labor" in analysis["duals"]
    assert abs(analysis["duals"]["labor"]["shadow_price"] - 10.0) < 1e-6
    assert len(analysis["sweeps"]) == 2
    labor_sweep = analysis["sweeps"][0]
    assert labor_sweep["target_id"] == "labor"
    assert labor_sweep["max_abs_objective_delta"] > 0


def test_lp_weighted_minimum_slack_relaxation() -> None:
    req = _base_lp_request(
        request_id="lp-infeasible-relax",
        variables=[
            {
                "id": "x_1",
                "kind": "continuous",
                "unit": "item",
                "lower_bound": _meas("lb_1", 0, "item"),
                "upper_bound": _meas("ub_1", 100, "item"),
            },
        ],
        objective_terms=[
            {"variable_id": "x_1", "coefficient": _meas("c_1", 10, "USD/item")},
        ],
        constraints=[
            {
                "id": "min_demand",
                "sense": "ge",
                "unit": "item",
                "terms": [{"variable_id": "x_1", "coefficient": _meas("d1", 1, "1")}],
                "rhs": _meas("rhs_demand", 15, "item"),
                "relaxation_policy": {
                    "priority_weight": _meas("w_demand", 2.0, "1"),
                    "max_violation": _meas("mv_demand", 10.0, "item"),
                },
            },
            {
                "id": "hard_cap",
                "sense": "le",
                "unit": "item",
                "terms": [{"variable_id": "x_1", "coefficient": _meas("h1", 1, "1")}],
                "rhs": _meas("rhs_cap", 10, "item"),
            },
        ],
    )
    solver = HighsSolver()
    base = solver.solve(req)
    assert base["status"] == "INFEASIBLE"
    relaxed = solver.solve_lp_relaxation(req)
    assert relaxed["status"] == "OPTIMAL"
    assert len(relaxed["relaxations"]) == 1
    assert relaxed["relaxations"][0]["constraint_id"] == "min_demand"
    assert abs(relaxed["relaxations"][0]["slack"] - 5.0) < 1e-6


def test_lp_corpus_latency_and_statuses() -> None:
    solver = HighsSolver()
    unbounded_req = _base_lp_request(
        request_id="lp-unbounded",
        variables=[{"id": "x_1", "unit": "item", "lower_bound": _meas("lb_1", 0, "item")}],
        objective_terms=[{"variable_id": "x_1", "coefficient": _meas("c_1", 5, "USD/item")}],
        constraints=[],
    )
    zero_obj_req = _base_lp_request(
        request_id="lp-zero-obj",
        variables=[
            {
                "id": "x_1",
                "unit": "item",
                "lower_bound": _meas("lb_1", 0, "item"),
                "upper_bound": _meas("ub_1", 5, "item"),
            }
        ],
        objective_terms=[{"variable_id": "x_1", "coefficient": _meas("c_1", 0, "USD/item")}],
        constraints=[],
    )
    started = time.monotonic()
    assert solver.solve(unbounded_req)["status"] == "UNBOUNDED"
    zero_res = solver.solve(zero_obj_req)
    assert zero_res["status"] == "OPTIMAL"
    assert zero_res["solution"]["objective"] == 0.0
    elapsed_ms = (time.monotonic() - started) * 1000
    assert elapsed_ms < 5000
