import { requireId } from "./validator.js";
import { getUserHandler, createUserHandler } from "./handlers.js";

export function dispatch(method, path, body) {
  if (method === "GET" && path.startsWith("/users/")) {
    const id = requireId(path.slice("/users/".length));
    return { status: 200, body: getUserHandler(id) };
  }
  if (method === "POST" && path === "/users") {
    const id = requireId(body?.id);
    const name = body?.name;
    if (name === undefined || name === null || String(name).trim() === "") {
      throw new Error("missing name");
    }
    return { status: 201, body: createUserHandler({ id, name }) };
  }
  return { status: 404, body: { error: "not_found" } };
}
