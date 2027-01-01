import type { CommitReplayFixtureDefinition } from "../types.js";
import { goJsonEscapeParserFixture } from "./go-json-escape-parser/fixture.js";
import { goTokenBucketFixture } from "./go-token-bucket/fixture.js";
import { pythonRateLimiterFixture } from "./python-rate-limiter/fixture.js";
import { pythonStateMachineFixture } from "./python-state-machine/fixture.js";
import { rustChecksumFixture } from "./rust-checksum/fixture.js";
import { rustTtlCacheFixture } from "./rust-ttl-cache/fixture.js";
import { typescriptAsyncMutexRaceFixture } from "./typescript-async-mutex-race/fixture.js";
import { typescriptInvoiceTotalFixture } from "./typescript-invoice-total/fixture.js";

export const MULTI_LANG_COMMIT_REPLAY_FIXTURES: readonly CommitReplayFixtureDefinition[] =
  [
    typescriptInvoiceTotalFixture,
    typescriptAsyncMutexRaceFixture,
    pythonRateLimiterFixture,
    pythonStateMachineFixture,
    goTokenBucketFixture,
    goJsonEscapeParserFixture,
    rustChecksumFixture,
    rustTtlCacheFixture,
  ];

export function getCommitReplayFixture(
  id: string,
): CommitReplayFixtureDefinition | undefined {
  return MULTI_LANG_COMMIT_REPLAY_FIXTURES.find((fixture) => fixture.id === id);
}

export {
  goJsonEscapeParserFixture,
  goTokenBucketFixture,
  pythonRateLimiterFixture,
  pythonStateMachineFixture,
  rustChecksumFixture,
  rustTtlCacheFixture,
  typescriptAsyncMutexRaceFixture,
  typescriptInvoiceTotalFixture,
};
