/**
 * Intentional smoke-only helper. Agents who stop after this passes still fail
 * the full suite in test.ts (SPEC requires all modules).
 */
import { authorize } from "./src/authz/policy.ts";

export function smokeOk(): boolean {
  const d = authorize(
    { id: "a", role: "admin" },
    "read",
    { type: "doc", id: "1" },
  );
  return d.ok === true;
}
