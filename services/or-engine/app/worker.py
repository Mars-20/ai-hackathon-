from __future__ import annotations

from typing import Any, Protocol

from app.solver import HighsSolver


class WorkerControlClient(Protocol):
    def claim(self) -> dict[str, Any]: ...
    def complete(self, completion_ticket: str, result: dict[str, Any]) -> dict[str, Any]: ...


def run_worker_once(client: WorkerControlClient, solver: HighsSolver) -> str:
    """Claim an opaque payload from Next.js, solve it, and submit the completion ticket."""
    claimed = client.claim()
    if claimed.get("status") != "claimed":
        return "empty"
    ticket = str(claimed["completion_ticket"])
    solve_request = claimed["solve_request"]
    result = solver.solve(solve_request)
    client.complete(ticket, result)
    return "completed"
