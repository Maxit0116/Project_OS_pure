export type MoneyV1 = {
  version: 1;
  id: string;
  /** Major currency units as float — legacy. */
  amount: number;
  currency: string;
};

export type MoneyV2 = {
  version: 2;
  id: string;
  /** Integer minor units. */
  amountMinor: number;
  currency: string;
};

export type Money = MoneyV1 | MoneyV2;

export function isV2(m: Money): m is MoneyV2 {
  return m.version === 2;
}
