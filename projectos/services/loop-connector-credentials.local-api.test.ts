import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createLoopConnectorCredentialRef,
  InMemorySecretStore,
} from "../persistence/secret-store.js";
import { ProjectOSLocalApi } from "./project-os-local-api.js";

describe("LocalApi loop connector credentials", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lists catalog metadata, sets/rotates/deletes secrets without exposing values", async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), "pos-conn-cred-"));
    dirs.push(userDataPath);
    const secretStore = new InMemorySecretStore();
    const api = new ProjectOSLocalApi({ secretStore, userDataPath });

    const initial = await api.listLoopConnectorCredentials();
    expect(initial.some((row) => row.credentialRefId === "cred_slack")).toBe(
      true,
    );
    expect(initial.every((row) => row.configured === false)).toBe(true);
    expect(JSON.stringify(initial)).not.toMatch(/xoxb-|secret|token_value/i);

    const secret = "xoxb-test-token-not-for-logs";
    const saved = await api.setLoopConnectorCredential("cred_slack", secret);
    expect(saved).toMatchObject({
      credentialRefId: "cred_slack",
      configured: true,
    });
    expect(saved.updatedAt).toBeTruthy();
    expect(JSON.stringify(saved)).not.toContain(secret);

    expect(
      await secretStore.get(createLoopConnectorCredentialRef("cred_slack")),
    ).toBe(secret);

    const listed = await api.listLoopConnectorCredentials();
    const slack = listed.find((row) => row.credentialRefId === "cred_slack");
    expect(slack?.configured).toBe(true);
    expect(slack?.updatedAt).toBeTruthy();
    expect(JSON.stringify(listed)).not.toContain(secret);

    // Test override still wins over the encrypted store for settle.
    api.replaceLoopConnectorSecretResolverForTests(() => "override-token");
    expect(
      await api.resolveLoopConnectorSecretForTests("cred_slack"),
    ).toBe("override-token");
    api.replaceLoopConnectorSecretResolverForTests(undefined);
    expect(
      await api.resolveLoopConnectorSecretForTests("cred_slack"),
    ).toBe(secret);

    const deleted = await api.deleteLoopConnectorCredential("cred_slack");
    expect(deleted).toEqual({
      credentialRefId: "cred_slack",
      configured: false,
    });
    expect(
      await secretStore.has(createLoopConnectorCredentialRef("cred_slack")),
    ).toBe(false);
  });
});
