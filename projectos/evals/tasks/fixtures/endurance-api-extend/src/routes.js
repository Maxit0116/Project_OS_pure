import { requireId } from "./validator.js";
import { getUserHandler } from "./handlers.js";

export function dispatch(method, path, body) {
  if (method === "GET" && path.startsWith("/users/")) {
    const id = requireId(path.slice("/users/".length));
    return { status: 200, body: getUserHandler(id) };
  }
  // TODO: POST /users with createUserHandler
  return { status: 404, body: { error: "not_found" } };
}
