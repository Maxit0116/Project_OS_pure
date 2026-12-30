import { userRecord } from "./types.js";

export function getUserHandler(id) {
  return { id, name: `user-${id}` };
}

export function createUserHandler(body) {
  return userRecord(body.id, body.name);
}
