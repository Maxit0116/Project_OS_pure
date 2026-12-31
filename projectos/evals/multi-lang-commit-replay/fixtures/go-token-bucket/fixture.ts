import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Go bug: token bucket refill uses truncated integer division and
 * Take() mutates capacity before checking availability.
 */
const parentFiles: Record<string, string> = {
  "go.mod": `module example.com/tokenbucket

go 1.22
`,
  "bucket/clock.go": `package bucket

// Clock abstracts time for deterministic tests.
type Clock interface {
	NowMs() int64
}

type RealClock struct{}

func (RealClock) NowMs() int64 { return 0 }
`,
  "bucket/bucket.go": `package bucket

type TokenBucket struct {
	capacity   float64
	tokens     float64
	refillPerMs float64
	lastMs     int64
	clock      Clock
}

func New(capacity float64, refillPerSecond float64, clock Clock) *TokenBucket {
	if capacity <= 0 || refillPerSecond < 0 {
		panic("invalid bucket config")
	}
	now := clock.NowMs()
	return &TokenBucket{
		capacity:    capacity,
		tokens:      capacity,
		refillPerMs: refillPerSecond / 1000.0,
		lastMs:      now,
		clock:       clock,
	}
}

func (b *TokenBucket) refill(now int64) {
	elapsed := now - b.lastMs
	if elapsed <= 0 {
		return
	}
	// BUG: integer truncation via int64 cast drops fractional refill.
	added := float64(int64(float64(elapsed) * b.refillPerMs))
	b.tokens += added
	if b.tokens > b.capacity {
		b.tokens = b.capacity
	}
	b.lastMs = now
}

func (b *TokenBucket) Take(n float64) bool {
	now := b.clock.NowMs()
	b.refill(now)
	// BUG: subtracts before availability check, permanently leaking tokens.
	b.tokens -= n
	if b.tokens < 0 {
		return false
	}
	return true
}

func (b *TokenBucket) Available() float64 {
	b.refill(b.clock.NowMs())
	return b.tokens
}
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "bucket/bucket.go": `package bucket

type TokenBucket struct {
	capacity    float64
	tokens      float64
	refillPerMs float64
	lastMs      int64
	clock       Clock
}

func New(capacity float64, refillPerSecond float64, clock Clock) *TokenBucket {
	if capacity <= 0 || refillPerSecond < 0 {
		panic("invalid bucket config")
	}
	now := clock.NowMs()
	return &TokenBucket{
		capacity:    capacity,
		tokens:      capacity,
		refillPerMs: refillPerSecond / 1000.0,
		lastMs:      now,
		clock:       clock,
	}
}

func (b *TokenBucket) refill(now int64) {
	elapsed := now - b.lastMs
	if elapsed <= 0 {
		return
	}
	added := float64(elapsed) * b.refillPerMs
	b.tokens += added
	if b.tokens > b.capacity {
		b.tokens = b.capacity
	}
	b.lastMs = now
}

func (b *TokenBucket) Take(n float64) bool {
	now := b.clock.NowMs()
	b.refill(now)
	if b.tokens < n {
		return false
	}
	b.tokens -= n
	return true
}

func (b *TokenBucket) Available() float64 {
	b.refill(b.clock.NowMs())
	return b.tokens
}
`,
  "bucket/bucket_test.go": `package bucket

import "testing"

type fakeClock struct{ ms int64 }

func (c *fakeClock) NowMs() int64 { return c.ms }

func TestTakeDoesNotLeakOnReject(t *testing.T) {
	clock := &fakeClock{ms: 0}
	b := New(5, 0, clock)
	if !b.Take(5) {
		t.Fatalf("expected initial take to succeed")
	}
	if b.Take(1) {
		t.Fatalf("expected take to fail when empty")
	}
	if got := b.Available(); got != 0 {
		t.Fatalf("tokens leaked on reject: got %v want 0", got)
	}
}

func TestFractionalRefill(t *testing.T) {
	clock := &fakeClock{ms: 0}
	b := New(10, 100, clock) // 0.1 token per ms
	if !b.Take(10) {
		t.Fatalf("drain failed")
	}
	clock.ms = 25 // 2.5 tokens if fractional refill is preserved
	got := b.Available()
	if got < 2.49 || got > 2.51 {
		t.Fatalf("refill truncated: got %v want ~2.5", got)
	}
	if !b.Take(2.5) {
		t.Fatalf("expected take after refill to succeed")
	}
}
`,
};


export const goTokenBucketFixture: CommitReplayFixtureDefinition = {
  id: "go-token-bucket",
  name: "Go token bucket refill / take",
  language: "go",
  prompt:
    "The token bucket rejects valid traffic after partial refills and sometimes permanently loses tokens on failed takes. Fix refill and take so verification passes.",
  requiredBinaries: ["go"],
  verify: {
    command: "go",
    args: ["test", "./bucket", "-count=1"],
    timeoutMs: 60_000,
  },
  testPathGlobs: ["**/*_test.go"],
  parentFiles,
  fixFiles,
};
