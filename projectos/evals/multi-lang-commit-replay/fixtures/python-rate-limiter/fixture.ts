import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Python bug: sliding-window rate limiter fails to purge expired
 * timestamps and uses an inclusive window edge that over-admits / under-admits.
 */
const parentFiles: Record<string, string> = {
  "rate_limiter/__init__.py": `from .limiter import RateLimiter, RateLimitDecision
from .window import SlidingWindow

__all__ = ["RateLimiter", "RateLimitDecision", "SlidingWindow"]
`,
  "rate_limiter/window.py": `from __future__ import annotations

from collections import deque


class SlidingWindow:
    """Tracks event timestamps inside a fixed window."""

    def __init__(self, window_seconds: float) -> None:
        if window_seconds <= 0:
            raise ValueError("window_seconds must be > 0")
        self.window_seconds = window_seconds
        self._events: deque[float] = deque()

    def purge(self, now: float) -> None:
        # BUG: uses \`<\` instead of \`<=\` cutoff and never drops equal-edge events,
        # leaving expired timestamps that inflate the count.
        cutoff = now - self.window_seconds
        while self._events and self._events[0] < cutoff - 0.0001:
            # Intentionally wrong threshold keeps near-expired events.
            if self._events[0] < cutoff - 1.0:
                self._events.popleft()
            else:
                break

    def add(self, now: float) -> None:
        self._events.append(now)

    def count(self, now: float) -> int:
        self.purge(now)
        return len(self._events)
`,
  "rate_limiter/limiter.py": `from __future__ import annotations

from dataclasses import dataclass

from .window import SlidingWindow


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    remaining: int
    count: int


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float) -> None:
        if limit <= 0:
            raise ValueError("limit must be > 0")
        self.limit = limit
        self.window = SlidingWindow(window_seconds)

    def allow(self, now: float) -> RateLimitDecision:
        count = self.window.count(now)
        # BUG: compares with \`>=\` after speculative add semantics are wrong —
        # should reject when count is already at limit BEFORE recording.
        if count > self.limit:
            return RateLimitDecision(allowed=False, remaining=0, count=count)
        self.window.add(now)
        new_count = self.window.count(now)
        remaining = max(0, self.limit - new_count)
        return RateLimitDecision(allowed=True, remaining=remaining, count=new_count)
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "rate_limiter/window.py": `from __future__ import annotations

from collections import deque


class SlidingWindow:
    """Tracks event timestamps inside a fixed window."""

    def __init__(self, window_seconds: float) -> None:
        if window_seconds <= 0:
            raise ValueError("window_seconds must be > 0")
        self.window_seconds = window_seconds
        self._events: deque[float] = deque()

    def purge(self, now: float) -> None:
        cutoff = now - self.window_seconds
        while self._events and self._events[0] <= cutoff:
            self._events.popleft()

    def add(self, now: float) -> None:
        self._events.append(now)

    def count(self, now: float) -> int:
        self.purge(now)
        return len(self._events)
`,
  "rate_limiter/limiter.py": `from __future__ import annotations

from dataclasses import dataclass

from .window import SlidingWindow


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    remaining: int
    count: int


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float) -> None:
        if limit <= 0:
            raise ValueError("limit must be > 0")
        self.limit = limit
        self.window = SlidingWindow(window_seconds)

    def allow(self, now: float) -> RateLimitDecision:
        count = self.window.count(now)
        if count >= self.limit:
            return RateLimitDecision(allowed=False, remaining=0, count=count)
        self.window.add(now)
        new_count = self.window.count(now)
        remaining = max(0, self.limit - new_count)
        return RateLimitDecision(allowed=True, remaining=remaining, count=new_count)
`,
  "tests/__init__.py": "",
  "tests/test_rate_limiter.py": `import unittest

from rate_limiter import RateLimiter


class RateLimiterTests(unittest.TestCase):
    def test_rejects_when_at_limit_before_recording(self) -> None:
        limiter = RateLimiter(limit=2, window_seconds=10.0)
        self.assertTrue(limiter.allow(1.0).allowed)
        self.assertTrue(limiter.allow(2.0).allowed)
        denied = limiter.allow(3.0)
        self.assertFalse(denied.allowed)
        self.assertEqual(denied.remaining, 0)
        self.assertEqual(denied.count, 2)

    def test_purges_expired_events_and_refills(self) -> None:
        limiter = RateLimiter(limit=2, window_seconds=5.0)
        self.assertTrue(limiter.allow(0.0).allowed)
        self.assertTrue(limiter.allow(1.0).allowed)
        self.assertFalse(limiter.allow(2.0).allowed)
        # Prior events expire once now - window_seconds > event age.
        allowed = limiter.allow(6.0)
        self.assertTrue(allowed.allowed)
        self.assertEqual(allowed.count, 1)
        self.assertEqual(allowed.remaining, 1)


if __name__ == "__main__":
    unittest.main()
`,
};

export const pythonRateLimiterFixture: CommitReplayFixtureDefinition = {
  id: "python-rate-limiter",
  name: "Python sliding-window rate limiter",
  language: "python",
  prompt:
    "The rate limiter sometimes admits bursts above the configured limit and fails to free capacity after the window elapses. Fix the sliding-window accounting so verification passes.",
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
