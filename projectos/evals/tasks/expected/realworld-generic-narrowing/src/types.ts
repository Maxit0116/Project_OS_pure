export type Ok<T> = { ok: true; value: T };
export type Err<E = string> = { ok: false; error: E };
export type Result<T, E = string> = Ok<T> | Err<E>;

export type User = { id: string; role: "admin" | "member" | "guest" };
export type AuthedUser = User & { role: "admin" | "member" };

export function isOk<T, E>(r: Result<T, E>): r is Ok<T> {
  return r.ok === true;
}

export function isAuthed(user: User): user is AuthedUser {
  return user.role === "admin" || user.role === "member";
}
