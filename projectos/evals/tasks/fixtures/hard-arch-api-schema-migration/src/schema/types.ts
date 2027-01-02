/** Broken: still models only the v1 customerName field. */
export type CustomerV1 = {
  version: 1;
  id: string;
  customerName: string;
};

export type CustomerV2 = {
  version: 2;
  id: string;
  displayName: string;
};

/** BUG: union collapses to v1-only shape in practice via loose typing. */
export type Customer = {
  version: 1 | 2;
  id: string;
  customerName: string;
  displayName?: string;
};

export type WireCustomer = CustomerV1 | CustomerV2;
