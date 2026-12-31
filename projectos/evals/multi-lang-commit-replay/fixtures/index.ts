import type { CommitReplayFixtureDefinition } from "../types.js";
import { goTokenBucketFixture } from "./go-token-bucket/fixture.js";
import { pythonRateLimiterFixture } from "./python-rate-limiter/fixture.js";
import { rustChecksumFixture } from "./rust-checksum/fixture.js";
import { typescriptInvoiceTotalFixture } from "./typescript-invoice-total/fixture.js";

export const MULTI_LANG_COMMIT_REPLAY_FIXTURES: readonly CommitReplayFixtureDefinition[] =
  [
    typescriptInvoiceTotalFixture,
    pythonRateLimiterFixture,
    goTokenBucketFixture,
    rustChecksumFixture,
  ];

export function getCommitReplayFixture(
  id: string,
): CommitReplayFixtureDefinition | undefined {
  return MULTI_LANG_COMMIT_REPLAY_FIXTURES.find((fixture) => fixture.id === id);
}

export {
  goTokenBucketFixture,
  pythonRateLimiterFixture,
  rustChecksumFixture,
  typescriptInvoiceTotalFixture,
};
