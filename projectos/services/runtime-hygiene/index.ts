/**
 * Milestone X12-C public entry: network resilience, actionable errors,
 * local hygiene, and schema migrations.
 *
 * Backend-only surface — do not import from renderer / apps UI trees.
 */

export {
  CORP_PROXY_ENV_KEYS,
  buildChildProcessProxyEnv,
  resolveCorpProxyEnv,
  selectProxyUrlForTarget,
  shouldBypassProxy,
  type BuildChildProxyEnvOptions,
  type ChildProxyEnvTarget,
  type CorpProxyKey,
  type ResolvedCorpProxyEnv,
} from "./corp-proxy-env.js";

export {
  FAIL_FAST_HTTP_STATUSES,
  ProviderHttpError,
  ProviderRetryAbortedError,
  RETRYABLE_HTTP_STATUSES,
  RETRYABLE_SYSTEM_ERROR_CODES,
  cancellableSleep,
  isFailFastHttpStatus,
  isRetryableHttpStatus,
  isRetryableSystemErrorCode,
  isTransientProviderError,
  parseRetryAfterMs,
  withProviderRetry,
  type ProviderRetryOptions,
} from "./provider-retry.js";

export {
  ACTIONABLE_ERROR_CODES,
  isActionableErrorCode,
  toActionableError,
  type ActionableError,
  type ActionableErrorCode,
} from "./actionable-errors.js";

export {
  DEFAULT_DISK_QUOTA_MAX_AGE_DAYS,
  DEFAULT_DISK_QUOTA_MAX_TOTAL_BYTES,
  DEFAULT_DISK_QUOTA_SUBDIRS,
  runDiskQuotaGc,
  type DiskQuotaGcEntry,
  type DiskQuotaGcOptions,
  type DiskQuotaGcReport,
} from "./disk-quota-gc.js";

export {
  LocalStoreMigrationError,
  backupPathFor,
  migrateJsonStore,
  migrateSqliteStore,
  readSqliteUserVersion,
  writeSqliteUserVersion,
  type JsonMigratorAdapter,
  type JsonStoreDocument,
  type LocalStoreMigratorOptions,
  type MigrationResult,
  type SqliteMigratorAdapter,
  type StoreMigration,
} from "./local-store-migrator.js";

export {
  GracefulShutdown,
  installGracefulShutdown,
  type GracefulShutdownOptions,
  type ShutdownHook,
  type ShutdownResult,
} from "./graceful-shutdown.js";
