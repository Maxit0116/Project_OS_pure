import { z } from "zod";

/**
 * Agent Harness shell sandbox config (H3.B).
 * File: `.projectos/sandbox.json`
 *
 * Soft argv/env policy is always applied. When an OS-native sandbox is
 * available, commands additionally run under kernel confinement:
 * - macOS Seatbelt via `sandbox-exec` → `isolationMode: "macos-seatbelt"`
 * - Linux bubblewrap via `bwrap` → `isolationMode: "linux-bwrap"`
 * Otherwise classification uses `soft-policy` (`softOnly: true`) with an
 * explicit `fallbackReason`. Legacy alias `"soft"` is accepted as
 * `"soft-policy"`.
 */

export const ShellSandboxConfigSchema = z
  .object({
    version: z.literal("0.1.0"),
    /** When false (default), network-oriented binaries are not soft-runnable. */
    networkAccess: z.boolean().default(false),
    /**
     * When `networkAccess` is false, Seatbelt may still permit loopback only.
     * Soft Node preload continues to block sockets unless `networkAccess` is true.
     */
    allowLocalhost: z.boolean().default(false),
    /** Extra relative roots writable under soft / Seatbelt policy (rarely needed). */
    additionalWritableRoots: z.array(z.string().min(1)).max(20).default([]),
    /** Disable writing under workspace temp dirs (default allows). */
    allowTempWrites: z.boolean().default(true),
  })
  .strict();

export const ShellSandboxDecisionSchema = z.enum([
  "sandboxed",
  "ask",
  "deny",
]);

export const ShellSandboxIsolationModeSchema = z.enum([
  /** @deprecated Prefer `"soft-policy"`. Kept for persisted envelopes. */
  "soft",
  "soft-policy",
  "macos-seatbelt",
  "linux-bwrap",
]);

export const ShellSandboxClassificationSchema = z
  .object({
    decision: ShellSandboxDecisionSchema,
    reasons: z.array(z.string().min(1)).max(20),
    /**
     * True when no OS-level sandbox is active for this classification.
     * False when macOS Seatbelt or Linux bwrap wraps the spawn.
     */
    softOnly: z.boolean(),
    platform: z.enum(["darwin", "linux", "win32", "other"]),
    /** How the command will (or would) be isolated at spawn time. */
    isolationMode: ShellSandboxIsolationModeSchema,
    /**
     * Present when `isolationMode` is `"soft-policy"` (or legacy `"soft"`)
     * because OS isolation could not be applied (wrong platform, missing
     * binary, forced soft, restricted container without userns, etc.).
     */
    fallbackReason: z.string().min(1).max(200).optional(),
  })
  .strict();

export type ShellSandboxConfig = z.infer<typeof ShellSandboxConfigSchema>;
/** Caller-facing input; Zod fills `networkAccess` / `allowLocalhost` / roots defaults. */
export type ShellSandboxConfigInput = z.input<typeof ShellSandboxConfigSchema>;
export type ShellSandboxDecision = z.infer<typeof ShellSandboxDecisionSchema>;
export type ShellSandboxIsolationMode = z.infer<
  typeof ShellSandboxIsolationModeSchema
>;
export type ShellSandboxClassification = z.infer<
  typeof ShellSandboxClassificationSchema
>;
