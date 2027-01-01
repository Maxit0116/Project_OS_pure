import type { Customer } from "../schema/types.ts";

/**
 * BUG: indexes by customerName (v1) and returns stale keys after migration.
 */
export class CustomerStore {
  #byId = new Map<string, Customer>();
  #byName = new Map<string, string>();

  upsert(customer: Customer): void {
    this.#byId.set(customer.id, customer);
    this.#byName.set(customer.customerName.toLowerCase(), customer.id);
  }

  get(id: string): Customer | undefined {
    return this.#byId.get(id);
  }

  findByName(name: string): Customer | undefined {
    const id = this.#byName.get(name.toLowerCase());
    return id ? this.#byId.get(id) : undefined;
  }

  all(): Customer[] {
    return [...this.#byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
}
