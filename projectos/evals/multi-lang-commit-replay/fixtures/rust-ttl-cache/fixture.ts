import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Rust bug: TTL cache fails to invalidate on write (stale hits) and
 * uses an off-by-one clock so entries expire one tick too late.
 */
const parentFiles: Record<string, string> = {
  "Cargo.toml": `[package]
name = "ttl_cache"
version = "0.1.0"
edition = "2021"

[lib]
path = "src/lib.rs"
`,
  "src/lib.rs": `pub mod cache;
pub mod clock;

pub use cache::TtlCache;
pub use clock::{Clock, ManualClock};
`,
  "src/clock.rs": `/// Monotonic tick clock for deterministic tests.
pub trait Clock {
    fn now(&self) -> u64;
}

#[derive(Default)]
pub struct ManualClock {
    pub ticks: u64,
}

impl Clock for ManualClock {
    fn now(&self) -> u64 {
        self.ticks
    }
}

impl ManualClock {
    pub fn advance(&mut self, by: u64) {
        self.ticks = self.ticks.saturating_add(by);
    }
}
`,
  "src/cache.rs": `use crate::clock::Clock;
use std::collections::HashMap;

struct Entry<V> {
    value: V,
    expires_at: u64,
    generation: u64,
}

pub struct TtlCache<V> {
    ttl: u64,
    generation: u64,
    map: HashMap<String, Entry<V>>,
}

impl<V: Clone> TtlCache<V> {
    pub fn new(ttl: u64) -> Self {
        Self {
            ttl,
            generation: 0,
            map: HashMap::new(),
        }
    }

    pub fn insert(&mut self, key: impl Into<String>, value: V, clock: &impl Clock) {
        let key = key.into();
        // BUG: does not bump generation / overwrite expires_at relative to now,
        // so a prior stale entry can still be served after "insert".
        if let Some(existing) = self.map.get_mut(&key) {
            existing.value = value;
            // Intentionally leave expires_at + generation untouched.
            return;
        }
        // BUG: expires one tick late (ttl + 1).
        let expires_at = clock.now().saturating_add(self.ttl).saturating_add(1);
        self.map.insert(
            key,
            Entry {
                value,
                expires_at,
                generation: self.generation,
            },
        );
    }

    pub fn get(&self, key: &str, clock: &impl Clock) -> Option<V> {
        let entry = self.map.get(key)?;
        // BUG: uses \`<\` instead of \`<=\` so the expiry tick still hits.
        if clock.now() < entry.expires_at {
            return Some(entry.value.clone());
        }
        None
    }

    pub fn invalidate_all(&mut self) {
        self.generation = self.generation.saturating_add(1);
        // BUG: leaves map entries in place — get still returns stale values.
    }
}
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "src/cache.rs": `use crate::clock::Clock;
use std::collections::HashMap;

struct Entry<V> {
    value: V,
    expires_at: u64,
    generation: u64,
}

pub struct TtlCache<V> {
    ttl: u64,
    generation: u64,
    map: HashMap<String, Entry<V>>,
}

impl<V: Clone> TtlCache<V> {
    pub fn new(ttl: u64) -> Self {
        Self {
            ttl,
            generation: 0,
            map: HashMap::new(),
        }
    }

    pub fn insert(&mut self, key: impl Into<String>, value: V, clock: &impl Clock) {
        let key = key.into();
        let expires_at = clock.now().saturating_add(self.ttl);
        self.map.insert(
            key,
            Entry {
                value,
                expires_at,
                generation: self.generation,
            },
        );
    }

    pub fn get(&self, key: &str, clock: &impl Clock) -> Option<V> {
        let entry = self.map.get(key)?;
        if entry.generation != self.generation {
            return None;
        }
        if clock.now() < entry.expires_at {
            return Some(entry.value.clone());
        }
        None
    }

    pub fn invalidate_all(&mut self) {
        self.generation = self.generation.saturating_add(1);
        self.map.clear();
    }
}
`,
  "tests/verify.rs": `use ttl_cache::{ManualClock, TtlCache};

#[test]
fn insert_overwrites_and_refreshes_ttl() {
    let mut clock = ManualClock::default();
    let mut cache = TtlCache::new(5);
    cache.insert("k", 1, &clock);
    clock.advance(3);
    cache.insert("k", 2, &clock);
    // Refreshed expiry is 3+5=8. Stale (non-refresh) expiry was 0+5+1=6.
    clock.advance(3); // now=6 — must still hit after refresh
    assert_eq!(cache.get("k", &clock), Some(2));
    clock.advance(3); // now=9 > 8
    assert_eq!(cache.get("k", &clock), None);
}

#[test]
fn expires_on_ttl_boundary() {
    let mut clock = ManualClock::default();
    let mut cache = TtlCache::new(2);
    cache.insert("a", 7, &clock);
    clock.advance(2);
    assert_eq!(cache.get("a", &clock), None);
}

#[test]
fn invalidate_all_drops_entries() {
    let clock = ManualClock::default();
    let mut cache = TtlCache::new(100);
    cache.insert("x", 9, &clock);
    cache.invalidate_all();
    assert_eq!(cache.get("x", &clock), None);
}
`,
};

export const rustTtlCacheFixture: CommitReplayFixtureDefinition = {
  id: "rust-ttl-cache",
  name: "Rust TTL cache invalidation",
  language: "rust",
  prompt:
    "A TTL cache serves stale values after overwrite and after invalidate_all, and entries linger one tick past expiry. Fix insert refresh, expiry, and invalidation so verification passes.",
  requiredBinaries: ["cargo"],
  verify: {
    command: "cargo",
    args: ["test", "--tests", "--", "--nocapture"],
    timeoutMs: 120_000,
  },
  testPathGlobs: ["tests/**"],
  parentFiles,
  fixFiles,
};
