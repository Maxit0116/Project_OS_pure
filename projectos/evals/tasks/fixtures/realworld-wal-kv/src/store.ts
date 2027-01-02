import type { KvStore, Transaction, WalBackend, WalRecord } from "./types.ts";
import { compactSnapshot } from "./compact.ts";
import { formatRecord, parseCompleteLines } from "./wal.ts";

function applyRecord(map: Map<string, string>, record: WalRecord): void {
  if (record.op === "set") {
    map.set(record.k, record.v);
  }
}

/**
 * BUGS:
 * - delete() does not remove keys or append WAL
 * - recover() keeps torn tail and may throw on parse
 * - transactions apply to memory immediately on set/delete (before commit)
 */
export function createWalStore(backend: WalBackend): KvStore {
  const data = new Map<string, string>();

  function replay(records: WalRecord[]): void {
    for (const rec of records) {
      applyRecord(data, rec);
    }
  }

  function set(key: string, value: string): void {
    const rec: WalRecord = { op: "set", k: key, v: value };
    backend.append(formatRecord(rec));
    data.set(key, value);
  }

  function del(_key: string): void {
    // BUG: no-op delete
  }

  function get(key: string): string | undefined {
    return data.get(key);
  }

  function walBytes(): number {
    return backend.read().length;
  }

  function recover(): void {
    data.clear();
    const raw = backend.read();
    const { complete } = parseCompleteLines(raw);
    // BUG: tries to parse remainder as JSON even when torn
    const tail = raw.split("\n").pop() ?? "";
    if (tail.trim()) {
      try {
        complete.push(JSON.parse(tail) as WalRecord);
      } catch {
        // ignore
      }
    }
    replay(complete);
  }

  function compact(): void {
    compactSnapshot(backend, data);
  }

  function begin(): Transaction {
    const staged: WalRecord[] = [];
    let open = true;

    return {
      set(key: string, value: string) {
        if (!open) throw new Error("transaction closed");
        const rec = { op: "set" as const, k: key, v: value };
        staged.push(rec);
        // BUG: apply before commit
        data.set(key, value);
      },
      delete(key: string) {
        if (!open) throw new Error("transaction closed");
        staged.push({ op: "del", k: key });
        data.delete(key);
      },
      commit() {
        if (!open) return;
        open = false;
        for (const rec of staged) {
          backend.append(formatRecord(rec));
        }
      },
      rollback() {
        open = false;
        staged.length = 0;
      },
    };
  }

  try {
    recover();
  } catch {
    // leave empty
  }

  return { set, delete: del, get, begin, recover, compact, walBytes };
}