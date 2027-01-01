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

/** Canonical in-memory shape after migration. */
export type Customer = {
  version: 2;
  id: string;
  displayName: string;
};

export type WireCustomer = CustomerV1 | CustomerV2;
