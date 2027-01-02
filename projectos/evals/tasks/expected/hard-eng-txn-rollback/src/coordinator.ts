import type { TransferRequest, TransferResult } from "./types.ts";

type Ledger = ReturnType<typeof import("./storage.ts").createLedger>;

export function createCoordinator(ledger: Ledger) {
  return {
    async transfer(req: TransferRequest): Promise<TransferResult> {
      return ledger.runExclusive(async () => {
        if (ledger.hasApplied(req.id)) return { ok: true };
        const fromBefore = ledger.get(req.from);
        const toBefore = ledger.get(req.to);
        ledger.debit(req.from, req.amount);
        try {
          ledger.credit(req.to, req.amount);
        } catch {
          ledger.setBalance(req.from, fromBefore);
          ledger.setBalance(req.to, toBefore);
          return { ok: false, reason: "credit failed" };
        }
        ledger.markApplied(req.id);
        return { ok: true };
      });
    },
  };
}
