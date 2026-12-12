import { z } from "zod";

/**
 * Chat mode consolidation helpers.
 * @see docs/features/Chat-Modes-Consolidation-Dev-Plan.md
 */

/** Canonical SessionStance values shown in the composer. */
export const CanonicalChatModeSchema = z.enum(["change", "deeptalk", "debug"]);
export type CanonicalChatMode = z.infer<typeof CanonicalChatModeSchema>;

/** Persisted / historical modes (parse-compatible). */
export const PersistedChatModeSchema = z.enum([
  "ask",
  "change",
  "plan",
  "debug",
  "team_memory",
  "anchored",
  "deeptalk",
]);
export type PersistedChatMode = z.infer<typeof PersistedChatModeSchema>;

export const ComposerPinSchema = z.enum(["auto", "answer", "plan", "build"]);
export type ComposerPin = z.infer<typeof ComposerPinSchema>;

/**
 * Map any persisted or legacy chatMode string to a canonical stance.
 * Ask/Plan/Anchored/team_memory → Agent (`change`).
 */
export function normalizeChatSessionMode(
  mode: string | undefined | null,
  askSubMode?: string | null,
): CanonicalChatMode {
  if (mode === "deeptalk" || askSubMode === "first_principles") return "deeptalk";
  if (mode === "debug") return "debug";
  return "change";
}

/** Default composer pin when hydrating a legacy Ask or Plan session. */
export function composerPinFromLegacyMode(
  mode: string | undefined | null,
): ComposerPin {
  if (mode === "ask" || mode === "anchored" || mode === "team_memory") {
    return "answer";
  }
  if (mode === "plan") return "plan";
  return "auto";
}

export function isCanonicalChatMode(mode: string): mode is CanonicalChatMode {
  return mode === "change" || mode === "deeptalk" || mode === "debug";
}
