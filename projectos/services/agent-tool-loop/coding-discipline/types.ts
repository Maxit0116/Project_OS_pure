/**
 * V6-3 coding-discipline options: explore-to-edit budget nudge + pre-finish
 * verification gate. Trailing message injections only — never mutate the
 * prompt-cache system prefix.
 */

export interface AgentToolLoopCodingDisciplineOptions {
  /** Defaults to true when the codingDiscipline object is provided. */
  enabled?: boolean;
  /**
   * When ≥50% of maxTurns are consumed with zero file edits, inject a
   * trailing nudge to synthesize findings and edit. Default true.
   */
  exploreToEditNudge?: boolean;
  /**
   * When the model tries to finish after source edits without a subsequent
   * test/diagnostic tool call (and turns remain), inject one verification
   * nudge. Default true.
   */
  preFinishVerificationNudge?: boolean;
}

export type CodingDisciplineNudgeKind =
  | "explore_to_edit"
  | "pre_finish_verification";

export interface CodingDisciplineState {
  /** Successful file edits observed so far (any path with a fileDiff). */
  editCount: number;
  /** Successful source (non-test) file edits observed so far. */
  sourceEditCount: number;
  /** True once a verification tool ran after the latest source edit. */
  verifiedAfterLastSourceEdit: boolean;
  /** Explore-to-edit nudge already injected this run. */
  exploreToEditNudgeInjected: boolean;
  /**
   * Pre-finish verification nudge already injected for the current edit
   * cycle (resets when a new source edit lands).
   */
  preFinishNudgeInjectedForEditCycle: boolean;
}

export interface CodingDisciplineResolveInput {
  codingDiscipline?: boolean | AgentToolLoopCodingDisciplineOptions;
  /** When true (default coding path), discipline defaults on. */
  includeBuiltins?: boolean;
}
