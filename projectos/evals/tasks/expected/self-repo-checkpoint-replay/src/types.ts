export type EventRecord = { seq: number; at: number; type: string; payload: string };

export type Backend = {
  read(): string;
  append(line: string): void;
  appendRaw(chunk: string): void;
  replace(text: string): void;
  bytes(): number;
};

export type RecoveredState = { cursor: number; values: Record<string, string> };
