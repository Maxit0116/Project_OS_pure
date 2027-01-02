export function requireId(value) {
  if (value === null || value === undefined || value === "") {
    throw new Error("id required");
  }
  return String(value);
}
