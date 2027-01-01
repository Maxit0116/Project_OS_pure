export type Item = { id: string; seq: number; value: string };

export type Page = {
  items: Item[];
  /** Opaque cursor for the next page, or null when exhausted. */
  nextCursor: string | null;
};

export type PageRequest = {
  limit: number;
  cursor?: string | null;
};
