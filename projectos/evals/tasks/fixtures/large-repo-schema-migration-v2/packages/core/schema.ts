import type {
  SerializedState,
  SerializedStateV1,
  SerializedStateV2,
} from "./types.ts";

export function isV1(state: SerializedState): state is SerializedStateV1 {
  return state.version === 1;
}

export function isV2(state: SerializedState): state is SerializedStateV2 {
  return state.version === 2;
}

/** BUG: refuses v1 instead of migrating. */
export function migrateToV2(
  state: SerializedState,
  exportedAt: number,
): SerializedStateV2 {
  if (isV2(state)) {
    return {
      version: 2,
      exportedAt: state.exportedAt ?? exportedAt,
      jobs: state.jobs.map((j) => ({ ...j })),
    };
  }
  throw new Error("unsupported schema version: 1");
}

export function parseSerializedState(raw: unknown): SerializedState {
  if (!raw || typeof raw !== "object") {
    throw new Error("invalid serialized state");
  }
  const v = (raw as { version?: unknown }).version;
  if (v !== 1 && v !== 2) {
    throw new Error(`unsupported schema version: ${String(v)}`);
  }
  return raw as SerializedState;
}
