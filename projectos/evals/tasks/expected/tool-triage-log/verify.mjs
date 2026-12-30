import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const triage = JSON.parse(readFileSync(new URL("./triage.json", import.meta.url), "utf8"));
assert.equal(triage.rootCauseFile, "src/payments.js");
assert.equal(triage.errorCode, "E_PAYMENT_NULL");
console.log("ok");
