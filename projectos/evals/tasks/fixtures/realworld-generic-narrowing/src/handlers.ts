import type { AuthedUser, Result, User } from "./types.ts";
import { isAuthed, isOk } from "./types.ts";
import { parseUser } from "./parse.ts";

export function authorize(raw: unknown): Result<AuthedUser> {
  const parsed = parseUser(raw);
  if (!isOk(parsed)) {
    return { ok: false, error: (parsed as { error: string }).error };
  }
  const user = (parsed as { ok: true; value: User }).value;
  // BUG: returns User even when guest — should reject guests.
  if (!isAuthed(user)) {
    // incorrectly still returns guest as if authed
    return { ok: true, value: user as AuthedUser };
  }
  return { ok: true, value: user as AuthedUser };
}

export function displayName(user: User): string {
  if (isAuthed(user)) {
    return `${user.role}:${user.id}`;
  }
  return `guest:${user.id}`;
}
