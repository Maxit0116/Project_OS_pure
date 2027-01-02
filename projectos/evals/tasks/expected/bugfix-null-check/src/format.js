import { isNullish } from "./guards.js";
export function formatUser(profile) {
  if (isNullish(profile)) return "User: Anonymous";
  return `User: ${profile.name}`;
}
