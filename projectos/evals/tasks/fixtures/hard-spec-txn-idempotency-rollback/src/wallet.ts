import type { AccountId } from "./types.ts";

/** BUG: mutates immediately with no staging/rollback helpers used by transfer. */
export class Wallet {
  #balances = new Map<AccountId, number>();

  seed(id: AccountId, amount: number): void {
    this.#balances.set(id, amount);
  }

  balance(id: AccountId): number {
    return this.#balances.get(id) ?? 0;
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
