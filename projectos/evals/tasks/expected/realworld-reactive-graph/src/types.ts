export type Cell<T> = {
  id: string;
  get(): T;
  set(v: T): void;
};

export type Computed<T> = {
  id: string;
  get(): T;
};

export type ReactiveGraph = {
  cell<T>(init: T): Cell<T>;
  computed<T>(fn: () => T): Computed<T>;
};