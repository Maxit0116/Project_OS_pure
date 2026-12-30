/** Sidecar process environment. Telemetry, update checks, and agent install stay off. */
export function codeGraphSidecarEnv(
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...base,
    CODEGRAPH_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
    CODEGRAPH_NO_UPDATE_CHECK: "1",
    CODEGRAPH_NO_DOWNLOAD: "1",
  };
}

export function codeGraphDisabledByEnv(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const value = env.PROJECTOS_CODEGRAPH?.trim().toLowerCase();
  return value === "0" || value === "false" || value === "off";
}

export function codeGraphForcedInTest(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.PROJECTOS_CODEGRAPH_IN_TEST === "1";
}
