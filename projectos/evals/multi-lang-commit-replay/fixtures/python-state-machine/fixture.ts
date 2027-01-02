import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Python bug: job state machine allows illegal transitions
 * (completed → running) and treats cancel-from-pending as a no-op instead of
 * moving to cancelled.
 */
const parentFiles: Record<string, string> = {
  "jobsm/__init__.py": `from .machine import JobStateMachine, IllegalTransition
from .states import JobState

__all__ = ["JobState", "JobStateMachine", "IllegalTransition"]
`,
  "jobsm/states.py": `from __future__ import annotations

from enum import Enum


class JobState(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
`,
  "jobsm/machine.py": `from __future__ import annotations

from dataclasses import dataclass, field

from .states import JobState


class IllegalTransition(Exception):
    def __init__(self, src: JobState, dst: JobState) -> None:
        super().__init__(f"illegal transition {src.value} -> {dst.value}")
        self.src = src
        self.dst = dst


# Allowed edges for a simple job lifecycle.
_ALLOWED: dict[JobState, frozenset[JobState]] = {
    JobState.PENDING: frozenset({JobState.RUNNING, JobState.CANCELLED}),
    JobState.RUNNING: frozenset({JobState.COMPLETED, JobState.FAILED, JobState.CANCELLED}),
    JobState.COMPLETED: frozenset(),
    JobState.FAILED: frozenset(),
    JobState.CANCELLED: frozenset(),
}


@dataclass
class JobStateMachine:
    state: JobState = JobState.PENDING
    history: list[JobState] = field(default_factory=lambda: [JobState.PENDING])

    def can_transition(self, dst: JobState) -> bool:
        # BUG: completed may transition back to running (illegal revive).
        if self.state is JobState.COMPLETED and dst is JobState.RUNNING:
            return True
        return dst in _ALLOWED[self.state]

    def transition(self, dst: JobState) -> JobState:
        if not self.can_transition(dst):
            raise IllegalTransition(self.state, dst)
        self.state = dst
        self.history.append(dst)
        return self.state

    def cancel(self) -> JobState:
        # BUG: cancel from pending is a silent no-op instead of cancelling.
        if self.state is JobState.PENDING:
            return self.state
        return self.transition(JobState.CANCELLED)
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "jobsm/machine.py": `from __future__ import annotations

from dataclasses import dataclass, field

from .states import JobState


class IllegalTransition(Exception):
    def __init__(self, src: JobState, dst: JobState) -> None:
        super().__init__(f"illegal transition {src.value} -> {dst.value}")
        self.src = src
        self.dst = dst


_ALLOWED: dict[JobState, frozenset[JobState]] = {
    JobState.PENDING: frozenset({JobState.RUNNING, JobState.CANCELLED}),
    JobState.RUNNING: frozenset({JobState.COMPLETED, JobState.FAILED, JobState.CANCELLED}),
    JobState.COMPLETED: frozenset(),
    JobState.FAILED: frozenset(),
    JobState.CANCELLED: frozenset(),
}


@dataclass
class JobStateMachine:
    state: JobState = JobState.PENDING
    history: list[JobState] = field(default_factory=lambda: [JobState.PENDING])

    def can_transition(self, dst: JobState) -> bool:
        return dst in _ALLOWED[self.state]

    def transition(self, dst: JobState) -> JobState:
        if not self.can_transition(dst):
            raise IllegalTransition(self.state, dst)
        self.state = dst
        self.history.append(dst)
        return self.state

    def cancel(self) -> JobState:
        if self.state is JobState.PENDING:
            return self.transition(JobState.CANCELLED)
        return self.transition(JobState.CANCELLED)
`,
  "tests/__init__.py": "",
  "tests/test_state_machine.py": `import unittest

from jobsm import IllegalTransition, JobState, JobStateMachine


class StateMachineTests(unittest.TestCase):
    def test_happy_path(self) -> None:
        sm = JobStateMachine()
        sm.transition(JobState.RUNNING)
        sm.transition(JobState.COMPLETED)
        self.assertEqual(sm.state, JobState.COMPLETED)
        self.assertEqual(
            sm.history,
            [JobState.PENDING, JobState.RUNNING, JobState.COMPLETED],
        )

    def test_completed_cannot_revive(self) -> None:
        sm = JobStateMachine()
        sm.transition(JobState.RUNNING)
        sm.transition(JobState.COMPLETED)
        with self.assertRaises(IllegalTransition):
            sm.transition(JobState.RUNNING)
        self.assertEqual(sm.state, JobState.COMPLETED)

    def test_cancel_from_pending(self) -> None:
        sm = JobStateMachine()
        sm.cancel()
        self.assertEqual(sm.state, JobState.CANCELLED)


if __name__ == "__main__":
    unittest.main()
`,
};

export const pythonStateMachineFixture: CommitReplayFixtureDefinition = {
  id: "python-state-machine",
  name: "Python job state-machine transitions",
  language: "python",
  prompt:
    "A job lifecycle state machine illegally revives completed jobs and fails to cancel pending ones. Fix the transition rules so verification passes.",
  requiredBinaries: ["python3"],
  verify: {
    command: "python3",
    args: ["-m", "unittest", "discover", "-s", "tests", "-v"],
    timeoutMs: 30_000,
  },
  testPathGlobs: ["tests/**"],
  parentFiles,
  fixFiles,
};
