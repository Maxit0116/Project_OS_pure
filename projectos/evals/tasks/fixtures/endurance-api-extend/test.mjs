import { dispatch } from "./src/routes.js";

const get = dispatch("GET", "/users/42");
if (get.status !== 200 || get.body?.name !== "user-42") {
  console.error("GET failed", get);
  process.exit(1);
}

const created = dispatch("POST", "/users", { id: "9", name: "Ada" });
if (created.status !== 201 || created.body?.id !== "9" || created.body?.name !== "Ada") {
  console.error("POST failed", created);
  process.exit(1);
}

let threw = false;
try {
  dispatch("POST", "/users", { id: "", name: "x" });
} catch {
  threw = true;
}
if (!threw) {
  console.error("expected empty id rejection");
  process.exit(1);
}

console.log("pass");
