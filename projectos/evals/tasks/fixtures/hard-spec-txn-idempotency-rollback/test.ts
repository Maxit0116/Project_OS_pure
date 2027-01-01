import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Ledger, Outbox, TransferService, Wallet } from "./src/index.ts";

function setup() {
  const wallet = new Wallet();
  wallet.seed("a", 100);
  wallet.seed("b", 0);
  return {
    wallet,
    ledger: new Ledger(),
    outbox: new Outbox(),
  };
}

describe("txn idempotency rollback", () => {
  it("commits wallet+ledger+outbox together", () => {
    const s = setup();
    const svc = new TransferService(s.wallet, s.ledger, s.outbox);
    const r = svc.execute({ transferId: "t1", from: "a", to: "b", amount: 40 });
    assert.equal(r.ok, true);
    assert.equal(s.wallet.balance("a"), 60);
    assert.equal(s.wallet.balance("b"), 40);
    assert.equal(s.ledger.all().length, 1);
    assert.equal(s.outbox.pending().length, 1);
  });

  it("rolls back all modules on mid-flight crash", () => {
    const s = setup();
    const svc = new TransferService(s.wallet, s.ledger, s.outbox);
    const r = svc.execute(
      { transferId: "t2", from: "a", to: "b", amount: 25 },
      { crashAfterWallet: true },
    );
    assert.equal(r.ok, false);
    assert.equal(s.wallet.balance("a"), 100);
    assert.equal(s.wallet.balance("b"), 0);
    assert.equal(s.ledger.all().length, 0);
    assert.equal(s.outbox.pending().length, 0);
  });

  it("retries with same transferId are idempotent", () => {
    const s = setup();
    const svc = new TransferService(s.wallet, s.ledger, s.outbox);
    const req = { transferId: "t3", from: "a", to: "b", amount: 10 };
    assert.equal(svc.execute(req).ok, true);
    const again = svc.execute(req);
    assert.equal(again.ok, true);
    assert.equal(again.ok && again.duplicate === true, true);
    assert.equal(s.wallet.balance("a"), 90);
    assert.equal(s.wallet.balance("b"), 10);
    assert.equal(s.ledger.all().length, 1);
    assert.equal(s.outbox.pending().length, 1);
  });
});
