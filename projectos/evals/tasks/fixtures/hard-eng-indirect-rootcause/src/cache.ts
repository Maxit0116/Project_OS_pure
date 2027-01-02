import type { TenantRecord } from "./types.ts";

export function createCache() {
  const map = new Map<string, TenantRecord>();
  return {
    get(key: string): TenantRecord | undefined {
      return map.get(key);
    },
    set(key: string, value: TenantRecord): void {
      map.set(key, value);
    },
  };
}
