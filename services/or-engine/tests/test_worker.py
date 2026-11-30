from __future__ import annotations

from typing import Any

from app.solver import HighsSolver
from app.worker import run_worker_once


class _FakeControlClient:
    def __init__(self, claimed_payload: dict[str, Any]) -> None:
        self.claimed_payload = claimed_payload
        self.completed: list[tuple[str, dict[str, Any]]] = []

    def claim(self) -> dict[str, Any]:
        return self.claimed_payload

    def complete(self, completion_ticket: str, result: dict[str, Any]) -> dict[str, Any]:
        self.completed.append((completion_ticket, result))
        return {"status": "completed"}


def test_worker_handles_empty_queue() -> None:
    client = _FakeControlClient({"status": "empty"})
    assert run_worker_once(client, HighsSolver()) == "empty"
    assert client.completed == []


def test_worker_solves_claimed_job_and_submits_completion_ticket() -> None:
    solve_req = {
        "schema_version": "or.solve-request.v1",
        "request_id": "worker-job-1",
        "spec_digest": "a" * 64,
        "model": {
            "key": "allocation_lp_default",
            "version": "1.0.0",
            "solver_profile_digest": "b" * 64,
        },
        "limits": {
            "deadline_ms": 5000,
            "max_variables": 10,
            "max_constraints": 10,
            "max_magnitude": 1_000_000.0,
            "seed": 1,
        },
        "confirmation": {
            "digest": "c" * 64,
            "spec_version": 1,
            "assumption_ids": [],
            "scenario_ids": [],
        },
        "problem_spec": {
            "schema_version": "or.problem-spec.v1",
            "problem_id": "p_w1",
            "family": "allocation_lp",
            "assumptions": [],
            "scenarios": [],
            "model": {
                "variables": [
                    {
                        "id": "x",
                        "kind": "continuous",
                        "unit": "item",
                        "lower_bound": {
                            "id": "lb",
                            "value": 0,
                            "unit": "item",
                            "provenance": {"source_type": "user_confirmed", "source_ref": "s1"},
                        },
                        "upper_bound": {
                            "id": "ub",
                            "value": 5,
                            "unit": "item",
                            "provenance": {"source_type": "user_confirmed", "source_ref": "s2"},
                        },
                    }
                ],
                "objective": {
                    "sense": "maximize",
                    "unit": "USD",
                    "terms": [
                        {
                            "variable_id": "x",
                            "coefficient": {
                                "id": "c",
                                "value": 10,
                                "unit": "USD/item",
                                "provenance": {"source_type": "user_confirmed", "source_ref": "s3"},
                            },
                        }
                    ],
                },
                "constraints": [],
            },
        },
    }
    client = _FakeControlClient(
        {
            "status": "claimed",
            "completion_ticket": "jwt-ticket-123",
            "solve_request": solve_req,
        }
    )
    assert run_worker_once(client, HighsSolver()) == "completed"
    assert len(client.completed) == 1
    ticket, result = client.completed[0]
    assert ticket == "jwt-ticket-123"
    assert result["status"] == "OPTIMAL"
    assert result["solution"]["objective"] == 50.0
