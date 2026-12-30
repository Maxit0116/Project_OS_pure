export function requireId(id) {
  if (id === undefined || id === null || String(id).trim() === "") {
    throw new Error("missing id");
  }
  return String(id);
}
