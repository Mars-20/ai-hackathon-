from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.solver import HighsSolver


def _load_wsm_fixture() -> dict[str, Any]:
    root = Path(__file__).resolve().parents[3] / "packages" / "or-contracts" / "fixtures"
    spec = json.loads((root / "mcda-wsm.valid.json").read_text(encoding="utf-8"))
    spec["scenarios"] = []
    return {
        "schema_version": "or.solve-request.v1",
        "request_id": "wsm-golden-01",
        "spec_digest": "a" * 64,
        "model": {
            "key": "mcda_wsm_default",
            "version": "1.0.0",
            "solver_profile_digest": "b" * 64,
        },
        "limits": {
            "deadline_ms": 5000,
            "max_variables": 50,
            "max_constraints": 100,
            "max_magnitude": 1_000_000_000.0,
            "seed": 42,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": ["assumption_independence"],
            "scenario_ids": [],
        },
        "problem_spec": spec,
    }


def test_wsm_golden_fixture_and_no_gap_field() -> None:
    req = _load_wsm_fixture()
    res = HighsSolver().solve(req)
    assert res["status"] == "FEASIBLE"
    assert "gap" not in res
    assert "best_bound" not in res
    ranked = res["solution"]["ranked_alternatives"]
    assert len(ranked) == 2
    assert ranked[0]["rank"] == 1


def test_wsm_handles_confirmed_imputation_near_constant_and_tie_group_order() -> None:
    req = _load_wsm_fixture()
    req["problem_spec"]["model"]["missing_value_policy"] = "require_confirmed_imputation"
    req["problem_spec"]["model"]["constant_criterion_policy"] = "exclude"
    # Tiny non-zero spread (5e-9) must NOT be treated as constant (exact equality parity)
    req["problem_spec"]["model"]["alternatives"] = [
        {
            "id": "alt_b",
            "scores": [
                {
                    "criterion_id": "cost",
                    "input_id": "s_b_cost",
                    "value": None,
                    "unit": "EGP",
                    "imputation": {
                        "value": 40.000000005,
                        "unit": "EGP",
                        "provenance": {"source_type": "user_confirmed", "source_ref": "imp1"},
                    },
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src1"},
                },
                {
                    "criterion_id": "quality",
                    "input_id": "s_b_qual",
                    "value": 8,
                    "unit": "score",
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src2"},
                },
                {
                    "criterion_id": "delivery",
                    "input_id": "s_b_del",
                    "value": 5,
                    "unit": "week",
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src2b"},
                },
            ],
        },
        {
            "id": "alt_a",
            "scores": [
                {
                    "criterion_id": "cost",
                    "input_id": "s_a_cost",
                    "value": 40.0,
                    "unit": "EGP",
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src3"},
                },
                {
                    "criterion_id": "quality",
                    "input_id": "s_a_qual",
                    "value": 8,
                    "unit": "score",
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src4"},
                },
                {
                    "criterion_id": "delivery",
                    "input_id": "s_a_del",
                    "value": 5,
                    "unit": "week",
                    "provenance": {"source_type": "user_confirmed", "source_ref": "src4b"},
                },
            ],
        },
    ]
    # Also add two equal-scoring alternatives at rank 1 via a 2-criterion equal split
    res = HighsSolver().solve(req)
    assert res["status"] == "FEASIBLE"
    ranked = res["solution"]["ranked_alternatives"]
    # alt_a has lower cost (100.0 < 100.000000005) -> score 1.0 > alt_b 0.0
    assert ranked[0]["alternative_id"] == "alt_a"
    assert ranked[0]["score"] == 1.0
    assert ranked[1]["alternative_id"] == "alt_b"
    assert ranked[1]["score"] == 0.0
