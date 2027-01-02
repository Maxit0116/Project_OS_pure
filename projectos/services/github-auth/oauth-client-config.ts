import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  createGitHubOAuthClientSecretRef,
  type SecretStore,
} from "../../persistence/secret-store.js";

export interface GitHubOAuthClientConfigFile {
  clientId?: string;
  /** In-memory only — never persisted to github-oauth-config.json. */
  clientSecret?: string;
}

interface GitHubOAuthClientConfigJson {
  clientId?: string;
  /** Legacy plaintext field — migrated into the encrypted secret store on read. */
  clientSecret?: string;
}

export function githubOAuthClientConfigPath(userDataPath: string): string {
  return join(userDataPath, "github-oauth-config.json");
}

function readConfigJson(userDataPath: string): GitHubOAuthClientConfigJson {
  const filePath = githubOAuthClientConfigPath(userDataPath);
  if (!existsSync(filePath)) return {};
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<
      string,
      unknown
    >;
    return {
      ...(typeof raw.clientId === "string" && raw.clientId.trim()
        ? { clientId: raw.clientId.trim() }
        : {}),
      ...(typeof raw.clientSecret === "string" && raw.clientSecret.trim()
        ? { clientSecret: raw.clientSecret.trim() }
        : {}),
    };
  } catch {
    return {};
  }
}

function writeConfigJson(
  userDataPath: string,
  next: { clientId?: string },
): void {
  const filePath = githubOAuthClientConfigPath(userDataPath);
  mkdirSync(dirname(filePath), { recursive: true });
  const payload: { clientId?: string } = {};
  if (next.clientId?.trim()) {
    payload.clientId = next.clientId.trim();
  }
  // Never write clientSecret — Device Flow needs only clientId; loopback secret lives encrypted.
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

/**
 * Read OAuth client metadata. When a SecretStore is provided, any legacy plaintext
 * `clientSecret` in github-oauth-config.json is migrated into encrypted storage and
 * stripped from the JSON file. Newly saved configs never write clientSecret to JSON.
 */
export async function readOAuthClientConfig(
  userDataPath: string,
  secretStore?: SecretStore,
): Promise<GitHubOAuthClientConfigFile> {
  const file = readConfigJson(userDataPath);
  let clientSecret: string | undefined;

  if (secretStore) {
    const secretRef = createGitHubOAuthClientSecretRef();
    if (file.clientSecret) {
      await secretStore.set(secretRef, file.clientSecret);
      writeConfigJson(userDataPath, {
        ...(file.clientId ? { clientId: file.clientId } : {}),
      });
      clientSecret = file.clientSecret;
    } else {
      const stored = await secretStore.get(secretRef);
      if (stored?.trim()) clientSecret = stored.trim();
    }
  } else if (file.clientSecret) {
    // Tests / callers without a store still see the in-memory value, but we strip
    // plaintext from disk so a later desktop start with a store can migrate cleanly.
    clientSecret = file.clientSecret;
    writeConfigJson(userDataPath, {
      ...(file.clientId ? { clientId: file.clientId } : {}),
    });
  }

  return {
    ...(file.clientId ? { clientId: file.clientId } : {}),
    ...(clientSecret ? { clientSecret } : {}),
  };
}

/**
 * Persist OAuth client metadata. `clientId` stays in JSON; `clientSecret` (when a
 * SecretStore is provided) is written only to the encrypted secret store.
 */
export async function writeOAuthClientConfig(
  userDataPath: string,
  patch: GitHubOAuthClientConfigFile,
  secretStore?: SecretStore,
): Promise<GitHubOAuthClientConfigFile> {
  const current = await readOAuthClientConfig(userDataPath, secretStore);
  const next: GitHubOAuthClientConfigFile = { ...current };

  if (patch.clientId !== undefined) {
    if (patch.clientId.trim()) {
      next.clientId = patch.clientId.trim();
    } else {
      delete next.clientId;
    }
  }

  if (patch.clientSecret !== undefined) {
    const trimmed = patch.clientSecret.trim();
    if (trimmed) {
      next.clientSecret = trimmed;
      if (secretStore) {
        await secretStore.set(createGitHubOAuthClientSecretRef(), trimmed);
      }
    } else {
      delete next.clientSecret;
      if (secretStore) {
        await secretStore
          .delete(createGitHubOAuthClientSecretRef())
          .catch(() => undefined);
      }
    }
  }

  writeConfigJson(userDataPath, {
    ...(next.clientId ? { clientId: next.clientId } : {}),
  });

  return {
    ...(next.clientId ? { clientId: next.clientId } : {}),
    ...(next.clientSecret ? { clientSecret: next.clientSecret } : {}),
  };
}
