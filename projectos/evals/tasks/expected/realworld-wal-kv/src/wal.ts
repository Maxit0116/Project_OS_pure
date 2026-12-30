import type { WalRecord } from "./types.ts";

export function formatRecord(record: WalRecord): string {
  return `${JSON.stringify(record)}\n`;
}

export function parseCompleteLines(raw: string): { complete: WalRecord[]; remainder: string } {
  const lines = raw.split("\n");
  const remainder = lines.pop() ?? "";
  const complete: WalRecord[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    complete.push(JSON.parse(line) as WalRecord);
  }
  return { complete, remainder };
}

export function isValidJsonLine(line: string): boolean {
  if (!line.trim()) return true;
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}