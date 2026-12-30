import type {
  MainPromptRouteRequest,
  PromptTargetId,
  SurfaceRouteDecision,
} from "../../contracts/main-prompt.js";
import { PROMPT_TARGET_IDS } from "../../contracts/main-prompt.js";
import { routeMainPromptLocally } from "./rules.js";
import { parseSurfaceRouteDecision } from "./schema.js";

export interface MainPromptClassifyDeps {
  classify?: (request: MainPromptRouteRequest) => Promise<unknown>;
  timeoutMs?: number;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("route-timeout")), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function listAvailablePromptTargets(
  requested?: PromptTargetId[],
): PromptTargetId[] {
  return requested?.length ? requested : [...PROMPT_TARGET_IDS];
}

export async function routeMainPrompt(
  request: MainPromptRouteRequest,
  deps: MainPromptClassifyDeps = {},
): Promise<SurfaceRouteDecision> {
  const availableTargets = listAvailablePromptTargets(request.availableTargets);
  const local = routeMainPromptLocally({ ...request, availableTargets });
  if (
    request.lockedTarget ||
    (local.disposition === "auto" && local.confidence === "high")
  ) {
    return local;
  }
  if (!deps.classify) return local;

  try {
    const raw = await withTimeout(
      deps.classify({ ...request, availableTargets }),
      deps.timeoutMs ?? 2500,
    );
    const parsed = parseSurfaceRouteDecision(raw, availableTargets);
    if (!parsed) return local;
    return parsed;
  } catch {
    return {
      ...local,
      disposition: local.disposition === "auto" ? "choose" : local.disposition,
      confidence: "low",
      reason: `${local.reason}; model classification unavailable`,
    };
  }
}

export { routeMainPromptLocally } from "./rules.js";
export { parseSurfaceRouteDecision } from "./schema.js";
