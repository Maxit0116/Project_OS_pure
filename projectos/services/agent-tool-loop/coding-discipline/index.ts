export {
  DEFAULT_CODING_SYSTEM_PROMPT,
  LEGACY_CODING_SYSTEM_PROMPT_CHARS,
} from "./system-prompt.js";
export {
  VERIFICATION_TOOL_NAMES,
  EXPLORE_TO_EDIT_NUDGE,
  PRE_FINISH_VERIFICATION_NUDGE,
  resolveCodingDiscipline,
  createCodingDisciplineState,
  isVerificationToolName,
  isSourceEditPath,
  shouldInjectExploreToEditNudge,
  shouldInjectPreFinishVerificationNudge,
  observeToolResultsForDiscipline,
  markExploreToEditInjected,
  markPreFinishVerificationInjected,
  nudgeMessageFor,
  codingDisciplineEvent,
} from "./nudges.js";
export type { ResolvedCodingDiscipline } from "./nudges.js";
export {
  LEGACY_CODING_PREFIX_FOOTPRINT,
  measureCodingPrefixFootprint,
  measureToolSchemaReduction,
  footprintReductionRatio,
  listProfileToolNames,
} from "./footprint.js";
export type { CodingPrefixFootprint } from "./footprint.js";
export {
  stripJsonSchemaDescriptions,
  slimToolParametersForModel,
} from "./slim-schemas.js";
export type {
  AgentToolLoopCodingDisciplineOptions,
  CodingDisciplineNudgeKind,
  CodingDisciplineState,
  CodingDisciplineResolveInput,
} from "./types.js";
