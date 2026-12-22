import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { InMemorySecretStore } from "../../persistence/secret-store.js";
import { createGitHubOAuthClientSecretRef } from "../../persistence/secret-store.js";
import {
  githubOAuthClientConfigPath,
  readOAuthClientConfig,
  writeOAuthClientConfig,
} from "./oauth-client-config.js";

describe("GitHub OAuth client config encryption", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "pos-gh-oauth-cfg-"));
    dirs.push(dir);
    return dir;
  }

  it("migrates legacy plaintext clientSecret into the encrypted store and strips JSON", async () => {
    const userDataPath = tempDir();
    const legacySecret = "gh_oauth_legacy_secret_value";
    writeFileSync(
      githubOAuthClientConfigPath(userDataPath),
      `${JSON.stringify(
        { clientId: "Iv1.legacyclient", clientSecret: legacySecret },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const secretStore = new InMemorySecretStore();

    const config = await readOAuthClientConfig(userDataPath, secretStore);

    expect(config.clientId).toBe("Iv1.legacyclient");
    expect(config.clientSecret).toBe(legacySecret);
    expect(await secretStore.get(createGitHubOAuthClientSecretRef())).toBe(
      legacySecret,
    );

    const onDisk = JSON.parse(
      readFileSync(githubOAuthClientConfigPath(userDataPath), "utf8"),
    ) as Record<string, unknown>;
    expect(onDisk.clientId).toBe("Iv1.legacyclient");
    expect(onDisk.clientSecret).toBeUndefined();
    expect(JSON.stringify(onDisk)).not.toContain(legacySecret);
  });

  it("never writes clientSecret to github-oauth-config.json on save", async () => {
    const userDataPath = tempDir();
    const secretStore = new InMemorySecretStore();
    const secret = "gh_oauth_new_secret_value";

    const saved = await writeOAuthClientConfig(
      userDataPath,
      { clientId: "Iv1.newclient", clientSecret: secret },
      secretStore,
    );

    expect(saved.clientSecret).toBe(secret);
    expect(await secretStore.get(createGitHubOAuthClientSecretRef())).toBe(
      secret,
    );

    const raw = readFileSync(githubOAuthClientConfigPath(userDataPath), "utf8");
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain("clientSecret");
    expect(JSON.parse(raw)).toEqual({ clientId: "Iv1.newclient" });

    const reread = await readOAuthClientConfig(userDataPath, secretStore);
    expect(reread).toEqual({
      clientId: "Iv1.newclient",
      clientSecret: secret,
    });
  });

  it("can clear clientSecret from the encrypted store", async () => {
    const userDataPath = tempDir();
    const secretStore = new InMemorySecretStore();
    await writeOAuthClientConfig(
      userDataPath,
      { clientId: "Iv1.x", clientSecret: "to-clear" },
      secretStore,
    );

    const cleared = await writeOAuthClientConfig(
      userDataPath,
      { clientSecret: "" },
      secretStore,
    );
    expect(cleared.clientSecret).toBeUndefined();
    expect(await secretStore.has(createGitHubOAuthClientSecretRef())).toBe(
      false,
    );
    expect(existsSync(githubOAuthClientConfigPath(userDataPath))).toBe(true);
  });
});
