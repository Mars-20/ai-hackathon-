from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import highspy
import pytest

from app.contracts import ContractValidator, load_contract_validator
from app.solver import HighsSolver, SolverCancellation, SolverError, map_lp_model

ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "packages" / "or-contracts"
FIXTURES = CONTRACTS / "fixtures"


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def bounded_request(validator: ContractValidator) -> dict[str, Any]:
    request = read_json(FIXTURES / "solve-request.valid.json")
    request["problem_spec"]["model"]["variables"][0]["upper_bound"] = {
        "id": "bread_max",
        "value": 100,
        "unit": "item",
        "provenance": {"source_type": "user_confirmed", "source_ref": "source_owner"},
    }
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["digest"] = validator.confirmation_digest(
        {
            "spec_digest": request["spec_digest"],
            "spec_version": request["confirmation"]["spec_version"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "assumption_ids": request["confirmation"]["assumption_ids"],
            "scenario_ids": request["confirmation"]["scenario_ids"],
        }
    )
    return validator.validate_solve_request(request)


@pytest.fixture(scope="module")
def validator() -> ContractValidator:
    return load_contract_validator(CONTRACTS)


def test_lp_builder_maps_continuous_lp_coefficients_and_constraints(
    validator: ContractValidator,
) -> None:
    spec = validator.validate_problem_spec(read_json(FIXTURES / "allocation-lp.valid.json"))
    model = map_lp_model(spec)
    assert model.variable_ids == ["bread", "cake"]
    assert model.objective_sense == "maximize"
    assert model.objective_coefficients == [100.0, 150.0]
    assert model.variable_lower_bounds == [0.0, 0.0]
    assert model.constraint_matrix == [[0.5, 1.2]]
    assert model.constraint_lower_bounds == [-float("inf")]
    assert model.constraint_upper_bounds == [80.0]


def test_highs_solver_returns_a_feasible_verified_shape_for_reference_lp(
    validator: ContractValidator,
) -> None:
    request = read_json(FIXTURES / "solve-request.valid.json")
    variable = request["problem_spec"]["model"]["variables"][0]
    variable["upper_bound"] = {
        "id": "bread_max",
        "value": 100,
        "unit": "item",
        "provenance": {"source_type": "user_confirmed", "source_ref": "source_owner"},
    }
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["digest"] = validator.confirmation_digest(
        {
            "spec_digest": request["spec_digest"],
            "spec_version": request["confirmation"]["spec_version"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "assumption_ids": request["confirmation"]["assumption_ids"],
            "scenario_ids": request["confirmation"]["scenario_ids"],
        }
    )
    validator.validate_solve_request(request)
    result = HighsSolver().solve(request)
    assert result["status"] == "OPTIMAL"
    assert result["solution"]["family"] == "allocation_lp"
    assert [item["id"] for item in result["solution"]["variables"]] == ["bread"]


def test_solver_rejects_unsupported_family_and_unknown_model(
    validator: ContractValidator,
) -> None:
    request = read_json(FIXTURES / "solve-request.valid.json")
    request["problem_spec"] = read_json(FIXTURES / "portfolio-mip.valid.json")
    request["model"]["key"] = "unknown_model_key"
    request["model"]["version"] = "1.0.0"
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["assumption_ids"] = [
        item["id"] for item in request["problem_spec"]["assumptions"]
    ]
    request["confirmation"]["scenario_ids"] = [
        item["id"] for item in request["problem_spec"]["scenarios"]
    ]
    request["confirmation"]["digest"] = validator.confirmation_digest(
        {
            "spec_digest": request["spec_digest"],
            "spec_version": request["confirmation"]["spec_version"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "assumption_ids": request["confirmation"]["assumption_ids"],
            "scenario_ids": request["confirmation"]["scenario_ids"],
        }
    )
    validator.validate_solve_request(request)
    with pytest.raises(SolverError):
        HighsSolver().solve(request)


def test_solver_honors_resource_deadline_and_threads_configuration() -> None:
    solver = HighsSolver(max_deadline_ms=100)
    assert solver.max_deadline_ms == 100
    assert solver.thread_count == 1


@pytest.mark.parametrize(
    ("model_status", "primal_status", "expected_status"),
    [
        (highspy.HighsModelStatus.kInfeasible, highspy.kSolutionStatusNone, "INFEASIBLE"),
        (highspy.HighsModelStatus.kUnbounded, highspy.kSolutionStatusNone, "UNBOUNDED"),
        (
            highspy.HighsModelStatus.kUnboundedOrInfeasible,
            highspy.kSolutionStatusNone,
            "UNKNOWN",
        ),
        (highspy.HighsModelStatus.kTimeLimit, highspy.kSolutionStatusNone, "TIMEOUT_NO_SOLUTION"),
        (
            highspy.HighsModelStatus.kTimeLimit,
            highspy.kSolutionStatusFeasible,
            "TIMEOUT_WITH_FEASIBLE",
        ),
        (highspy.HighsModelStatus.kSolveError, highspy.kSolutionStatusNone, "NUMERICAL_ERROR"),
    ],
)
def test_highs_statuses_map_to_contract_responses(
    monkeypatch: pytest.MonkeyPatch,
    validator: ContractValidator,
    model_status: highspy.HighsModelStatus,
    primal_status: highspy.SolutionStatus,
    expected_status: str,
) -> None:
    real_highs: Any = highspy.Highs

    class ControlledHighs:
        def __init__(self) -> None:
            self.inner = real_highs()

        def __getattr__(self, name: str) -> Any:
            return getattr(self.inner, name)

        def getModelStatus(self) -> highspy.HighsModelStatus:
            return model_status

        def getInfo(self) -> SimpleNamespace:
            return SimpleNamespace(primal_solution_status=primal_status)

    monkeypatch.setattr(highspy, "Highs", ControlledHighs)
    result = HighsSolver().solve(bounded_request(validator))
    assert result["status"] == expected_status
    validator.validate_solver_response(result)
    if expected_status == "TIMEOUT_WITH_FEASIBLE":
        assert result["incumbent_objective"] == result["solution"]["objective"]
    else:
        assert "solution" not in result


def test_highs_options_enforce_deadline_thread_count_and_seed(
    monkeypatch: pytest.MonkeyPatch,
    validator: ContractValidator,
) -> None:
    real_highs: Any = highspy.Highs
    options: dict[str, Any] = {}

    class RecordingHighs:
        def __init__(self) -> None:
            self.inner = real_highs()

        def __getattr__(self, name: str) -> Any:
            return getattr(self.inner, name)

        def setOptionValue(self, name: str, value: Any) -> Any:
            options[name] = value
            return self.inner.setOptionValue(name, value)

    monkeypatch.setattr(highspy, "Highs", RecordingHighs)
    request = bounded_request(validator)
    HighsSolver(max_deadline_ms=100).solve(request)
    assert options["output_flag"] is False
    assert options["threads"] == 1
    assert options["random_seed"] == request["limits"]["seed"]
    assert options["time_limit"] == 0.1


def test_solver_cancellation_signal_interrupts_a_bound_highs_instance() -> None:
    class FakeHighs:
        HandleUserInterrupt = False

        def __init__(self) -> None:
            self.cancel_calls = 0

        def cancelSolve(self) -> None:
            self.cancel_calls += 1

    cancellation = SolverCancellation()
    cancellation.cancel()
    highs = FakeHighs()
    cancellation.bind(highs)  # type: ignore[arg-type]
    assert cancellation.cancelled
    assert highs.HandleUserInterrupt
    assert highs.cancel_calls == 1


def test_pre_cancelled_solve_returns_cancelled_status(
    validator: ContractValidator,
) -> None:
    request = read_json(FIXTURES / "solve-request.valid.json")
    request["problem_spec"]["model"]["variables"][0]["upper_bound"] = {
        "id": "bread_max",
        "value": 5,
        "unit": "item",
        "provenance": {"source_type": "user_confirmed", "source_ref": "source_owner"},
    }
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["digest"] = validator.confirmation_digest(
        {
            "spec_digest": request["spec_digest"],
            "spec_version": request["confirmation"]["spec_version"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "assumption_ids": request["confirmation"]["assumption_ids"],
            "scenario_ids": request["confirmation"]["scenario_ids"],
        }
    )
    validator.validate_solve_request(request)
    cancellation = SolverCancellation()
    cancellation.cancel()
    assert HighsSolver().solve(request, cancellation)["status"] == "CANCELLED"
