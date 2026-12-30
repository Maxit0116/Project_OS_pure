import {
  ExecutorSelectionSchema,
  type ExecutorSelection,
  type RunExecutor,
} from "../../contracts/executor-selection.js";
import {
  modelProfileLabel,
  type ModelProfile,
  type ProjectOSSettings,
  type ThinkingDepth,
} from "../../contracts/settings.js";
import { ProjectOSError } from "../../errors.js";
import { cloneJson } from "../../utils/json.js";
import {
  selectRuntimeProfileId,
} from "./runtime-adapters/selection.js";
import type {
  RuntimePreference,
  RuntimeProfileId,
} from "./runtime-adapters/types.js";

/** Server-only configuration snapshot; never expose this as run metadata. */
export interface ModelExecutionSnapshot {
  profile: ModelProfile;
  thinkingDepth: ThinkingDepth;
}

export function resolveModelExecution(
  settings: ProjectOSSettings,
  selection?: ExecutorSelection,
  fallbackProfileId?: string,
): ModelExecutionSnapshot | undefined {
  const explicit = selection === undefined
    ? undefined
    : ExecutorSelectionSchema.parse(selection);
  if (explicit && (settings.presentationMode || settings.execution.mode === "fixture")) {
    throw new ProjectOSError(
      "invalid_settings",
      "Turn off presentation/fixture mode before choosing a live executor",
    );
  }
  if (explicit?.kind === "runtime") {
    // Ask / Plan / Debug / multi-file paths stay on model profiles. Agent-mode
    // one-file runtime runs are resolved via the executor registry instead.
    throw new ProjectOSError(
      "not_implemented",
      `Agent runtime '${explicit.runtimeProfileId}' can only change one selected file. Ask, Plan, Debug and multi-file requests need a model profile`,
    );
  }
  const id =
    explicit?.modelProfileId ??
    fallbackProfileId ??
    settings.execution.defaultModelProfileId ??
    settings.modelProfiles.find((p) => p.isDefault)?.id;
  const profile = id ? settings.modelProfiles.find((p) => p.id === id) : undefined;
  if (explicit && !profile) {
    throw new ProjectOSError("settings_not_found", `Selected model profile '${id}' was not found`);
  }
  return profile
    ? {
        profile: cloneJson(profile),
        thinkingDepth: settings.execution.thinkingDepth ?? "medium",
      }
    : undefined;
}

export function runExecutorMetadata(binding: ModelExecutionSnapshot): RunExecutor {
  return {
    kind: "model",
    executorId: "projectos",
    modelProfileId: binding.profile.id,
    label: modelProfileLabel(binding.profile),
    provider: binding.profile.provider,
    model: binding.profile.model,
    thinkingDepth: binding.thinkingDepth,
  };
}

/**
 * Resolve which external CLI runtime id to use for an Agent-mode request.
 * Returns undefined when nothing is installed — callers keep model execution.
 */
export function resolveRuntimePreference(
  availableIds: readonly RuntimeProfileId[],
  preference: RuntimePreference = "auto",
  explicitRuntimeProfileId?: string,
): RuntimeProfileId | undefined {
  if (explicitRuntimeProfileId) {
    const match = availableIds.find((id) => id === explicitRuntimeProfileId);
    return match;
  }
  return selectRuntimeProfileId(availableIds, preference);
}

/** True when the selection names a registered runtime profile id. */
export function isRuntimeExecutorSelection(
  selection: ExecutorSelection | undefined,
  availableIds: readonly string[],
): selection is Extract<ExecutorSelection, { kind: "runtime" }> {
  return selection?.kind === "runtime" && availableIds.includes(selection.runtimeProfileId);
}
