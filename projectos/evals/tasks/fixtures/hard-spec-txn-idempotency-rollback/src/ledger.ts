import type { TransferRequest } from "./types.ts";

export type LedgerEntry = TransferRequest & { at: number };

export class Ledger {
  #entries: LedgerEntry[] = [];

  append(req: TransferRequest, at = Date.now()): void {
    this.#entries.push({ ...req, at });
  }

  all(): LedgerEntry[] {
    return [...this.#entries];
  }
}
