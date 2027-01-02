export interface SecretRefMeta {
  /** ISO timestamp of the last successful set (never a secret value). */
  updatedAt: string;
}

export interface SecretStore {
  set(ref: string, value: string): Promise<void>;
  get(ref: string): Promise<string | undefined>;
  delete(ref: string): Promise<void>;
  has(ref: string): Promise<boolean>;
  /**
   * List stored refs without returning secret values.
   * Optional prefix filter (e.g. `loop_connector:`).
   */
  listRefs(prefix?: string): Promise<string[]>;
  /** Non-secret presence metadata for a ref. */
  getRefMeta(ref: string): Promise<SecretRefMeta | undefined>;
}

export class InMemorySecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();
  private readonly meta = new Map<string, SecretRefMeta>();

  async set(ref: string, value: string): Promise<void> {
    this.secrets.set(ref, value);
    this.meta.set(ref, { updatedAt: new Date().toISOString() });
  }

  async get(ref: string): Promise<string | undefined> {
    return this.secrets.get(ref);
  }

  async delete(ref: string): Promise<void> {
    this.secrets.delete(ref);
    this.meta.delete(ref);
  }

  async has(ref: string): Promise<boolean> {
    return this.secrets.has(ref);
  }

  async listRefs(prefix?: string): Promise<string[]> {
    const refs = [...this.secrets.keys()];
    if (!prefix) return refs.sort();
    return refs.filter((ref) => ref.startsWith(prefix)).sort();
  }

  async getRefMeta(ref: string): Promise<SecretRefMeta | undefined> {
    if (!this.secrets.has(ref)) return undefined;
    return this.meta.get(ref) ?? { updatedAt: new Date(0).toISOString() };
  }
}

export function createSecretRef(profileId: string): string {
  return `model_profile:${profileId}`;
}

export function createExternalAuthRef(agentId: string): string {
  return `external_agent:${agentId}`;
}

export function createMcpAuthRef(serverId: string): string {
  return `mcp_server:${serverId}`;
}

/** Desktop GitHub OAuth access token (never store in settings JSON). */
export function createGitHubAuthRef(slot = "default"): string {
  return `github_auth:${slot}`;
}

/** Desktop Google product-account OAuth access token (openid/email/profile only). */
export function createGoogleAuthRef(slot = "default"): string {
  return `google_auth:${slot}`;
}

/** Desktop Google OAuth refresh token (never store in account JSON). */
export function createGoogleRefreshTokenRef(slot = "default"): string {
  return `google_auth_refresh:${slot}`;
}

/** GitHub OAuth App client secret (never store in github-oauth-config.json). */
export function createGitHubOAuthClientSecretRef(): string {
  return "github_oauth:client_secret";
}

/** Prefix for Loops third-party connector credential secrets. */
export const LOOP_CONNECTOR_CREDENTIAL_PREFIX = "loop_connector:";

/** Encrypt-at-rest ref for a Loops connector credentialRefId. */
export function createLoopConnectorCredentialRef(credentialRefId: string): string {
  const id = credentialRefId.trim();
  if (!id) {
    throw new Error("credentialRefId must be a non-empty string");
  }
  return `${LOOP_CONNECTOR_CREDENTIAL_PREFIX}${id}`;
}

/** Strip the loop_connector: prefix; returns null when the ref is not a connector secret. */
export function parseLoopConnectorCredentialRef(
  secretRef: string,
): string | null {
  if (!secretRef.startsWith(LOOP_CONNECTOR_CREDENTIAL_PREFIX)) return null;
  const id = secretRef.slice(LOOP_CONNECTOR_CREDENTIAL_PREFIX.length).trim();
  return id || null;
}
