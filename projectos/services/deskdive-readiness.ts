/**
 * Browser-safe DeskDive readiness assessment.
 *
 * Kept free of Node built-ins (`node:fs`, `node:os`, …) and heavy service imports so the
 * workbench renderer can import it directly. Disk probing lives in
 * `desktop-computer-use-service.ts` and is injected via the `probeInstalled` argument.
 */
import {
  DESKDIVE_MCP_SERVER_ID,
  type DeskDiveOnboardingStep,
  type DeskDiveReadiness,
} from "../contracts/desktop-computer-use.js";
import type { McpServerConfig } from "../contracts/settings.js";

export const DESKDIVE_INSTALL_COMMAND =
  "curl -fsSL https://raw.githubusercontent.com/lymvista/DeskDive/main/scripts/install.sh | sh";

const MAC_SCREEN_RECORDING_GUIDANCE =
  "Open System Settings → Privacy & Security → Screen Recording, enable DeskDive (and Project OS if prompted), then quit and reopen DeskDive.";

const MAC_ACCESSIBILITY_GUIDANCE =
  "Open System Settings → Privacy & Security → Accessibility, enable DeskDive, then quit and reopen DeskDive so clicks/typing work.";

const NON_MAC_PERMISSION_GUIDANCE =
  "Grant the OS permission DeskDive requests for screen capture and input automation, then re-run deskdive doctor.";

export type AssessDeskDiveReadinessInput = {
  mcpServers: McpServerConfig[];
  mcpServerId?: string;
  platform?: NodeJS.Platform;
  deskDiveInstalled?: boolean;
  /** When true, treat macOS Screen Recording / Accessibility as still needing guidance. */
  needsPermissionGuidance?: boolean;
};

/**
 * Structured DeskDive readiness for onboarding UI (install + MCP + macOS permissions).
 * Pure / sync — safe to call from Settings without starting a CU run.
 *
 * `probeInstalled` is only consulted when `input.deskDiveInstalled` is undefined; without
 * it (e.g. in the browser) an unknown install state is treated as "not installed".
 */
export function assessDeskDiveReadiness(
  input: AssessDeskDiveReadinessInput,
  probeInstalled?: () => boolean,
): DeskDiveReadiness {
  const platform =
    input.platform ??
    (typeof process !== "undefined" && process.platform ? process.platform : "linux");
  const serverId = input.mcpServerId?.trim() || DESKDIVE_MCP_SERVER_ID;
  const enabled = input.mcpServers.filter((server) => server.enabled);
  const mcpConfigured = Boolean(
    enabled.find((server) => server.id === serverId) ??
      enabled.find((server) => server.id.toLowerCase().includes("deskdive")) ??
      enabled.find((server) => server.name.toLowerCase().includes("deskdive")),
  );
  const deskDiveInstalled = input.deskDiveInstalled ?? probeInstalled?.() ?? false;
  const isMac = platform === "darwin";
  const needsPermissionGuidance =
    input.needsPermissionGuidance ?? (isMac && (!deskDiveInstalled || !mcpConfigured));
  const screenRecordingGuidance = isMac
    ? MAC_SCREEN_RECORDING_GUIDANCE
    : NON_MAC_PERMISSION_GUIDANCE;
  const accessibilityGuidance = isMac
    ? MAC_ACCESSIBILITY_GUIDANCE
    : NON_MAC_PERMISSION_GUIDANCE;

  const steps: DeskDiveOnboardingStep[] = [];
  if (!deskDiveInstalled) {
    steps.push({
      id: "install_deskdive",
      title: "Install DeskDive",
      detail: `Run: ${DESKDIVE_INSTALL_COMMAND}`,
      action: "install",
    });
  }
  if (!mcpConfigured) {
    steps.push({
      id: "configure_mcp",
      title: "Add DeskDive MCP",
      detail:
        `In Settings → Voice (or MCP), add server id “${serverId}” ` +
        "(command: deskdive, args: mcp), then allow mcp:deskdive:* in .projectos/permissions.json.",
      action: "configure_mcp",
    });
  }
  if (isMac && needsPermissionGuidance) {
    steps.push({
      id: "allow_screen_recording",
      title: "Allow Screen Recording",
      detail: screenRecordingGuidance,
      action: "open_system_settings",
    });
    steps.push({
      id: "allow_accessibility",
      title: "Allow Accessibility",
      detail: accessibilityGuidance,
      action: "open_system_settings",
    });
  }
  if (mcpConfigured) {
    steps.push({
      id: "allow_permissions_json",
      title: "Allow DeskDive tools",
      detail:
        "Ensure .projectos/permissions.json allows mcp:deskdive:* (tool: mcp_tool).",
      action: "allow_permissions",
    });
  }

  // Ready when install + MCP are present; permission steps remain advisory on macOS.
  const effectivelyReady = deskDiveInstalled && mcpConfigured;

  let message: string;
  if (effectivelyReady && isMac) {
    message =
      "DeskDive MCP looks configured. If observe/act fails, grant Screen Recording and Accessibility, then re-run deskdive doctor.";
  } else if (effectivelyReady) {
    message = "DeskDive MCP looks configured.";
  } else if (!deskDiveInstalled && !mcpConfigured) {
    message =
      "DeskDive is not installed and the MCP server is missing. Follow the onboarding steps below.";
  } else if (!deskDiveInstalled) {
    message = "DeskDive does not appear to be installed on this machine.";
  } else {
    message = `DeskDive MCP server “${serverId}” is not configured or not enabled.`;
  }

  return {
    ready: effectivelyReady,
    deskDiveInstalled,
    mcpConfigured,
    permissionsLikelyOk: !needsPermissionGuidance,
    platform,
    screenRecordingGuidance,
    accessibilityGuidance,
    installCommand: DESKDIVE_INSTALL_COMMAND,
    steps,
    message,
  };
}
