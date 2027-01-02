import type { KvStore, Transaction, WalBackend, WalRecord } from "./types.ts";
import { compactSnapshot } from "./compact.ts";
import { formatRecord, isValidJsonLine, parseCompleteLines } from "./wal.ts";

function applyRecord(map: Map<string, string>, record: WalRecord): void {
  if (record.op === "set") {
    map.set(record.k, record.v);
    return;
  }
  map.delete(record.k);
}

export function createWalStore(backend: WalBackend): KvStore {
  const data = new Map<string, string>();

  function replay(records: WalRecord[]): void {
    for (const rec of records) {
      applyRecord(data, rec);
    }
  }

  function appendRecord(record: WalRecord): void {
    backend.append(formatRecord(record));
    applyRecord(data, record);
  }

  function set(key: string, value: string): void {
    appendRecord({ op: "set", k: key, v: value });
  }

  function del(key: string): void {
    appendRecord({ op: "del", k: key });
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
    const { complete, remainder } = parseCompleteLines(raw);
    if (remainder && !isValidJsonLine(remainder)) {
      const keep = raw.slice(0, raw.length - remainder.length);
      backend.truncate(keep);
      replay(parseCompleteLines(keep).complete);
      return;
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
        staged.push({ op: "set", k: key, v: value });
      },
      delete(key: string) {
        if (!open) throw new Error("transaction closed");
        staged.push({ op: "del", k: key });
      },
      commit() {
        if (!open) return;
        open = false;
        for (const rec of staged) {
          appendRecord(rec);
        }
      },
      rollback() {
        open = false;
        staged.length = 0;
      },
    };
  }

  recover();

  return { set, delete: del, get, begin, recover, compact, walBytes };
}