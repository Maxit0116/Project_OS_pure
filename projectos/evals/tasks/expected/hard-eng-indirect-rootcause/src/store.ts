import type { TenantRecord } from "./types.ts";
import { normalizeTenantId } from "./normalize.ts";

function rowKey(tenantId: string, dayKey: string): string {
  return `${normalizeTenantId(tenantId)}|${dayKey}`;
}

export function createStore() {
  const rows = new Map<string, TenantRecord>();
  return {
    put(record: TenantRecord): void {
      rows.set(rowKey(record.tenantId, record.dayKey), {
        ...record,
        tenantId: normalizeTenantId(record.tenantId),
      });
    },
    get(tenantId: string, dayKey: string): TenantRecord | undefined {
      return rows.get(rowKey(tenantId, dayKey));
    },
  };
}
