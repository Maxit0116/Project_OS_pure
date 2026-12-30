export type NdjsonHandler<T> = (value: T) => void | Promise<void>;
