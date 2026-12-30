import { getUserHandler } from "./handlers.js";
import { requireId } from "./validator.js";

export function dispatch(method, path) {
  if (method === "GET" && path.startsWith("/users/")) {
    // TODO: validate id from path and call getUserHandler
    throw new Error("route not wired");
  }
  return { status: 404, body: { error: "not_found" } };
}
