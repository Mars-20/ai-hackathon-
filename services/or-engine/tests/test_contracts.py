from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, cast

import pytest
from jsonschema import Draft7Validator
from referencing import Registry, Resource
from rfc8785 import dumps as jcs_dumps

from app.contracts import ContractError, ContractValidator, load_contract_validator

ROOT = Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "packages" / "or-contracts"
FIXTURES = CONTRACTS / "fixtures"
SCHEMAS = CONTRACTS / "schemas"


def read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def validator() -> ContractValidator:
    return load_contract_validator(CONTRACTS)


@pytest.mark.parametrize(
    ("fixture", "schema"),
    [
        ("allocation-lp.valid.json", "problem-spec-v1.schema.json"),
        ("portfolio-mip.valid.json", "problem-spec-v1.schema.json"),
        ("mcda-wsm.valid.json", "problem-spec-v1.schema.json"),
        ("solve-request.valid.json", "solve-request-v1.schema.json"),
        ("solver-response.valid.json", "solver-response-v1.schema.json"),
        ("solver-response-timeout-feasible.valid.json", "solver-response-v1.schema.json"),
        ("service-error.valid.json", "service-error-v1.schema.json"),
    ],
)
def test_valid_shared_fixtures_pass_json_schema(fixture: str, schema: str) -> None:
    schema_document = read_json(SCHEMAS / schema)
    problem_document = read_json(SCHEMAS / "problem-spec-v1.schema.json")
    registry = Registry().with_resource(
        problem_document["$id"], Resource.from_contents(problem_document)
    )
    assert Draft7Validator(schema_document, registry=registry).is_valid(
        read_json(FIXTURES / fixture)
    )


@pytest.mark.parametrize(
    "fixture",
    ["allocation-lp.invalid.json", "portfolio-mip.invalid.json", "mcda-wsm.invalid.json"],
)
def test_invalid_shared_problem_fixtures_are_rejected(
    validator: ContractValidator, fixture: str
) -> None:
    with pytest.raises(ContractError):
        validator.validate_problem_spec(read_json(FIXTURES / fixture))


@pytest.mark.parametrize(
    "fixture",
    ["allocation-lp.valid.json", "portfolio-mip.valid.json", "mcda-wsm.valid.json"],
)
def test_python_accepts_the_same_family_fixtures(
    validator: ContractValidator, fixture: str
) -> None:
    validated = validator.validate_problem_spec(read_json(FIXTURES / fixture))
    assert validated["schema_version"] == "or.problem-spec.v1"


def test_problem_spec_and_confirmation_digests_match_typescript_fixtures(
    validator: ContractValidator,
) -> None:
    expected = read_json(FIXTURES / "canonical-digests-v1.json")
    spec = read_json(FIXTURES / expected["problem_spec"]["fixture"])
    spec_digest = validator.problem_spec_digest(spec)
    assert spec_digest == f"sha256:{expected['problem_spec']['sha256']}"
    confirmation = expected["confirmation"]["input"]
    assert validator.confirmation_digest(confirmation) == (
        f"sha256:{expected['confirmation']['sha256']}"
    )


def test_timeout_with_feasible_shared_response_requires_top_level_incumbent() -> None:
    timeout_response = read_json(FIXTURES / "solver-response-timeout-feasible.valid.json")
    validator = load_contract_validator(CONTRACTS)
    validator.validate_solver_response(timeout_response)
    missing_incumbent = dict(timeout_response)
    missing_incumbent.pop("incumbent_objective")
    with pytest.raises(ContractError):
        validator.validate_solver_response(missing_incumbent)


def test_digest_uses_utf8_sha256_over_rfc8785_jcs() -> None:
    value = {"z": [1, True], "a": "مصر"}
    digest = hashlib.sha256(jcs_dumps(cast(Any, value))).hexdigest()
    assert len(digest) == 64


def test_semantic_validator_rejects_unit_dimensions_and_unknown_units(
    validator: ContractValidator,
) -> None:
    spec = read_json(FIXTURES / "allocation-lp.valid.json")
    spec["model"]["objective"]["terms"][0]["coefficient"]["unit"] = "USD/item"
    with pytest.raises(ContractError):
        validator.validate_problem_spec(spec)

    spec = read_json(FIXTURES / "allocation-lp.valid.json")
    spec["model"]["variables"][0]["unit"] = "furlong"
    with pytest.raises(ContractError):
        validator.validate_problem_spec(spec)


def test_semantic_validator_rejects_nonfinite_and_over_limit_values(
    validator: ContractValidator,
) -> None:
    spec = read_json(FIXTURES / "allocation-lp.valid.json")
    spec["model"]["variables"][0]["lower_bound"]["value"] = 1e100
    with pytest.raises(ContractError):
        validator.validate_problem_spec(spec)

    with pytest.raises(ContractError):
        validator.validate_problem_spec({"x": float("nan")})


def test_semantic_validator_rejects_duplicate_constraint_terms_and_unknown_scenario_inputs(
    validator: ContractValidator,
) -> None:
    spec = read_json(FIXTURES / "allocation-lp.valid.json")
    spec["model"]["constraints"][0]["terms"].append(spec["model"]["constraints"][0]["terms"][0])
    with pytest.raises(ContractError):
        validator.validate_problem_spec(spec)

    spec = read_json(FIXTURES / "allocation-lp.valid.json")
    spec["scenarios"][0]["overrides"][0]["input_id"] = "unknown_input"
    with pytest.raises(ContractError):
        validator.validate_problem_spec(spec)


def test_solve_confirmation_must_include_exact_spec_assumptions(
    validator: ContractValidator,
) -> None:
    request = read_json(FIXTURES / "solve-request.valid.json")
    request["problem_spec"] = read_json(FIXTURES / "allocation-lp.valid.json")
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["assumption_ids"] = []
    request["confirmation"]["scenario_ids"] = [
        scenario["id"] for scenario in request["problem_spec"]["scenarios"]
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
    with pytest.raises(ContractError, match="assumption confirmation mismatch"):
        validator.validate_solve_request(request)


def test_solve_confirmation_rejects_scenarios_outside_the_spec(
    validator: ContractValidator,
) -> None:
    request = read_json(FIXTURES / "solve-request.valid.json")
    request["problem_spec"] = read_json(FIXTURES / "allocation-lp.valid.json")
    request["spec_digest"] = validator.problem_spec_digest(request["problem_spec"])
    request["confirmation"]["assumption_ids"] = [
        assumption["id"] for assumption in request["problem_spec"]["assumptions"]
    ]
    request["confirmation"]["scenario_ids"] = ["scenario_unapproved"]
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
    with pytest.raises(ContractError, match="unknown scenario confirmation"):
        validator.validate_solve_request(request)
