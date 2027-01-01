/**
 * V7-1 thin re-export — canonical implementation lives in `sandbox/`.
 *
 * X13-B live DestructiveCommandGuard is enforced in `tools/bash.ts` /
 * `tools/run-shell.ts` (and `harness/security/live-path.ts`) before spawn, so
 * this module stays an identity re-export for V7-1 canonicalization.
 */
export {
  CommandSandbox,
  createCommandSandbox,
  type CommandSandboxOptions,
  type CommandSandboxStrictness,
  type CommandSandboxVerdict,
} from "../sandbox/command-sandbox.js";
