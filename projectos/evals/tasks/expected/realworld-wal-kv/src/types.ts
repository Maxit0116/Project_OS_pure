export type WalBackend = {
  read(): string;
  append(line: string): void;
  truncate(data: string): void;
};

export type WalRecord =
  | { op: "set"; k: string; v: string }
  | { op: "del"; k: string };

export type KvStore = {
  set(key: string, value: string): void;
  delete(key: string): void;
  get(key: string): string | undefined;
  begin(): Transaction;
  recover(): void;
  compact(): void;
  walBytes(): number;
};

export type Transaction = {
  set(key: string, value: string): void;
  delete(key: string): void;
  commit(): void;
  rollback(): void;
};

export function createMemoryBackend(): WalBackend {
  let data = "";
  return {
    read: () => data,
    append: (line) => {
      data += line;
    },
    truncate: (next) => {
      data = next;
    },
  };
}