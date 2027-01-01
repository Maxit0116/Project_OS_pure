import type { WireCustomer } from "../schema/types.ts";
import { adaptIncoming, adaptOutgoing, toV1Compat } from "../adapter/compat.ts";
import { CustomerStore } from "../store/records.ts";
import { serializeCustomer } from "../format/serialize.ts";
import { validateWire } from "../schema/validate.ts";

export function createCustomerApi(store = new CustomerStore()) {
  function put(wire: WireCustomer): { ok: true; body: string } | { ok: false; error: string } {
    const err = validateWire(wire);
    if (err) return { ok: false, error: err };
    const customer = adaptIncoming(wire);
    store.upsert(customer);
    // BUG: serializes using legacy customerName field.
    return { ok: true, body: serializeCustomer(customer) };
  }

  function get(id: string, asVersion: 1 | 2 = 2): string | undefined {
    const customer = store.get(id);
    if (!customer) return undefined;
    if (asVersion === 1) {
      return JSON.stringify(toV1Compat(customer));
    }
    return JSON.stringify(adaptOutgoing(customer));
  }

  function lookup(name: string): string | undefined {
    const customer = store.findByName(name);
    return customer ? serializeCustomer(customer) : undefined;
  }

  return { put, get, lookup, store };
}
