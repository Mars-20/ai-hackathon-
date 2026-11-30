from __future__ import annotations

import math
import threading
import time
from dataclasses import dataclass
from typing import Any

import highspy


class SolverError(ValueError):
    pass


class SolverCancellation:
    def __init__(self) -> None:
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._highs: highspy.Highs | None = None

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def bind(self, highs: highspy.Highs) -> None:
        with self._lock:
            self._highs = highs
            highs.HandleUserInterrupt = True
            if self._event.is_set():
                highs.cancelSolve()  # type: ignore[no-untyped-call]

    def cancel(self) -> None:
        self._event.set()
        with self._lock:
            if self._highs is not None:
                self._highs.cancelSolve()  # type: ignore[no-untyped-call]


@dataclass(frozen=True, slots=True)
class LPModel:
    variable_ids: list[str]
    objective_sense: str
    objective_coefficients: list[float]
    variable_lower_bounds: list[float]
    variable_upper_bounds: list[float]
    constraint_matrix: list[list[float]]
    constraint_lower_bounds: list[float]
    constraint_upper_bounds: list[float]


def map_lp_model(spec: dict[str, Any]) -> LPModel:
    if spec.get("family") != "allocation_lp":
        raise SolverError("unsupported family")
    model = spec["model"]
    variables = model["variables"]
    ids = [item["id"] for item in variables]
    positions = {item: index for index, item in enumerate(ids)}
    objective = [0.0] * len(ids)
    for term in model["objective"]["terms"]:
        objective[positions[term["variable_id"]]] = float(term["coefficient"]["value"])
    lower = [
        float(item["lower_bound"]["value"]) if "lower_bound" in item else -math.inf
        for item in variables
    ]
    upper = [
        float(item["upper_bound"]["value"]) if "upper_bound" in item else math.inf
        for item in variables
    ]
    matrix: list[list[float]] = []
    row_lower: list[float] = []
    row_upper: list[float] = []
    for constraint in model["constraints"]:
        row = [0.0] * len(ids)
        for term in constraint["terms"]:
            row[positions[term["variable_id"]]] += float(term["coefficient"]["value"])
        rhs = float(constraint["rhs"]["value"])
        matrix.append(row)
        row_lower.append(rhs if constraint["sense"] in ("ge", "eq") else -math.inf)
        row_upper.append(rhs if constraint["sense"] in ("le", "eq") else math.inf)
    return LPModel(
        ids, model["objective"]["sense"], objective, lower, upper, matrix, row_lower, row_upper
    )


class HighsSolver:
    def __init__(self, max_deadline_ms: int = 20_000, thread_count: int = 1) -> None:
        self.max_deadline_ms = min(max_deadline_ms, 20_000)
        self.thread_count = 1 if thread_count != 1 else thread_count

    def solve(
        self, request: dict[str, Any], cancellation: SolverCancellation | None = None
    ) -> dict[str, Any]:
        family = request["problem_spec"]["family"]
        model_key = request["model"]["key"]
        if family == "portfolio_mip" and model_key == "portfolio_mip_default":
            from app.mip_solver import solve_portfolio_mip

            return solve_portfolio_mip(
                request, max_deadline_ms=self.max_deadline_ms, cancellation=cancellation
            )
        if family == "mcda_wsm" and model_key == "mcda_wsm_default":
            from app.wsm_solver import solve_mcda_wsm

            return solve_mcda_wsm(request)
        if family != "allocation_lp" or model_key != "allocation_lp_default":
            raise SolverError("unsupported model")
        limits = request["limits"]
        if len(request["problem_spec"]["model"]["variables"]) > min(limits["max_variables"], 500):
            raise SolverError("resource limit")
        if len(request["problem_spec"]["model"]["constraints"]) > min(
            limits["max_constraints"], 1000
        ):
            raise SolverError("resource limit")
        model = map_lp_model(request["problem_spec"])
        max_magnitude = float(limits["max_magnitude"])
        deadline = min(int(limits["deadline_ms"]), self.max_deadline_ms)
        if deadline < 1:
            raise SolverError("deadline exceeded")
        highs = highspy.Highs()  # type: ignore[no-untyped-call]
        if cancellation is not None:
            cancellation.bind(highs)
        highs.setOptionValue("output_flag", False)
        highs.setOptionValue("threads", 1)
        highs.setOptionValue("random_seed", max(0, min(int(limits["seed"]), 2_147_483_647)))
        highs.setOptionValue("time_limit", deadline / 1000.0)
        variables = [
            highs.addVariable(lb=lb, ub=ub, obj=obj, name=name)
            for name, lb, ub, obj in zip(
                model.variable_ids,
                model.variable_lower_bounds,
                model.variable_upper_bounds,
                model.objective_coefficients,
                strict=True,
            )
        ]
        for row, lb, ub, name in zip(
            model.constraint_matrix,
            model.constraint_lower_bounds,
            model.constraint_upper_bounds,
            request["problem_spec"]["model"]["constraints"],
            strict=True,
        ):
            expression = sum(
                (
                    coefficient * variable
                    for coefficient, variable in zip(row, variables, strict=True)
                ),
                start=0,
            )
            if math.isfinite(lb) and math.isfinite(ub) and lb == ub:
                highs.addConstr(expression == lb, name=name["id"])
            elif math.isfinite(ub):
                highs.addConstr(expression <= ub, name=name["id"])
            else:
                highs.addConstr(expression >= lb, name=name["id"])
        if model.objective_sense == "maximize":
            highs.maximize()
        else:
            highs.minimize()
        started = time.monotonic()
        highs.run()
        elapsed = min(300_000, int((time.monotonic() - started) * 1000))
        status = highs.getModelStatus()
        if cancellation is not None and cancellation.cancelled:
            return self._failure(request, "CANCELLED", elapsed)
        if status == highspy.HighsModelStatus.kOptimal:
            solution = highs.getSolution()
            objective_value = float(highs.getObjectiveValue())
            if (
                not math.isfinite(objective_value)
                or abs(objective_value) > max_magnitude
                or any(
                    not math.isfinite(value) or abs(value) > max_magnitude
                    for value in solution.col_value
                )
            ):
                return self._failure(request, "NUMERICAL_ERROR", elapsed)
            col_values = [float(v) for v in solution.col_value]
            tie_broken = self._lexicographic_tie_break(
                model=model,
                optimal_objective=objective_value,
                max_magnitude=max_magnitude,
                seed=int(limits["seed"]),
                remaining_ms=max(100, min(2000, deadline - elapsed)),
            )
            if tie_broken is not None:
                recomputed = sum(
                    c * v
                    for c, v in zip(model.objective_coefficients, tie_broken, strict=True)
                )
                if math.isfinite(recomputed) and abs(recomputed) <= max_magnitude:
                    col_values = tie_broken
                    objective_value = float(recomputed)
            elapsed = min(300_000, int((time.monotonic() - started) * 1000))
            return {
                "schema_version": "or.solver-response.v1",
                "request_id": request["request_id"],
                "model_key": request["model"]["key"],
                "model_version": request["model"]["version"],
                "status": "OPTIMAL",
                "duration_ms": elapsed,
                "solution": {
                    "family": "allocation_lp",
                    "objective": objective_value,
                    "variables": [
                        {"id": name, "value": float(value)}
                        for name, value in zip(model.variable_ids, col_values, strict=True)
                    ],
                },
            }
        statuses = {
            highspy.HighsModelStatus.kInfeasible: "INFEASIBLE",
            highspy.HighsModelStatus.kUnbounded: "UNBOUNDED",
            highspy.HighsModelStatus.kUnboundedOrInfeasible: "UNKNOWN",
            highspy.HighsModelStatus.kTimeLimit: "TIMEOUT_NO_SOLUTION",
        }
        if status == highspy.HighsModelStatus.kTimeLimit:
            info = highs.getInfo()
            solution = highs.getSolution()
            objective_value = float(highs.getObjectiveValue())
            if (
                info.primal_solution_status == highspy.kSolutionStatusFeasible
                and solution.value_valid
                and math.isfinite(objective_value)
                and abs(objective_value) <= max_magnitude
                and all(
                    math.isfinite(value) and abs(value) <= max_magnitude
                    for value in solution.col_value
                )
            ):
                return {
                    "schema_version": "or.solver-response.v1",
                    "request_id": request["request_id"],
                    "model_key": request["model"]["key"],
                    "model_version": request["model"]["version"],
                    "status": "TIMEOUT_WITH_FEASIBLE",
                    "duration_ms": elapsed,
                    "incumbent_objective": objective_value,
                    "solution": {
                        "family": "allocation_lp",
                        "objective": objective_value,
                        "variables": [
                            {"id": name, "value": float(value)}
                            for name, value in zip(
                                model.variable_ids, solution.col_value, strict=True
                            )
                        ],
                    },
                }
        mapped = statuses.get(status, "NUMERICAL_ERROR")
        return self._failure(request, mapped, elapsed)

    @staticmethod
    def _build_highs_lp(
        model: LPModel,
        constraint_ids: list[str],
        seed: int,
        deadline_ms: int,
    ) -> tuple[highspy.Highs, list[Any]]:
        highs = highspy.Highs()  # type: ignore[no-untyped-call]
        highs.setOptionValue("output_flag", False)
        highs.setOptionValue("threads", 1)
        highs.setOptionValue("random_seed", max(0, min(seed, 2_147_483_647)))
        highs.setOptionValue("time_limit", max(0.05, deadline_ms / 1000.0))
        variables = [
            highs.addVariable(lb=lb, ub=ub, obj=obj, name=name)
            for name, lb, ub, obj in zip(
                model.variable_ids,
                model.variable_lower_bounds,
                model.variable_upper_bounds,
                model.objective_coefficients,
                strict=True,
            )
        ]
        for row, lb, ub, cid in zip(
            model.constraint_matrix,
            model.constraint_lower_bounds,
            model.constraint_upper_bounds,
            constraint_ids,
            strict=True,
        ):
            expression = sum(
                (
                    coefficient * variable
                    for coefficient, variable in zip(row, variables, strict=True)
                ),
                start=0,
            )
            if math.isfinite(lb) and math.isfinite(ub) and lb == ub:
                highs.addConstr(expression == lb, name=cid)
            elif math.isfinite(ub):
                highs.addConstr(expression <= ub, name=cid)
            else:
                highs.addConstr(expression >= lb, name=cid)
        if model.objective_sense == "maximize":
            highs.maximize()
        else:
            highs.minimize()
        return highs, variables

    def _lexicographic_tie_break(
        self,
        model: LPModel,
        optimal_objective: float,
        max_magnitude: float,
        seed: int,
        remaining_ms: int,
    ) -> list[float] | None:
        if not model.variable_ids or remaining_ms < 50:
            return None
        ordered_indices = sorted(
            range(len(model.variable_ids)), key=lambda i: model.variable_ids[i]
        )
        tol = 1e-8 * max(1.0, abs(optimal_objective))
        highs = highspy.Highs()  # type: ignore[no-untyped-call]
        highs.setOptionValue("output_flag", False)
        highs.setOptionValue("threads", 1)
        highs.setOptionValue("random_seed", max(0, min(seed, 2_147_483_647)))
        highs.setOptionValue("time_limit", remaining_ms / 1000.0)
        n = len(model.variable_ids)
        rank_weights = [0.0] * n
        for rank, idx in enumerate(ordered_indices):
            rank_weights[idx] = 1.0 / (2.0 ** min(rank, 30))
        variables = [
            highs.addVariable(lb=lb, ub=ub, obj=w, name=name)
            for name, lb, ub, w in zip(
                model.variable_ids,
                model.variable_lower_bounds,
                model.variable_upper_bounds,
                rank_weights,
                strict=True,
            )
        ]
        for row, lb, ub in zip(
            model.constraint_matrix,
            model.constraint_lower_bounds,
            model.constraint_upper_bounds,
            strict=True,
        ):
            expression = sum(
                (
                    coefficient * variable
                    for coefficient, variable in zip(row, variables, strict=True)
                ),
                start=0,
            )
            if math.isfinite(lb) and math.isfinite(ub) and lb == ub:
                highs.addConstr(expression == lb)
            elif math.isfinite(ub):
                highs.addConstr(expression <= ub)
            else:
                highs.addConstr(expression >= lb)
        obj_expr = sum(
            (c * v for c, v in zip(model.objective_coefficients, variables, strict=True)),
            start=0,
        )
        if model.objective_sense == "maximize":
            highs.addConstr(obj_expr >= optimal_objective - tol)
        else:
            highs.addConstr(obj_expr <= optimal_objective + tol)
        highs.maximize()
        highs.run()
        if highs.getModelStatus() != highspy.HighsModelStatus.kOptimal:
            return None
        sol = highs.getSolution()
        vals = [float(v) for v in sol.col_value]
        if any(not math.isfinite(v) or abs(v) > max_magnitude for v in vals):
            return None
        recomputed_obj = sum(c * v for c, v in zip(model.objective_coefficients, vals, strict=True))
        if abs(recomputed_obj - optimal_objective) > tol * 10:
            return None
        return vals

    def analyze_lp_sensitivity(
        self,
        request: dict[str, Any],
        ranges: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        if (
            request["problem_spec"]["family"] != "allocation_lp"
            or request["model"]["key"] != "allocation_lp_default"
        ):
            raise SolverError("unsupported model")
        limits = request["limits"]
        deadline = min(int(limits["deadline_ms"]), self.max_deadline_ms)
        model = map_lp_model(request["problem_spec"])
        constraint_ids = [c["id"] for c in request["problem_spec"]["model"]["constraints"]]
        highs, _ = self._build_highs_lp(model, constraint_ids, int(limits["seed"]), deadline)
        highs.run()
        status = highs.getModelStatus()
        if status != highspy.HighsModelStatus.kOptimal:
            return {
                "schema_version": "or.lp-sensitivity.v1",
                "request_id": request["request_id"],
                "status": "INFEASIBLE"
                if status == highspy.HighsModelStatus.kInfeasible
                else "UNKNOWN",
                "duals": {},
                "sweeps": [],
            }
        base_obj = float(highs.getObjectiveValue())
        sol = highs.getSolution()
        ranging_status, ranging = highs.getRanging()
        duals: dict[str, dict[str, float | None]] = {}
        for idx, cid in enumerate(constraint_ids):
            shadow = float(sol.row_dual[idx]) if idx < len(sol.row_dual) else 0.0
            dn: float | None = None
            up: float | None = None
            if ranging_status == highspy.HighsStatus.kOk and idx < len(ranging.row_bound_dn.value_):
                raw_dn = float(ranging.row_bound_dn.value_[idx])
                raw_up = float(ranging.row_bound_up.value_[idx])
                dn = raw_dn if math.isfinite(raw_dn) else None
                up = raw_up if math.isfinite(raw_up) else None
            duals[cid] = {
                "shadow_price": shadow,
                "allowable_rhs_min": dn,
                "allowable_rhs_max": up,
            }
        sweeps: list[dict[str, Any]] = []
        for item in ranges or []:
            target_type = item["target_type"]
            target_id = item["target_id"]
            min_val = float(item["min_value"])
            max_val = float(item["max_value"])
            points = [min_val, (min_val + max_val) / 2.0, max_val]
            max_delta = 0.0
            feasible_points = 0
            for pt in points:
                perturbed = LPModel(
                    variable_ids=list(model.variable_ids),
                    objective_sense=model.objective_sense,
                    objective_coefficients=list(model.objective_coefficients),
                    variable_lower_bounds=list(model.variable_lower_bounds),
                    variable_upper_bounds=list(model.variable_upper_bounds),
                    constraint_matrix=[list(r) for r in model.constraint_matrix],
                    constraint_lower_bounds=list(model.constraint_lower_bounds),
                    constraint_upper_bounds=list(model.constraint_upper_bounds),
                )
                if target_type == "constraint_rhs" and target_id in constraint_ids:
                    c_idx = constraint_ids.index(target_id)
                    sense = request["problem_spec"]["model"]["constraints"][c_idx]["sense"]
                    perturbed.constraint_lower_bounds[c_idx] = (
                        pt if sense in ("ge", "eq") else -math.inf
                    )
                    perturbed.constraint_upper_bounds[c_idx] = (
                        pt if sense in ("le", "eq") else math.inf
                    )
                elif target_type == "objective_coefficient" and target_id in model.variable_ids:
                    v_idx = model.variable_ids.index(target_id)
                    perturbed.objective_coefficients[v_idx] = pt
                else:
                    continue
                sub_h, _ = self._build_highs_lp(
                    perturbed, constraint_ids, int(limits["seed"]), 1000
                )
                sub_h.run()
                if sub_h.getModelStatus() == highspy.HighsModelStatus.kOptimal:
                    feasible_points += 1
                    delta = abs(float(sub_h.getObjectiveValue()) - base_obj)
                    if delta > max_delta:
                        max_delta = delta
            sweeps.append(
                {
                    "target_type": target_type,
                    "target_id": target_id,
                    "min_value": min_val,
                    "max_value": max_val,
                    "feasible_points": feasible_points,
                    "max_abs_objective_delta": max_delta,
                }
            )
        return {
            "schema_version": "or.lp-sensitivity.v1",
            "request_id": request["request_id"],
            "status": "OPTIMAL",
            "base_objective": base_obj,
            "duals": duals,
            "sweeps": sweeps,
        }

    def solve_lp_relaxation(self, request: dict[str, Any]) -> dict[str, Any]:
        if (
            request["problem_spec"]["family"] != "allocation_lp"
            or request["model"]["key"] != "allocation_lp_default"
        ):
            raise SolverError("unsupported model")
        limits = request["limits"]
        deadline = min(int(limits["deadline_ms"]), self.max_deadline_ms)
        model = map_lp_model(request["problem_spec"])
        constraints_spec = request["problem_spec"]["model"]["constraints"]
        highs = highspy.Highs()  # type: ignore[no-untyped-call]
        highs.setOptionValue("output_flag", False)
        highs.setOptionValue("threads", 1)
        highs.setOptionValue("random_seed", max(0, min(int(limits["seed"]), 2_147_483_647)))
        highs.setOptionValue("time_limit", max(0.05, deadline / 1000.0))

        variables = [
            highs.addVariable(lb=lb, ub=ub, obj=0.0, name=name)
            for name, lb, ub in zip(
                model.variable_ids,
                model.variable_lower_bounds,
                model.variable_upper_bounds,
                strict=True,
            )
        ]
        slack_entries: list[tuple[str, Any, Any, float, str]] = []
        for row, lb, ub, cspec in zip(
            model.constraint_matrix,
            model.constraint_lower_bounds,
            model.constraint_upper_bounds,
            constraints_spec,
            strict=True,
        ):
            expr = sum(
                (coef * var for coef, var in zip(row, variables, strict=True)),
                start=0,
            )
            policy = cspec.get("relaxation_policy")
            if policy is not None:
                max_viol = float(policy["max_violation"]["value"])
                weight = float(policy["priority_weight"]["value"])
                sense = cspec["sense"]
                if sense == "le":
                    s_pos = highs.addVariable(
                        lb=0.0, ub=max_viol, obj=weight, name=f"slack_pos_{cspec['id']}"
                    )
                    highs.addConstr(expr - s_pos <= ub, name=cspec["id"])
                    slack_entries.append((cspec["id"], s_pos, None, weight, cspec["unit"]))
                elif sense == "ge":
                    s_neg = highs.addVariable(
                        lb=0.0, ub=max_viol, obj=weight, name=f"slack_neg_{cspec['id']}"
                    )
                    highs.addConstr(expr + s_neg >= lb, name=cspec["id"])
                    slack_entries.append((cspec["id"], None, s_neg, weight, cspec["unit"]))
                else:
                    s_pos = highs.addVariable(
                        lb=0.0, ub=max_viol, obj=weight, name=f"slack_pos_{cspec['id']}"
                    )
                    s_neg = highs.addVariable(
                        lb=0.0, ub=max_viol, obj=weight, name=f"slack_neg_{cspec['id']}"
                    )
                    highs.addConstr(expr - s_pos + s_neg == lb, name=cspec["id"])
                    slack_entries.append((cspec["id"], s_pos, s_neg, weight, cspec["unit"]))
            else:
                if math.isfinite(lb) and math.isfinite(ub) and lb == ub:
                    highs.addConstr(expr == lb, name=cspec["id"])
                elif math.isfinite(ub):
                    highs.addConstr(expr <= ub, name=cspec["id"])
                else:
                    highs.addConstr(expr >= lb, name=cspec["id"])

        highs.minimize()
        highs.run()
        status = highs.getModelStatus()
        if status != highspy.HighsModelStatus.kOptimal:
            return {
                "schema_version": "or.lp-relaxation.v1",
                "request_id": request["request_id"],
                "status": "INFEASIBLE",
                "relaxations": [],
            }
        sol = highs.getSolution()
        relaxations: list[dict[str, Any]] = []
        for cid, s_pos, s_neg, weight, unit in slack_entries:
            val = 0.0
            if s_pos is not None:
                val += float(sol.col_value[s_pos.index])
            if s_neg is not None:
                val += float(sol.col_value[s_neg.index])
            relaxations.append(
                {
                    "constraint_id": cid,
                    "slack": val,
                    "unit": unit,
                    "priority_weight": weight,
                }
            )
        return {
            "schema_version": "or.lp-relaxation.v1",
            "request_id": request["request_id"],
            "status": "OPTIMAL",
            "weighted_slack_objective": float(highs.getObjectiveValue()),
            "relaxations": relaxations,
            "variables": [
                {"id": name, "value": float(sol.col_value[i])}
                for i, name in enumerate(model.variable_ids)
            ],
        }

    @staticmethod
    def _failure(request: dict[str, Any], status: str, duration_ms: int) -> dict[str, Any]:
        return {
            "schema_version": "or.solver-response.v1",
            "request_id": request["request_id"],
            "model_key": request["model"]["key"],
            "model_version": request["model"]["version"],
            "status": status,
            "duration_ms": duration_ms,
        }
