from __future__ import annotations

from typing import Any

import pytest

from app.solver import HighsSolver


def _meas(mid: str, value: float, unit: str) -> dict[str, Any]:
    return {
        "id": mid,
        "value": value,
        "unit": unit,
        "provenance": {"source_type": "user_confirmed", "source_ref": f"src_{mid}"},
    }


@pytest.mark.parametrize("cap", [float(i) for i in range(5, 155, 5)])
def test_golden_corpus_lp_30_cases_repeatable(cap: float) -> None:
    req = {
        "schema_version": "or.solve-request.v1",
        "request_id": f"golden-lp-{int(cap)}",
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
            "max_magnitude": 1e9,
            "seed": 7,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": [],
            "scenario_ids": [],
        },
        "problem_spec": {
            "schema_version": "or.problem-spec.v1",
            "problem_id": f"p_lp_{int(cap)}",
            "family": "allocation_lp",
            "assumptions": [],
            "scenarios": [],
            "model": {
                "variables": [
                    {
                        "id": "x1",
                        "kind": "continuous",
                        "unit": "item",
                        "lower_bound": _meas("lb1", 0, "item"),
                        "upper_bound": _meas("ub1", cap, "item"),
                    },
                ],
                "objective": {
                    "sense": "maximize",
                    "unit": "USD",
                    "terms": [{"variable_id": "x1", "coefficient": _meas("c1", 2.5, "USD/item")}],
                },
                "constraints": [],
            },
        },
    }
    solver = HighsSolver()
    r1 = solver.solve(req)
    r2 = solver.solve(req)
    assert r1["status"] == "OPTIMAL"
    assert r1["solution"] == r2["solution"]
    assert r1["solution"]["objective"] == pytest.approx(2.5 * cap)


@pytest.mark.parametrize("budget", [float(i) for i in range(1, 31)])
def test_golden_corpus_mip_30_cases_repeatable(budget: float) -> None:
    req = {
        "schema_version": "or.solve-request.v1",
        "request_id": f"golden-mip-{int(budget)}",
        "spec_digest": "a" * 64,
        "model": {
            "key": "portfolio_mip_default",
            "version": "1.0.0",
            "solver_profile_digest": "b" * 64,
        },
        "limits": {
            "deadline_ms": 5000,
            "max_variables": 50,
            "max_constraints": 100,
            "max_magnitude": 1e9,
            "seed": 7,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": [],
            "scenario_ids": [],
        },
        "problem_spec": {
            "schema_version": "or.problem-spec.v1",
            "problem_id": f"p_mip_{int(budget)}",
            "family": "portfolio_mip",
            "assumptions": [],
            "scenarios": [],
            "model": {
                "objective_sense": "maximize",
                "objective_unit": "USD",
                "selection": {"mode": "at_most", "count": 2},
                "alternatives": [
                    {
                        "id": "a1",
                        "objective_contribution": _meas("v1", 50, "USD"),
                        "eligible": True,
                        "requires": [],
                        "resources": [{"resource_id": "r1", "consumption": _meas("u1", 2, "hour")}],
                    },
                    {
                        "id": "a2",
                        "objective_contribution": _meas("v2", 80, "USD"),
                        "eligible": True,
                        "requires": [],
                        "resources": [{"resource_id": "r1", "consumption": _meas("u2", 4, "hour")}],
                    },
                ],
                "resource_constraints": [
                    {
                        "id": "r1",
                        "sense": "le",
                        "unit": "hour",
                        "rhs": _meas("rhs1", budget, "hour"),
                    },
                ],
            },
        },
    }
    solver = HighsSolver()
    r1 = solver.solve(req)
    r2 = solver.solve(req)
    assert r1["status"] == "OPTIMAL"
    assert r1["solution"] == r2["solution"]


@pytest.mark.parametrize("w1", [round(0.03 * i, 2) for i in range(1, 31)])
def test_golden_corpus_wsm_30_cases_repeatable(w1: float) -> None:
    w2 = 1.0 - w1 if w1 < 1.0 else 0.01
    req = {
        "schema_version": "or.solve-request.v1",
        "request_id": f"golden-wsm-{int(round(w1 * 10))}",
        "spec_digest": "a" * 64,
        "model": {"key": "mcda_wsm_default", "version": "1.0.0", "solver_profile_digest": "b" * 64},
        "limits": {
            "deadline_ms": 5000,
            "max_variables": 50,
            "max_constraints": 100,
            "max_magnitude": 1e9,
            "seed": 7,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": [],
            "scenario_ids": [],
        },
        "problem_spec": {
            "schema_version": "or.problem-spec.v1",
            "problem_id": "p_wsm",
            "family": "mcda_wsm",
            "assumptions": [],
            "scenarios": [],
            "model": {
                "missing_value_policy": "reject",
                "constant_criterion_policy": "exclude",
                "criteria": [
                    {
                        "id": "c1",
                        "direction": "benefit",
                        "unit": "score",
                        "weight": _meas("w1", w1, "1"),
                        "normalization": "min_max",
                    },
                    {
                        "id": "c2",
                        "direction": "cost",
                        "unit": "USD",
                        "weight": _meas("w2", w2, "1"),
                        "normalization": "min_max",
                    },
                ],
                "alternatives": [
                    {
                        "id": "alt_1",
                        "scores": [
                            {
                                "criterion_id": "c1",
                                "input_id": "i1",
                                "value": 8,
                                "unit": "score",
                                "provenance": {"source_type": "user_confirmed", "source_ref": "s1"},
                            },
                            {
                                "criterion_id": "c2",
                                "input_id": "i2",
                                "value": 40,
                                "unit": "USD",
                                "provenance": {"source_type": "user_confirmed", "source_ref": "s2"},
                            },
                        ],
                    },
                    {
                        "id": "alt_2",
                        "scores": [
                            {
                                "criterion_id": "c1",
                                "input_id": "i3",
                                "value": 6,
                                "unit": "score",
                                "provenance": {"source_type": "user_confirmed", "source_ref": "s3"},
                            },
                            {
                                "criterion_id": "c2",
                                "input_id": "i4",
                                "value": 20,
                                "unit": "USD",
                                "provenance": {"source_type": "user_confirmed", "source_ref": "s4"},
                            },
                        ],
                    },
                ],
            },
        },
    }
    solver = HighsSolver()
    r1 = solver.solve(req)
    r2 = solver.solve(req)
    assert r1["status"] == "FEASIBLE"
    assert r1["solution"] == r2["solution"]
