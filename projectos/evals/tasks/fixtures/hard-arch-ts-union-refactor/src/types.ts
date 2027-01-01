/** BUG: loosely typed unions that defeat narrowing. */
export type Ok<T> = { ok: true; value: T; error?: undefined };
export type Err = { ok: false; value?: undefined; error: string };
export type Result<T> = Ok<T> | Err;

export type TextEvent = {
  kind: string;
  text?: string;
  code?: number;
  meta?: Record<string, unknown>;
};

export type ParsedEvent = TextEvent;
