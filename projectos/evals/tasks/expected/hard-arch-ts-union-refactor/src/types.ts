export type Ok<T> = { ok: true; value: T };
export type Err = { ok: false; error: string };
export type Result<T> = Ok<T> | Err;

export type TextEvent =
  | { kind: "message"; text: string }
  | { kind: "error"; code: number; text: string }
  | { kind: "ping" };

export type ParsedEvent = TextEvent;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err(error: string): Err {
  return { ok: false, error };
}
