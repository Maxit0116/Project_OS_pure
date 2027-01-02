export function createLedger(initial: Record<string, number>) {
  const balances = new Map(Object.entries(initial));
  let failCredit = false;
  const applied = new Set<string>();
  let chain: Promise<void> = Promise.resolve();

  function get(id: string): number {
    return balances.get(id) ?? 0;
  }

  function debit(id: string, amount: number): void {
    balances.set(id, get(id) - amount);
  }

  function credit(id: string, amount: number): void {
    if (failCredit) {
      failCredit = false;
      throw new Error("credit failed");
    }
    balances.set(id, get(id) + amount);
  }

  // BUG: no mutex — concurrent mutations race
  async function runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    return await fn();
  }

  return {
    get,
    debit,
    credit,
    failNextCredit() { failCredit = true; },
    hasApplied(id: string) { return applied.has(id); },
    markApplied(id: string) { applied.add(id); },
    runExclusive,
  };
}
