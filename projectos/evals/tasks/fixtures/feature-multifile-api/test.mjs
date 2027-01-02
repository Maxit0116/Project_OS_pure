import { dispatch } from "./src/routes.js";

const res = dispatch("GET", "/users/42");
if (res.status !== 200) {
  console.error("expected 200", res);
  process.exit(1);
}
if (res.body?.id !== "42" || res.body?.name !== "user-42") {
  console.error("bad body", res.body);
  process.exit(1);
}
const bad = (() => {
  try {
    dispatch("GET", "/users/");
    return null;
  } catch (e) {
    return e;
  }
})();
if (!bad) {
  console.error("expected validation error for empty id");
  process.exit(1);
}
console.log("ok");
