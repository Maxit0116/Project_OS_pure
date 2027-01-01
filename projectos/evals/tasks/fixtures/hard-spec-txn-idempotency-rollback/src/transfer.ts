import type { TransferRequest, TransferResult } from "./types.ts";
import type { Wallet } from "./wallet.ts";
import type { Ledger } from "./ledger.ts";
import type { Outbox } from "./outbox.ts";

/**
 * BUG: applies wallet/ledger/outbox immediately; crashAfterWallet leaves partial
 * state; completed transferIds are not remembered → double-apply on retry.
 */
export class TransferService {
  readonly wallet: Wallet;
  readonly ledger: Ledger;
  readonly outbox: Outbox;

  constructor(wallet: Wallet, ledger: Ledger, outbox: Outbox) {
    this.wallet = wallet;
    this.ledger = ledger;
    this.outbox = outbox;
  }

  execute(
    req: TransferRequest,
    opts?: { crashAfterWallet?: boolean },
  ): TransferResult {
    try {
      this.wallet.debit(req.from, req.amount);
      this.wallet.credit(req.to, req.amount);
      if (opts?.crashAfterWallet) throw new Error("crash-after-wallet");
      this.ledger.append(req);
      this.outbox.enqueue({
        transferId: req.transferId,
        body: JSON.stringify(req),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "fail" };
    }
  }
}
