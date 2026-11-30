from __future__ import annotations

import hashlib
import json
import math
import re
from pathlib import Path
from typing import Any, cast

from jsonschema import Draft7Validator
from referencing import Registry, Resource
from rfc8785 import dumps as jcs_dumps


class ContractError(ValueError):
    def __init__(self, path: str, message: str) -> None:
        self.path = path or "/"
        self.message = message
        super().__init__(f"{self.path}: {message}")


class UnitRegistry:
    def __init__(self, document: dict[str, Any]) -> None:
        self.atoms = document["atoms"]

    @classmethod
    def load(cls, path: Path) -> UnitRegistry:
        return cls(json.loads(path.read_text(encoding="utf-8")))

    def parse(self, code: str) -> tuple[dict[str, int], int, int] | None:
        if len(code) > 64 or re.search(r"\s", code):
            return None
        divisions = code.split("/")
        if len(divisions) > 2:
            return None
        products: list[list[str]] = []
        for product in divisions:
            parts = product.split("*")
            if not product or any(part not in self.atoms for part in parts):
                return None
            if parts != sorted(parts) or ("1" in parts and (parts != ["1"] or code != "1")):
                return None
            products.append(parts)
        numerator = products[0]
        denominator = products[1] if len(products) == 2 else []
        if len(products) == 2 and ("1" in numerator or "1" in denominator):
            return None
        dimensions: dict[str, int] = {}
        n, d = 1, 1
        for parts, sign in ((numerator, 1), (denominator, -1)):
            for atom in parts:
                item = self.atoms[atom]
                for dim, power in item["dimensions"].items():
                    dimensions[dim] = dimensions.get(dim, 0) + power * sign
                    if dimensions[dim] == 0:
                        del dimensions[dim]
                if sign == 1:
                    n *= item["scale_numerator"]
                    d *= item["scale_denominator"]
                else:
                    n *= item["scale_denominator"]
                    d *= item["scale_numerator"]
                divisor = math.gcd(n, d)
                n //= divisor
                d //= divisor
        return dimensions, n, d

    def matches(self, left: str, right: str) -> bool:
        return self.parse(left) is not None and self.parse(left) == self.parse(right)

    def product_matches(self, left: str, right: str, expected: str) -> bool:
        a, b, c = self.parse(left), self.parse(right), self.parse(expected)
        if a is None or b is None or c is None:
            return False
        dims = dict(a[0])
        for dim, power in b[0].items():
            dims[dim] = dims.get(dim, 0) + power
            if dims[dim] == 0:
                del dims[dim]
        n, d = a[1] * b[1], a[2] * b[2]
        divisor = math.gcd(n, d)
        return (dims, n // divisor, d // divisor) == c


def _walk_finite(value: Any, path: str, magnitude: float) -> None:
    if isinstance(value, float) and (not math.isfinite(value) or abs(value) > magnitude):
        raise ContractError(path, "numeric value exceeds supported range")
    if isinstance(value, int) and not isinstance(value, bool) and abs(value) > magnitude:
        raise ContractError(path, "numeric value exceeds supported range")
    if isinstance(value, dict):
        for key, item in value.items():
            _walk_finite(item, f"{path}/{key}", magnitude)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _walk_finite(item, f"{path}/{index}", magnitude)


class ContractValidator:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.schemas = {
            name: json.loads((root / "schemas" / filename).read_text(encoding="utf-8"))
            for name, filename in {
                "problem": "problem-spec-v1.schema.json",
                "solve": "solve-request-v1.schema.json",
                "response": "solver-response-v1.schema.json",
                "error": "service-error-v1.schema.json",
            }.items()
        }
        registry = Registry()
        for schema in self.schemas.values():
            if "$id" in schema:
                registry = registry.with_resource(schema["$id"], Resource.from_contents(schema))
        self.validators = {
            key: Draft7Validator(schema, registry=registry) for key, schema in self.schemas.items()
        }
        self.units = UnitRegistry.load(root / "schemas" / "units-v1.json")

    def _validate(self, kind: str, document: Any, magnitude: float = 1e12) -> None:
        try:
            _walk_finite(document, "", magnitude)
            if len(jcs_dumps(document)) > 1_048_576:
                raise ContractError("/", "payload too large")
            error = next(iter(self.validators[kind].iter_errors(document)), None)
        except (TypeError, ValueError, RecursionError) as exc:
            raise ContractError("/", "invalid JSON value") from exc
        if error:
            path = "/" + "/".join(str(part) for part in error.absolute_path)
            raise ContractError(path, "document does not match contract")

    def validate_problem_spec(self, document: Any, magnitude: float = 1e12) -> dict[str, Any]:
        self._validate("problem", document, magnitude)
        self._validate_problem_semantics(document)
        return cast(dict[str, Any], document)

    def _collect_measurements(self, spec: dict[str, Any]) -> dict[str, dict[str, Any]]:
        measurements: dict[str, dict[str, Any]] = {}

        def visit(value: Any, path: str) -> None:
            if isinstance(value, list):
                for index, item in enumerate(value):
                    visit(item, f"{path}/{index}")
            elif isinstance(value, dict):
                if all(key in value for key in ("id", "value", "unit", "provenance")):
                    measurement_id = value["id"]
                    if measurement_id in measurements:
                        raise ContractError(f"{path}/id", "duplicate measurement id")
                    if self.units.parse(value["unit"]) is None:
                        raise ContractError(f"{path}/unit", "unsupported or noncanonical unit")
                    measurements[measurement_id] = value
                for key, child in value.items():
                    if key != "provenance":
                        visit(child, f"{path}/{key}")

        visit(spec["model"], "/model")
        if spec["family"] == "mcda_wsm":
            for ai, alternative in enumerate(spec["model"]["alternatives"]):
                for si, score in enumerate(alternative["scores"]):
                    effective = score["value"]
                    if effective is None and score.get("imputation"):
                        effective = score["imputation"]["value"]
                    if effective is not None:
                        measurement_id = score["input_id"]
                        if measurement_id in measurements:
                            raise ContractError(
                                f"/model/alternatives/{ai}/scores/{si}/input_id",
                                "duplicate measurement id",
                            )
                        measurements[measurement_id] = {"value": effective, "unit": score["unit"]}
        return measurements

    def _validate_scenario_references(
        self, spec: dict[str, Any], measurements: dict[str, dict[str, Any]]
    ) -> None:
        scenario_ids: set[str] = set()
        kinds: set[str] = set()
        for si, scenario in enumerate(spec["scenarios"]):
            if scenario["id"] in scenario_ids:
                raise ContractError(f"/scenarios/{si}/id", "duplicate id")
            scenario_ids.add(scenario["id"])
            if scenario["kind"] in kinds:
                raise ContractError(f"/scenarios/{si}/kind", "duplicate scenario kind")
            kinds.add(scenario["kind"])
            override_ids: set[str] = set()
            for oi, override in enumerate(scenario["overrides"]):
                input_id = override["input_id"]
                if input_id in override_ids:
                    raise ContractError(f"/scenarios/{si}/overrides/{oi}/input_id", "duplicate id")
                override_ids.add(input_id)
                source = measurements.get(input_id)
                if source is None:
                    raise ContractError(
                        f"/scenarios/{si}/overrides/{oi}/input_id", "unknown input reference"
                    )
                if not self.units.matches(source["unit"], override["unit"]):
                    raise ContractError(f"/scenarios/{si}/overrides/{oi}/unit", "unit mismatch")

    def _validate_problem_semantics(self, spec: dict[str, Any]) -> None:
        model = spec["model"]
        family = spec["family"]
        measurements = self._collect_measurements(spec)
        if family == "allocation_lp":
            variables = model["variables"]
            by_id = {v["id"]: v for v in variables}
            if len(by_id) != len(variables):
                raise ContractError("/model/variables", "duplicate variable id")
            terms = model["objective"]["terms"]
            if len({term["variable_id"] for term in terms}) != len(terms):
                raise ContractError("/model/objective/terms", "duplicate variable reference")
            for index, term in enumerate(terms):
                var = by_id.get(term["variable_id"])
                if var is None or not self.units.product_matches(
                    term["coefficient"]["unit"], var["unit"], model["objective"]["unit"]
                ):
                    raise ContractError(
                        f"/model/objective/terms/{index}", "incompatible objective term unit"
                    )
            for index, var in enumerate(variables):
                if self.units.parse(var["unit"]) is None:
                    raise ContractError(
                        f"/model/variables/{index}/unit", "unsupported or noncanonical unit"
                    )
                for bound_name in ("lower_bound", "upper_bound"):
                    bound = var.get(bound_name)
                    if bound is not None and not self.units.matches(bound["unit"], var["unit"]):
                        raise ContractError(
                            f"/model/variables/{index}/{bound_name}", "incompatible bound unit"
                        )
                lower, upper = var.get("lower_bound"), var.get("upper_bound")
                if lower and upper and lower["value"] > upper["value"]:
                    raise ContractError(
                        f"/model/variables/{index}", "lower bound exceeds upper bound"
                    )
            if self.units.parse(model["objective"]["unit"]) is None:
                raise ContractError("/model/objective/unit", "unsupported or noncanonical unit")
            constraint_ids: set[str] = set()
            for index, constraint in enumerate(model["constraints"]):
                if constraint["id"] in constraint_ids:
                    raise ContractError(f"/model/constraints/{index}/id", "duplicate constraint id")
                constraint_ids.add(constraint["id"])
                term_ids = [term["variable_id"] for term in constraint["terms"]]
                if len(term_ids) != len(set(term_ids)):
                    raise ContractError(
                        f"/model/constraints/{index}/terms", "duplicate variable reference"
                    )
                for term_index, term in enumerate(constraint["terms"]):
                    var = by_id.get(term["variable_id"])
                    if var is None or not self.units.product_matches(
                        term["coefficient"]["unit"], var["unit"], constraint["unit"]
                    ):
                        raise ContractError(
                            f"/model/constraints/{index}/terms/{term_index}",
                            "incompatible constraint term unit",
                        )
                if not self.units.matches(constraint["rhs"]["unit"], constraint["unit"]):
                    raise ContractError(
                        f"/model/constraints/{index}/rhs", "incompatible right-hand-side unit"
                    )
                policy = constraint.get("relaxation_policy")
                if policy and (
                    not self.units.matches(policy["max_violation"]["unit"], constraint["unit"])
                    or policy["max_violation"]["value"] <= 0
                ):
                    raise ContractError(
                        f"/model/constraints/{index}/relaxation_policy", "invalid relaxation bound"
                    )
                if policy and (
                    policy["priority_weight"]["unit"] != "1"
                    or policy["priority_weight"]["value"] <= 0
                ):
                    raise ContractError(
                        f"/model/constraints/{index}/relaxation_policy", "invalid relaxation weight"
                    )
        elif family == "portfolio_mip":
            objective_unit = model["objective_unit"]
            alternatives = model["alternatives"]
            portfolio_alternative_ids = {item["id"] for item in alternatives}
            if len(portfolio_alternative_ids) != len(alternatives):
                raise ContractError("/model/alternatives", "duplicate alternative id")
            for i, alternative in enumerate(alternatives):
                if not self.units.matches(
                    alternative["objective_contribution"]["unit"], objective_unit
                ):
                    raise ContractError(
                        f"/model/alternatives/{i}", "incompatible objective contribution unit"
                    )
                if any(
                    required not in portfolio_alternative_ids
                    for required in alternative["requires"]
                ):
                    raise ContractError(
                        f"/model/alternatives/{i}/requires", "unknown alternative reference"
                    )
                if len(alternative["requires"]) != len(set(alternative["requires"])):
                    raise ContractError(
                        f"/model/alternatives/{i}/requires", "duplicate alternative reference"
                    )
                if alternative["id"] in alternative["requires"]:
                    raise ContractError(f"/model/alternatives/{i}/requires", "self dependency")
                resource_ids = [item["resource_id"] for item in alternative["resources"]]
                if len(resource_ids) != len(set(resource_ids)):
                    raise ContractError(
                        f"/model/alternatives/{i}/resources", "duplicate resource id"
                    )
            constraints = model["resource_constraints"]
            if len({item["id"] for item in constraints}) != len(constraints):
                raise ContractError(
                    "/model/resource_constraints", "duplicate resource constraint id"
                )
            for i, constraint in enumerate(constraints):
                if not self.units.matches(constraint["rhs"]["unit"], constraint["unit"]):
                    raise ContractError(
                        f"/model/resource_constraints/{i}/rhs", "incompatible right-hand-side unit"
                    )
                if constraint.get("relaxation_policy"):
                    policy = constraint["relaxation_policy"]
                    if (
                        not self.units.matches(policy["max_violation"]["unit"], constraint["unit"])
                        or policy["max_violation"]["value"] <= 0
                    ):
                        raise ContractError(
                            f"/model/resource_constraints/{i}/relaxation_policy",
                            "incompatible relaxation unit",
                        )
                    if (
                        policy["priority_weight"]["unit"] != "1"
                        or policy["priority_weight"]["value"] <= 0
                    ):
                        raise ContractError(
                            f"/model/resource_constraints/{i}/relaxation_policy",
                            "invalid relaxation weight",
                        )
            constraint_map = {item["id"]: item for item in constraints}
            for ai, alternative in enumerate(alternatives):
                for ri, resource in enumerate(alternative["resources"]):
                    constraint = constraint_map.get(resource["resource_id"])
                    if constraint is None:
                        raise ContractError(
                            f"/model/alternatives/{ai}/resources/{ri}/resource_id",
                            "unknown resource reference",
                        )
                    if not self.units.matches(resource["consumption"]["unit"], constraint["unit"]):
                        raise ContractError(
                            f"/model/alternatives/{ai}/resources/{ri}/consumption/unit",
                            "unit mismatch",
                        )
            if model["selection"]["count"] > sum(1 for item in alternatives if item["eligible"]):
                raise ContractError(
                    "/model/selection/count", "selection count exceeds eligible alternatives"
                )
        elif family == "mcda_wsm":
            criteria = {item["id"]: item for item in model["criteria"]}
            if len(criteria) != len(model["criteria"]):
                raise ContractError("/model/criteria", "duplicate criterion id")
            total_weight = 0.0
            for ci, criterion in enumerate(model["criteria"]):
                weight = criterion["weight"]
                total_weight += weight["value"]
                if self.units.parse(criterion["unit"]) is None:
                    raise ContractError(
                        f"/model/criteria/{ci}/unit", "unsupported or noncanonical unit"
                    )
                if weight["unit"] != "1" or weight["value"] < 0 or weight["value"] > 1:
                    raise ContractError(f"/model/criteria/{ci}/weight", "invalid weight")
                lower, upper = criterion.get("lower_bound"), criterion.get("upper_bound")
                if (
                    lower
                    and upper
                    and (
                        not self.units.matches(lower["unit"], upper["unit"])
                        or not self.units.matches(lower["unit"], criterion["unit"])
                    )
                ):
                    raise ContractError(f"/model/criteria/{ci}/upper_bound/unit", "unit mismatch")
                if lower and upper and lower["value"] > upper["value"]:
                    raise ContractError(f"/model/criteria/{ci}/upper_bound", "contradictory bounds")
                if criterion["normalization"] in ("min_max", "range") and (
                    lower is None or upper is None
                ):
                    raise ContractError(f"/model/criteria/{ci}", "normalization requires bounds")
            if abs(total_weight - 1.0) > 1e-9:
                raise ContractError("/model/criteria", "weights must sum to one")
            alternative_ids = [item["id"] for item in model["alternatives"]]
            if len(set(alternative_ids)) != len(alternative_ids):
                raise ContractError("/model/alternatives", "duplicate alternative id")
            for ai, alternative in enumerate(model["alternatives"]):
                score_ids: set[str] = set()
                input_ids: set[str] = set()
                for si, score in enumerate(alternative["scores"]):
                    criterion = criteria.get(score["criterion_id"])
                    if score["criterion_id"] in score_ids or score["input_id"] in input_ids:
                        raise ContractError(
                            f"/model/alternatives/{ai}/scores/{si}", "duplicate score id"
                        )
                    score_ids.add(score["criterion_id"])
                    input_ids.add(score["input_id"])
                    if criterion is None or not self.units.matches(
                        score["unit"], criterion["unit"]
                    ):
                        raise ContractError(
                            f"/model/alternatives/{ai}/scores/{si}",
                            "unknown criterion or incompatible unit",
                        )
                    if score["value"] is None:
                        if model["missing_value_policy"] == "reject":
                            raise ContractError(
                                f"/model/alternatives/{ai}/scores/{si}/value",
                                "missing value forbidden",
                            )
                        imputation = score.get("imputation")
                        if (
                            not imputation
                            or imputation["provenance"]["source_type"] != "user_confirmed"
                            or not self.units.matches(imputation["unit"], score["unit"])
                        ):
                            raise ContractError(
                                f"/model/alternatives/{ai}/scores/{si}/imputation",
                                "confirmed imputation required",
                            )
                    elif score.get("imputation"):
                        raise ContractError(
                            f"/model/alternatives/{ai}/scores/{si}/imputation",
                            "unexpected imputation",
                        )
                if score_ids != set(criteria):
                    raise ContractError(
                        f"/model/alternatives/{ai}/scores", "criterion coverage mismatch"
                    )
            if model["constant_criterion_policy"] == "reject":
                for criterion in model["criteria"]:
                    values = [
                        score["value"]
                        for alternative in model["alternatives"]
                        for score in alternative["scores"]
                        if score["criterion_id"] == criterion["id"]
                        and isinstance(score["value"], (int, float))
                    ]
                    if len(values) == len(model["alternatives"]) and all(
                        value == values[0] for value in values
                    ):
                        raise ContractError(
                            f"/model/criteria/{criterion['id']}", "constant criterion rejected"
                        )
        self._check_unique_ids(spec)
        self._validate_scenario_references(spec, measurements)

    @staticmethod
    def _check_unique_ids(spec: dict[str, Any]) -> None:
        for name, values in (
            ("assumptions", spec["assumptions"]),
            ("scenarios", spec["scenarios"]),
        ):
            ids = [item["id"] for item in values]
            if len(ids) != len(set(ids)):
                raise ContractError(f"/{name}", "duplicate id")

    def validate_solve_request(self, document: Any, magnitude: float = 1e12) -> dict[str, Any]:
        self._validate("solve", document, magnitude)
        spec = self.validate_problem_spec(document["problem_spec"], magnitude)
        digest = self.problem_spec_digest(spec)
        confirmation = document["confirmation"]
        expected_assumptions = {item["id"] for item in spec["assumptions"]}
        if set(confirmation["assumption_ids"]) != expected_assumptions:
            raise ContractError("/confirmation/assumption_ids", "assumption confirmation mismatch")
        available_scenarios = {item["id"] for item in spec["scenarios"]}
        if any(item not in available_scenarios for item in confirmation["scenario_ids"]):
            raise ContractError("/confirmation/scenario_ids", "unknown scenario confirmation")
        if document["spec_digest"] != digest or document["confirmation"][
            "digest"
        ] != self.confirmation_digest(
            {
                "spec_digest": digest,
                "spec_version": document["confirmation"]["spec_version"],
                "model_key": document["model"]["key"],
                "model_version": document["model"]["version"],
                "assumption_ids": document["confirmation"]["assumption_ids"],
                "scenario_ids": document["confirmation"]["scenario_ids"],
            }
        ):
            raise ContractError("/confirmation", "digest mismatch")
        if len(document["confirmation"]["assumption_ids"]) != len(
            set(document["confirmation"]["assumption_ids"])
        ) or len(document["confirmation"]["scenario_ids"]) != len(
            set(document["confirmation"]["scenario_ids"])
        ):
            raise ContractError("/confirmation", "duplicate confirmation id")
        return cast(dict[str, Any], document)

    @staticmethod
    def _digest(value: Any) -> str:
        return "sha256:" + hashlib.sha256(jcs_dumps(value)).hexdigest()

    def problem_spec_digest(self, spec: Any) -> str:
        return self._digest(spec)

    def confirmation_digest(self, confirmation: dict[str, Any]) -> str:
        canonical = dict(confirmation)
        canonical["assumption_ids"] = sorted(confirmation["assumption_ids"])
        canonical["scenario_ids"] = sorted(confirmation["scenario_ids"])
        typed = {"schema_version": "or.confirmation.v1", **canonical}
        return self._digest(typed)

    def validate_solver_response(self, document: Any, magnitude: float = 1e12) -> dict[str, Any]:
        self._validate("response", document, magnitude)
        solution = document.get("solution")
        if (
            document["status"] == "TIMEOUT_WITH_FEASIBLE"
            and solution["family"] != "mcda_wsm"
            and "incumbent_objective" not in document
        ):
            raise ContractError("/incumbent_objective", "timeout incumbent objective is required")
        return cast(dict[str, Any], document)


def load_contract_validator(root: Path) -> ContractValidator:
    return ContractValidator(root)
