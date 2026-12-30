import { z } from "zod";
import {
  PROMPT_TARGET_IDS,
  type PromptTargetId,
  type SurfaceRouteDecision,
} from "../../contracts/main-prompt.js";

const targetSchema = z.enum(
  PROMPT_TARGET_IDS as unknown as [PromptTargetId, ...PromptTargetId[]],
);

export const surfaceRouteDecisionSchema = z.object({
  target: targetSchema,
  action: z.string().min(1),
  navigateOnly: z.boolean(),
  confidence: z.enum(["high", "medium", "low"]),
  disposition: z.enum(["auto", "choose", "clarify"]),
  alternatives: z.array(
    z.object({
      target: targetSchema,
      action: z.string().min(1),
      label: z.string().min(1),
    }),
  ),
  missing: z.array(z.string()),
  carryRefIds: z.array(z.string()),
  reason: z.string(),
});

export function parseSurfaceRouteDecision(
  value: unknown,
  availableTargets: readonly PromptTargetId[] = PROMPT_TARGET_IDS,
): SurfaceRouteDecision | null {
  const parsed = surfaceRouteDecisionSchema.safeParse(value);
  if (!parsed.success) return null;
  if (!availableTargets.includes(parsed.data.target)) return null;
  if (parsed.data.alternatives.some((item) => !availableTargets.includes(item.target))) {
    return null;
  }
  return parsed.data;
}
