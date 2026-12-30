import type { Result, User } from "./types.ts";
import { isOk } from "./types.ts";

export function parseUser(raw: unknown): Result<User> {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "not_object" };
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || rec.id.length === 0) {
    return { ok: false, error: "bad_id" };
  }
  if (rec.role !== "admin" && rec.role !== "member" && rec.role !== "guest") {
    return { ok: false, error: "bad_role" };
  }
  return { ok: true, value: { id: rec.id, role: rec.role } };
}

export function requireUser(raw: unknown): User {
  const parsed = parseUser(raw);
  if (!isOk(parsed)) {
    throw new Error(parsed.error);
  }
  return parsed.value;
}
