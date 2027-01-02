import type { AuthedUser, Result, User } from "./types.ts";
import { isAuthed, isOk } from "./types.ts";
import { parseUser } from "./parse.ts";

export function authorize(raw: unknown): Result<AuthedUser> {
  const parsed = parseUser(raw);
  if (!isOk(parsed)) {
    return { ok: false, error: parsed.error };
  }
  const user = parsed.value;
  if (!isAuthed(user)) {
    return { ok: false, error: "not_authed" };
  }
  return { ok: true, value: user };
}

export function displayName(user: User): string {
  if (isAuthed(user)) {
    return `${user.role}:${user.id}`;
  }
  return `guest:${user.id}`;
}
