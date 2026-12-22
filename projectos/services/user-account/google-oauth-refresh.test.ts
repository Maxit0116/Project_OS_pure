import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createGoogleAuthRef,
  createGoogleRefreshTokenRef,
  InMemorySecretStore,
} from "../../persistence/secret-store.js";
import { GitHubAuthSessionManager } from "../github-auth/session-manager.js";
import { refreshGoogleAccessToken } from "./google-oauth-loopback.js";
import {
  writeGoogleAccountProfile,
  writeUserAccountSession,
} from "./profile-store.js";
import { UserAccountSessionManager } from "./session-manager.js";

describe("refreshGoogleAccessToken", () => {
  it("exchanges a refresh token for a new access token", async () => {
    const fetchImpl = vi.fn(async () => ({
      json: async () => ({
        access_token: "ya29.new-access",
        expires_in: 3600,
      }),
    }));

    const result = await refreshGoogleAccessToken({
      clientId: "client.apps.googleusercontent.com",
      refreshToken: "1//refresh-token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(result.accessToken).toBe("ya29.new-access");
    expect(result.expiresIn).toBe(3600);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = String(call[1]?.body ?? "");
    expect(body).toContain("grant_type=refresh_token");
    expect(body).toContain("refresh_token=");
  });

  it("surfaces invalid_grant for revoked refresh tokens", async () => {
    const fetchImpl = vi.fn(async () => ({
      json: async () => ({
        error: "invalid_grant",
        error_description: "Token has been expired or revoked.",
      }),
    })) as unknown as typeof fetch;

    await expect(
      refreshGoogleAccessToken({
        clientId: "client.apps.googleusercontent.com",
        refreshToken: "1//revoked",
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });
  });
});

describe("Google OAuth refresh persistence", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
    vi.unstubAllEnvs();
  });

  it("stores refresh tokens encrypted and auto-refreshes expired access tokens", async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), "pos-google-refresh-"));
    dirs.push(userDataPath);
    const secretStore = new InMemorySecretStore();
    await secretStore.set(createGoogleAuthRef(), "ya29.expired-access");
    await secretStore.set(createGoogleRefreshTokenRef(), "1//stored-refresh");
    writeGoogleAccountProfile(userDataPath, {
      subject: "sub-1",
      email: "user@example.com",
      name: "User",
      avatarUrl: null,
      connectedAt: "2026-01-01T00:00:00.000Z",
      accessTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    writeUserAccountSession(userDataPath, { activeProvider: "google" });

    vi.stubEnv("PROJECTOS_GOOGLE_CLIENT_ID", "client.apps.googleusercontent.com");

    const fetchImpl = vi.fn(async () => ({
      json: async () => ({
        access_token: "ya29.refreshed-access",
        expires_in: 3600,
      }),
    })) as unknown as typeof fetch;

    const githubAuth = new GitHubAuthSessionManager({
      secretStore,
      userDataPath,
      mockMode: true,
    });
    const userAccount = new UserAccountSessionManager({
      secretStore,
      userDataPath,
      githubAuth,
      fetchImpl,
    });

    const token = await userAccount.ensureValidGoogleAccessToken();
    expect(token).toBe("ya29.refreshed-access");
    expect(await secretStore.get(createGoogleAuthRef())).toBe(
      "ya29.refreshed-access",
    );
    expect(await secretStore.get(createGoogleRefreshTokenRef())).toBe(
      "1//stored-refresh",
    );

    const status = await userAccount.getStatus();
    expect(status.connected).toBe(true);
    expect(status.provider).toBe("google");
  });

  it("clears the Google session when refresh is revoked", async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), "pos-google-revoked-"));
    dirs.push(userDataPath);
    const secretStore = new InMemorySecretStore();
    await secretStore.set(createGoogleAuthRef(), "ya29.expired-access");
    await secretStore.set(createGoogleRefreshTokenRef(), "1//revoked-refresh");
    writeGoogleAccountProfile(userDataPath, {
      subject: "sub-2",
      email: "revoked@example.com",
      name: "Revoked",
      avatarUrl: null,
      connectedAt: "2026-01-01T00:00:00.000Z",
      accessTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    writeUserAccountSession(userDataPath, { activeProvider: "google" });
    vi.stubEnv("PROJECTOS_GOOGLE_CLIENT_ID", "client.apps.googleusercontent.com");

    const fetchImpl = vi.fn(async () => ({
      json: async () => ({
        error: "invalid_grant",
        error_description: "Token has been expired or revoked.",
      }),
    })) as unknown as typeof fetch;

    const githubAuth = new GitHubAuthSessionManager({
      secretStore,
      userDataPath,
      mockMode: true,
    });
    const userAccount = new UserAccountSessionManager({
      secretStore,
      userDataPath,
      githubAuth,
      fetchImpl,
    });

    const token = await userAccount.ensureValidGoogleAccessToken();
    expect(token).toBeUndefined();
    expect(await secretStore.has(createGoogleAuthRef())).toBe(false);
    expect(await secretStore.has(createGoogleRefreshTokenRef())).toBe(false);

    const status = await userAccount.getStatus();
    expect(status.connected).toBe(false);
  });
});
