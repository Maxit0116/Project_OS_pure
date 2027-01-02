import { describe, expect, it } from "vitest";

import {
  ACTIONABLE_ERROR_CODES,
  toActionableError,
} from "../actionable-errors.js";

describe("ActionableErrors", () => {
  it("exposes a stable taxonomy of about 18+ codes", () => {
    // UNKNOWN is included as a catch-all; taxonomy should stay near ~18 domain codes.
    expect(ACTIONABLE_ERROR_CODES.length).toBeGreaterThanOrEqual(18);
    expect(ACTIONABLE_ERROR_CODES).toContain("AUTH_UNAUTHORIZED");
    expect(ACTIONABLE_ERROR_CODES).toContain("AUTH_QUOTA");
    expect(ACTIONABLE_ERROR_CODES).toContain("RATE_LIMITED");
    expect(ACTIONABLE_ERROR_CODES).toContain("DISK_FULL");
    expect(ACTIONABLE_ERROR_CODES).toContain("GIT_CONFLICT");
  });

  it("maps HTTP auth / quota / rate-limit statuses", () => {
    expect(toActionableError({ status: 401, message: "nope" }).code).toBe(
      "AUTH_UNAUTHORIZED",
    );
    expect(toActionableError({ status: 402, message: "pay" }).code).toBe(
      "AUTH_QUOTA",
    );
    expect(toActionableError({ status: 429, message: "slow" }).retryable).toBe(
      true,
    );
  });

  it("maps Node system codes and sandbox / git / sqlite messages", () => {
    expect(
      toActionableError(Object.assign(new Error("full"), { code: "ENOSPC" })).code,
    ).toBe("DISK_FULL");
    expect(
      toActionableError(Object.assign(new Error("denied"), { code: "EACCES" })).code,
    ).toBe("PERMISSION_DENIED");
    expect(
      toActionableError(Object.assign(new Error("dns"), { code: "ENOTFOUND" })).code,
    ).toBe("NETWORK_DNS");
    expect(
      toActionableError(new Error("bwrap: pivot_root failed")).code,
    ).toBe("SANDBOX_BWRAP");
    expect(
      toActionableError(new Error("seatbelt deny file-write*")).code,
    ).toBe("SANDBOX_SEATBELT");
    expect(
      toActionableError(new Error("spawn git ENOENT")).code,
    ).toBe("MISSING_BINARY");
    expect(
      toActionableError(new Error("database is locked")).code,
    ).toBe("SQLITE_LOCKED");
    expect(
      toActionableError(new Error("database disk image is malformed")).code,
    ).toBe("SQLITE_CORRUPT");
    expect(
      toActionableError(new Error("working tree is dirty; please commit or stash")).code,
    ).toBe("GIT_DIRTY");
    expect(
      toActionableError(new Error("Automatic merge failed; fix conflicts")).code,
    ).toBe("GIT_CONFLICT");
    expect(
      toActionableError(new Error("self signed certificate in certificate chain")).code,
    ).toBe("TLS_ERROR");
    expect(
      toActionableError(new Error("proxy tunneling socket failed")).code,
    ).toBe("PROXY_ERROR");
  });

  it("returns a complete actionable shape", () => {
    const err = toActionableError(Object.assign(new Error("reset"), { code: "ECONNRESET" }));
    expect(err).toMatchObject({
      code: "NETWORK_RESET",
      title: expect.any(String),
      cause: expect.any(String),
      fixAction: expect.any(String),
      retryable: true,
      originalMessage: "reset",
    });
    expect(err.fixAction.length).toBeGreaterThan(0);
  });

  it("falls back to UNKNOWN for unrecognized errors", () => {
    const err = toActionableError(new Error("completely novel failure xyz"));
    expect(err.code).toBe("UNKNOWN");
    expect(err.retryable).toBe(false);
  });
});
