from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.solver import HighsSolver


def _load_mip_fixture() -> dict[str, Any]:
    root = Path(__file__).resolve().parents[3] / "packages" / "or-contracts" / "fixtures"
    spec = json.loads((root / "portfolio-mip.valid.json").read_text(encoding="utf-8"))
    return {
        "schema_version": "or.solve-request.v1",
        "request_id": "mip-golden-01",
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
            "max_magnitude": 1_000_000_000.0,
            "seed": 42,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": ["assumption_set_complete"],
            "scenario_ids": [],
        },
        "problem_spec": spec,
    }


def test_mip_golden_fixture_and_dependencies() -> None:
    req = _load_mip_fixture()
    res = HighsSolver().solve(req)
    assert res["status"] == "OPTIMAL"
    assert res["gap"] == 0.0
    # project_a (120, 4h) + project_c (75, 2h, requires project_a) = 195, 6h <= 6h
    assert res["solution"]["objective"] == 195.0
    assert sorted(res["solution"]["selected_alternative_ids"]) == ["project_a", "project_c"]


def test_mip_infeasible_when_exactly_k_exceeds_budget() -> None:
    req = _load_mip_fixture()
    req["problem_spec"]["model"]["selection"] = {"mode": "exactly", "count": 3}
    res = HighsSolver().solve(req)
    assert res["status"] == "INFEASIBLE"
    assert "solution" not in res


def test_mip_timeout_with_nonfinite_dual_bound_omits_best_bound(monkeypatch: Any) -> None:
    from types import SimpleNamespace

    import highspy

    real_highs: Any = highspy.Highs

    class TimeoutNoBoundHighs:
        def __init__(self) -> None:
            self.inner = real_highs()

        def __getattr__(self, name: str) -> Any:
            return getattr(self.inner, name)

        def getModelStatus(self) -> Any:
            return highspy.HighsModelStatus.kTimeLimit

        def getInfo(self) -> Any:
            return SimpleNamespace(
                primal_solution_status=highspy.kSolutionStatusFeasible,
                mip_dual_bound=float("inf"),
            )

        def getSolution(self) -> Any:
            return SimpleNamespace(value_valid=True, col_value=[1.0, 0.0, 0.0])

        def getObjectiveValue(self) -> float:
            return 120.0

    monkeypatch.setattr(highspy, "Highs", TimeoutNoBoundHighs)
    res = HighsSolver().solve(_load_mip_fixture())
    assert res["status"] == "TIMEOUT_WITH_FEASIBLE"
    assert res["incumbent_objective"] == 120.0
    assert "best_bound" not in res
    assert "gap" not in res
