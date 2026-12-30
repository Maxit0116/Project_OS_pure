export type Item = { id: string; score: number; tag: string };

export type PageRequest = {
  limit: number;
  /** Opaque cursor; null/undefined = start. */
  cursor?: string | null;
  tag?: string;
};

export type PageResult = {
  items: Item[];
  nextCursor: string | null;
};
