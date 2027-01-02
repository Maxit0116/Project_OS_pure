import { getUserHandler } from "./handlers.js";
import { requireId } from "./validator.js";

export function dispatch(method, path) {
  if (method === "GET" && path.startsWith("/users/")) {
    const id = requireId(path.slice("/users/".length));
    return { status: 200, body: getUserHandler(id) };
  }
  return { status: 404, body: { error: "not_found" } };
}
