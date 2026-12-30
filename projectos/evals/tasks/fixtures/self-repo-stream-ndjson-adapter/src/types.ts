export type NdjsonHandler<T> = (value: T) => void | Promise<void>;

export type AdapterEvent =
  | { type: "record"; value: unknown }
  | { type: "partial" }
  | { type: "backpressure" }
  | { type: "error"; message: string };
