import type { AccountId } from "./types.ts";

export class Wallet {
  #balances = new Map<AccountId, number>();

  seed(id: AccountId, amount: number): void {
    this.#balances.set(id, amount);
  }

  balance(id: AccountId): number {
    return this.#balances.get(id) ?? 0;
  }

  snapshot(): Map<AccountId, number> {
    return new Map(this.#balances);
  }

  restore(snap: Map<AccountId, number>): void {
    this.#balances = new Map(snap);
  }

  debit(id: AccountId, amount: number): void {
    const bal = this.balance(id);
    if (bal < amount) throw new Error("insufficient");
    this.#balances.set(id, bal - amount);
  }

  credit(id: AccountId, amount: number): void {
    this.#balances.set(id, this.balance(id) + amount);
  }
}
