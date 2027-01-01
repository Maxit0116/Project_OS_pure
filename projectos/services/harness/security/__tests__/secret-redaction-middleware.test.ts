/**
 * Milestone X12-B — SecretRedactionMiddleware unit tests.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createSecretRedactionMiddleware,
  parseEnvSecretValues,
  redactObject,
  redactText,
  redactionPlaceholder,
  SecretRedactionMiddleware,
} from "../secret-redaction-middleware.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("SecretRedactionMiddleware", () => {
  it("redacts AWS, GitHub, API, Stripe, JWT, PEM, and Bearer secrets", () => {
    const mw = createSecretRedactionMiddleware();
    const aws = "AKIAIOSFODNN7EXAMPLE";
    const ghp = `ghp_${"a".repeat(36)}`;
    const gho = `gho_${"b".repeat(36)}`;
    const pat = `github_pat_${"c".repeat(22)}_${"d".repeat(20)}`;
    const sk = `sk-${"e".repeat(32)}`;
    const rk = `rk_live_${"f".repeat(24)}`;
    const jwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepadpadpadpadpad";
    const pem = `-----BEGIN RSA PRIVATE KEY-----\nMIIEfake\n-----END RSA PRIVATE KEY-----`;
    const bearer = "Bearer FAKESECRET_u1v2w3x4y5z6a7b8c9d0";

    const text = [
      `aws=${aws}`,
      `ghp=${ghp}`,
      `gho=${gho}`,
      `pat=${pat}`,
      `sk=${sk}`,
      `rk=${rk}`,
      `jwt=${jwt}`,
      pem,
      `auth=${bearer}`,
    ].join("\n");

    const redacted = mw.redactText(text);
    expect(redacted).not.toContain(aws);
    expect(redacted).not.toContain(ghp);
    expect(redacted).not.toContain(gho);
    expect(redacted).not.toContain(pat);
    expect(redacted).not.toContain(sk);
    expect(redacted).not.toContain(rk);
    expect(redacted).not.toContain(jwt);
    expect(redacted).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(redacted).not.toContain("ya29.fake-token-value");
    expect(redacted).toContain(redactionPlaceholder("AWS_KEY"));
    expect(redacted).toContain(redactionPlaceholder("GITHUB_TOKEN"));
    expect(redacted).toContain(redactionPlaceholder("API_KEY"));
    expect(redacted).toContain(redactionPlaceholder("STRIPE_KEY"));
    expect(redacted).toContain(redactionPlaceholder("JWT"));
    expect(redacted).toContain(redactionPlaceholder("PEM_PRIVATE_KEY"));
    expect(redacted).toContain(redactionPlaceholder("BEARER_TOKEN"));
  });

  it("loads project .env values and scrubs them as ENV_SECRET", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-x12b-env-"));
    roots.push(root);
    const secret = "proj_env_super_secret_value_001";
    writeFileSync(join(root, ".env"), `MY_TOKEN=${secret}\n`, "utf8");

    const mw = new SecretRedactionMiddleware({ workspaceRoot: root });
    const out = mw.redactText(`token is ${secret} ok`);
    expect(out).not.toContain(secret);
    expect(out).toContain(redactionPlaceholder("ENV_SECRET"));
  });

  it("parseEnvSecretValues ignores short / boolean / already-redacted values", () => {
    const values = parseEnvSecretValues(`
      SHORT=abc
      FLAG=true
      EMPTY=
      GOOD=long_enough_secret_value
      REDACTED=<REDACTED:API_KEY>
    `);
    expect(values).toEqual(["long_enough_secret_value"]);
  });

  it("redactObject walks nested structures and is idempotent", () => {
    const sk = `sk-${"z".repeat(32)}`;
    const input = {
      prompt: `use ${sk}`,
      nested: { tool: [`out ${sk}`] },
      n: 42,
      ok: true,
      missing: null,
    };
    const once = redactObject(input);
    const twice = redactObject(once);
    expect(once.prompt).toContain(redactionPlaceholder("API_KEY"));
    expect(once.prompt).not.toContain(sk);
    expect(once.nested.tool[0]).toContain(redactionPlaceholder("API_KEY"));
    expect(twice).toEqual(once);
    // Original object is not mutated.
    expect(input.prompt).toContain(sk);
  });

  it("survives circular references and non-string values without throwing", () => {
    const mw = createSecretRedactionMiddleware();
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(() => mw.redactObject(circular)).not.toThrow();
    expect(mw.redactObject(circular).a).toBe(1);
    expect(mw.redactText("")).toBe("");
    expect(mw.redactObject(123 as unknown as object)).toBe(123);
    expect(mw.redactObject(undefined as unknown as object)).toBeUndefined();
  });

  it("shared redactText convenience matches middleware output", () => {
    const sk = `sk-${"q".repeat(32)}`;
    expect(redactText(`x ${sk} y`)).toContain(redactionPlaceholder("API_KEY"));
  });
});
