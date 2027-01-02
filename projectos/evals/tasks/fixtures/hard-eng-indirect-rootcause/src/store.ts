import type { TenantRecord } from "./types.ts";
import { normalizeTenantId } from "./normalize.ts";

export function createStore() {
  const rows = new Map<string, TenantRecord>();
  return {
    put(record: TenantRecord): void {
      // BUG: stores under raw tenantId without normalize+day composite
      rows.set(record.tenantId, record);
    },
    get(tenantId: string, dayKey: string): TenantRecord | undefined {
      void dayKey;
      return rows.get(tenantId) ?? rows.get(normalizeTenantId(tenantId));
    },
  };
}
