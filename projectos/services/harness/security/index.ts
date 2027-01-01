/**
 * Milestone X12-B — Harness security primitives
 *
 * Secret redaction, destructive command classification, and append-only
 * audit / privacy purge helpers. Backend-only; no UI imports.
 */

export {
  SecretRedactionMiddleware,
  createSecretRedactionMiddleware,
  getSharedSecretRedactionMiddleware,
  parseEnvSecretValues,
  redactObject,
  redactText,
  redactionPlaceholder,
} from "./secret-redaction-middleware.js";
export type {
  SecretRedactionMiddlewareOptions,
  SecretRedactionType,
} from "./secret-redaction-middleware.js";

export {
  DestructiveCommandGuard,
  classifyDestructiveCommand,
  createDestructiveCommandGuard,
  destructiveVerdictToSandboxDecision,
} from "./destructive-command-guard.js";
export type {
  ClassifyDestructiveCommandInput,
  DestructiveCommandCategory,
  DestructiveCommandDecision,
  DestructiveCommandVerdict,
} from "./destructive-command-guard.js";

export {
  AuditTrail,
  createAuditTrail,
  isInsideProjectOsDir,
  listProjectOsPrivacyCandidates,
  purgeLocalPrivacyData,
  resolveProjectOsBase,
} from "./audit-trail.js";
export type {
  AuditTrailActionType,
  AuditTrailAppendInput,
  AuditTrailOptions,
  AuditTrailRecord,
  PrivacyPurgeTarget,
  PurgeLocalPrivacyDataOptions,
  PurgeLocalPrivacyDataResult,
} from "./audit-trail.js";

export {
  enforceLiveDestructiveCommand,
  formatLiveCommandSummary,
  getLivePathSecretRedactor,
  isLiveDestructiveCommandGuardEnabled,
  redactLivePathText,
  redactLivePathValue,
  recordLivePathAuditEvent,
  resolveLiveAuditDirectory,
} from "./live-path.js";
export type { LiveDestructiveEnforcement } from "./live-path.js";
