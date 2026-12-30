import type {
  JobRecord,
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

/** Migrate any supported serialized state to v2. */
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
  return {
    version: 2,
    exportedAt,
    jobs: state.jobs.map(
      (j): JobRecord => ({
        id: j.id,
        tenantId: j.tenant,
        name: j.name,
        priority: clampPriority(j.priority),
        status: j.status as JobRecord["status"],
        payload: { ...j.payload },
        createdAt: j.createdAt,
        updatedAt: j.updatedAt,
        ...(j.parentId ? { parentId: j.parentId } : {}),
      }),
    ),
  };
}

function clampPriority(n: number): JobRecord["priority"] {
  const p = Math.max(0, Math.min(9, Math.floor(n)));
  return p as JobRecord["priority"];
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
