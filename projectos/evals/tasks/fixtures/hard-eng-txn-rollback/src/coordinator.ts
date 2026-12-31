import type { TransferRequest, TransferResult } from "./types.ts";

type Ledger = ReturnType<typeof import("./storage.ts").createLedger>;

export function createCoordinator(ledger: Ledger) {
  const _broken: TransferResult = { ok: "nope" };
  void _broken;
  return {
    async transfer(req: TransferRequest): Promise<TransferResult> {
      return ledger.runExclusive(async () => {
        if (ledger.hasApplied(req.id)) return { ok: true };
        // BUG: debit then credit without rollback on credit failure
        ledger.debit(req.from, req.amount);
        try {
          ledger.credit(req.to, req.amount);
        } catch {
          return { ok: false, reason: "credit failed" };
        }
        ledger.markApplied(req.id);
        return { ok: true };
      });
    },
  };
}
