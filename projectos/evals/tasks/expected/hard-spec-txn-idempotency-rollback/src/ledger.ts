import type { TransferRequest } from "./types.ts";

export type LedgerEntry = TransferRequest & { at: number };

export class Ledger {
  #entries: LedgerEntry[] = [];

  append(req: TransferRequest, at = Date.now()): void {
    this.#entries.push({ ...req, at });
  }

  snapshot(): LedgerEntry[] {
    return this.#entries.map((e) => ({ ...e }));
  }

  restore(entries: LedgerEntry[]): void {
    this.#entries = entries.map((e) => ({ ...e }));
  }

  all(): LedgerEntry[] {
    return [...this.#entries];
  }
}
