export type Ok<T> = { ok: true; value: T };
export type Err<E = string> = { ok: false; error: E };
export type Result<T, E = string> = Ok<T> | Err<E>;

export type User = { id: string; role: "admin" | "member" | "guest" };
export type AuthedUser = User & { role: "admin" | "member" };

/** BUG: does not narrow — always returns Result without type predicate. */
export function isOk<T, E>(r: Result<T, E>): boolean {
  return (r as Ok<T>).ok === true;
}

/** BUG: does not refine role to AuthedUser. */
export function isAuthed(user: User): boolean {
  return user.role === "admin" || user.role === "member";
}
