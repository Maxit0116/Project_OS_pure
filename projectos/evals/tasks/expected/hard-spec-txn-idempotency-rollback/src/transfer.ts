import type { TransferRequest, TransferResult } from "./types.ts";
import type { Wallet } from "./wallet.ts";
import type { Ledger } from "./ledger.ts";
import type { Outbox } from "./outbox.ts";

export class TransferService {
  #completed = new Set<string>();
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
    if (this.#completed.has(req.transferId)) {
      return { ok: true, duplicate: true };
    }

    const walletSnap = this.wallet.snapshot();
    const ledgerSnap = this.ledger.snapshot();
    const outboxSnap = this.outbox.snapshot();

    try {
      this.wallet.debit(req.from, req.amount);
      this.wallet.credit(req.to, req.amount);
      if (opts?.crashAfterWallet) throw new Error("crash-after-wallet");
      this.ledger.append(req);
      this.outbox.enqueue({
        transferId: req.transferId,
        body: JSON.stringify(req),
      });
      this.#completed.add(req.transferId);
      return { ok: true };
    } catch (err) {
      this.wallet.restore(walletSnap);
      this.ledger.restore(ledgerSnap);
      this.outbox.restore(outboxSnap);
      return { ok: false, error: err instanceof Error ? err.message : "fail" };
    }
  }
}
