import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

import { accessSync, constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { AskMcpToolCall } from "../contracts/agent-conversation.js";
import {
  DESKDIVE_MCP_SERVER_ID,
  DESKTOP_CU_MAX_DURATION_MS,
  DESKTOP_CU_MAX_ITERATIONS,
  DESKTOP_CU_MAX_TOOL_CALLS,
  type DeskDiveOnboardingStep,
  type DeskDiveReadiness,
  type DesktopComputerUseProgress,
  type DesktopComputerUseRequest,
  type DesktopComputerUseResult,
} from "../contracts/desktop-computer-use.js";
import type { ModelToolCall } from "../contracts/model-gateway.js";
import type { McpServerConfig } from "../contracts/settings.js";
import { ProjectOSError } from "../errors.js";
import { loadToolPermissionDocument } from "./harness/permissions.js";
import { readCapabilityContext } from "./harness/tool-policy.js";
import { executeMcpToolCall } from "./mcp/mcp-execute.js";
import { parseMcpToolName } from "./mcp/mcp-names.js";
import { buildMcpToolCatalog, listServerToolDescriptors } from "./mcp/mcp-tool-catalog.js";
import type { ModelGateway, ModelToolExecutionResult } from "./model-gateway/gateway.js";
import type { ModelProfile } from "../contracts/settings.js";

export const DESKDIVE_INSTALL_COMMAND =
  "curl -fsSL https://raw.githubusercontent.com/lymvista/DeskDive/main/scripts/install.sh | sh";

const MAC_SCREEN_RECORDING_GUIDANCE =
  "Open System Settings → Privacy & Security → Screen Recording, enable DeskDive (and Project OS if prompted), then quit and reopen DeskDive.";

const MAC_ACCESSIBILITY_GUIDANCE =
  "Open System Settings → Privacy & Security → Accessibility, enable DeskDive, then quit and reopen DeskDive so clicks/typing work.";

const NON_MAC_PERMISSION_GUIDANCE =
  "Grant the OS permission DeskDive requests for screen capture and input automation, then re-run deskdive doctor.";

const CU_SYSTEM_PROMPT = [
  "You are Project OS desktop computer-use. You control the user's local desktop via DeskDive MCP tools.",
  "Workflow: call desktop_observe to see the screen, then desktop_act (or semantic updates) to click/type/scroll/focus.",
  "Use session_status when unsure; call session_stop when finished or if the user cancelled.",
  "Safety (hard rules):",
  "- Never send messages, emails, DMs, tweets, or posts.",
  "- Never buy, pay, checkout, subscribe, or enter payment details.",
  "- Never sign in, complete OAuth, or connect accounts.",
  "- Prefer least-privilege actions. Destructive UI actions may require the user to click Confirm on the DeskDive overlay — wait and re-observe.",
  "- If the goal is unclear or unsafe, stop and explain instead of guessing.",
  "When done, reply with a short plain-language summary of what you did (or why you stopped). Do not invent screen state you did not observe.",
].join("\n");

export interface DesktopComputerUseServiceDeps {
  gateway: ModelGateway;
  getClient: (input: {
    projectId: string;
    config: McpServerConfig;
  }) => Promise<Client>;
  resolveProfile: (projectId: string) => ModelProfile | null;
  getMcpServers: (projectId: string) => McpServerConfig[];
  getWorkspaceRoot: (projectId: string) => string;
  now?: () => Date;
  onProgress?: (progress: DesktopComputerUseProgress) => void;
  /** Override platform detection (tests). */
  platform?: NodeJS.Platform;
  /** Override DeskDive binary probe (tests). */
  probeDeskDiveInstalled?: () => boolean;
}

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
 */
export function assessDeskDiveReadiness(
  input: AssessDeskDiveReadinessInput,
): DeskDiveReadiness {
  const platform = input.platform ?? process.platform;
  const serverId = input.mcpServerId?.trim() || DESKDIVE_MCP_SERVER_ID;
  const enabled = input.mcpServers.filter((server) => server.enabled);
  const mcpConfigured = Boolean(
    enabled.find((server) => server.id === serverId) ??
      enabled.find((server) => server.id.toLowerCase().includes("deskdive")) ??
      enabled.find((server) => server.name.toLowerCase().includes("deskdive")),
  );
  const deskDiveInstalled =
    input.deskDiveInstalled ?? probeDeskDiveInstalledOnDisk();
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

/** Best-effort PATH / common-install probe (no network). */
export function probeDeskDiveInstalledOnDisk(): boolean {
  const home = homedir();
  const candidates = [
    join(home, ".local", "bin", "deskdive"),
    join(home, "bin", "deskdive"),
    "/usr/local/bin/deskdive",
    "/opt/homebrew/bin/deskdive",
  ];
  for (const candidate of candidates) {
    try {
      accessSync(candidate, fsConstants.X_OK);
      return true;
    } catch {
      // keep looking
    }
  }
  // Also honor PATH via a sync which-like check when `which` result was cached by env.
  const pathEnv = process.env.PATH ?? "";
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    try {
      accessSync(join(dir, "deskdive"), fsConstants.X_OK);
      return true;
    } catch {
      // keep looking
    }
  }
  return false;
}

export class DesktopComputerUseService {
  private readonly gateway: ModelGateway;
  private readonly getClient: DesktopComputerUseServiceDeps["getClient"];
  private readonly resolveProfile: DesktopComputerUseServiceDeps["resolveProfile"];
  private readonly getMcpServers: DesktopComputerUseServiceDeps["getMcpServers"];
  private readonly getWorkspaceRoot: DesktopComputerUseServiceDeps["getWorkspaceRoot"];
  private readonly now: () => Date;
  private readonly onProgress: ((progress: DesktopComputerUseProgress) => void) | undefined;
  private readonly platform: NodeJS.Platform;
  private readonly probeDeskDiveInstalled: () => boolean;
  private readonly progressByProject = new Map<string, DesktopComputerUseProgress>();

  constructor(deps: DesktopComputerUseServiceDeps) {
    this.gateway = deps.gateway;
    this.getClient = deps.getClient;
    this.resolveProfile = deps.resolveProfile;
    this.getMcpServers = deps.getMcpServers;
    this.getWorkspaceRoot = deps.getWorkspaceRoot;
    this.now = deps.now ?? (() => new Date());
    this.onProgress = deps.onProgress;
    this.platform = deps.platform ?? process.platform;
    this.probeDeskDiveInstalled =
      deps.probeDeskDiveInstalled ?? probeDeskDiveInstalledOnDisk;
  }

  getProgress(projectId: string): DesktopComputerUseProgress {
    return (
      this.progressByProject.get(projectId) ??
      idleProgress(projectId, this.now().toISOString())
    );
  }

  getReadiness(
    projectId: string,
    mcpServerId?: string,
  ): DeskDiveReadiness {
    return assessDeskDiveReadiness({
      mcpServers: this.getMcpServers(projectId),
      ...(mcpServerId ? { mcpServerId } : {}),
      platform: this.platform,
      deskDiveInstalled: this.probeDeskDiveInstalled(),
    });
  }

  async run(
    request: DesktopComputerUseRequest,
    signal?: AbortSignal,
  ): Promise<DesktopComputerUseResult> {
    const createdAt = this.now().toISOString();
    const serverId = request.mcpServerId?.trim() || DESKDIVE_MCP_SERVER_ID;
    const profile = this.resolveProfile(request.projectId);
    if (!profile) {
      throw new ProjectOSError(
        "model_not_configured",
        "A configured model profile is required for desktop computer use",
      );
    }

    const servers = this.getMcpServers(request.projectId).filter((s) => s.enabled);
    const config =
      servers.find((s) => s.id === serverId) ??
      servers.find((s) => s.id.toLowerCase().includes("deskdive")) ??
      servers.find((s) => s.name.toLowerCase().includes("deskdive"));
    if (!config) {
      const readiness = this.getReadiness(request.projectId, serverId);
      this.setProgress(request.projectId, {
        active: false,
        phase: "failed",
        toolCallCount: 0,
        message: readiness.message,
      });
      return {
        projectId: request.projectId,
        summary: readiness.message,
        status: "failed",
        mcpServerId: serverId,
        modelProfileId: profile.id,
        error: "deskdive_mcp_missing",
        readiness,
        createdAt,
      };
    }

    const workspaceRoot = this.getWorkspaceRoot(request.projectId);
    const permissionRules = loadToolPermissionDocument(workspaceRoot).rules;

    this.setProgress(request.projectId, {
      active: true,
      phase: "starting",
      toolCallCount: 0,
      message: "Connecting to DeskDive…",
    });

    let toolsByServerId: Map<string, Awaited<ReturnType<typeof listServerToolDescriptors>>>;
    try {
      const client = await this.getClient({
        projectId: request.projectId,
        config,
      });
      const descriptors = await listServerToolDescriptors(client);
      toolsByServerId = new Map([[config.id, descriptors]]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const readiness = assessDeskDiveReadiness({
        mcpServers: this.getMcpServers(request.projectId),
        mcpServerId: config.id,
        platform: this.platform,
        deskDiveInstalled: this.probeDeskDiveInstalled(),
        needsPermissionGuidance: this.platform === "darwin",
      });
      this.setProgress(request.projectId, {
        active: false,
        phase: "failed",
        toolCallCount: 0,
        message: `Could not connect to DeskDive: ${message}`,
      });
      return {
        projectId: request.projectId,
        summary:
          `Could not connect to DeskDive MCP: ${message}. ` +
          "Run deskdive doctor and check Screen Recording / Accessibility.",
        status: "failed",
        mcpServerId: config.id,
        modelProfileId: profile.id,
        error: message.slice(0, 4_096),
        readiness,
        createdAt,
      };
    }

    const catalog = buildMcpToolCatalog({
      servers: [config],
      toolsByServerId,
      permissionRules,
    });
    if (catalog.length === 0) {
      this.setProgress(request.projectId, {
        active: false,
        phase: "failed",
        toolCallCount: 0,
        message: "No DeskDive tools allowed by permissions.json",
      });
      return {
        projectId: request.projectId,
        summary:
          `No DeskDive tools are allowed. Add an allow rule for mcp:${config.id}:* ` +
          "(tool: mcp_tool) in .projectos/permissions.json.",
        status: "failed",
        mcpServerId: config.id,
        modelProfileId: profile.id,
        error: "deskdive_tools_denied",
        createdAt,
      };
    }

    const mcpToolCalls: AskMcpToolCall[] = [];
    this.setProgress(request.projectId, {
      active: true,
      phase: "running",
      toolCallCount: 0,
      message: "Running desktop computer use…",
    });

    try {
      if (signal?.aborted) {
        throw new ProjectOSError("operation_cancelled", "Model request cancelled");
      }
      const response = await this.gateway.completeWithTools(
        profile,
        {
          projectId: request.projectId,
          requestKind: "desktop_computer_use",
          modelPreference: profile.id,
          systemPrompt: CU_SYSTEM_PROMPT,
          input: {
            mode: "desktop_computer_use",
            goal: request.goal,
            instruction:
              "Start by observing the desktop if you need visual state, then act. Finish with a short summary.",
          },
          redactionPolicy: "secrets_and_paths",
          maxOutputTokens: 2048,
        },
        {
          tools: catalog.map((entry) => entry.modelTool),
          toolPolicy: {
            context: readCapabilityContext({
              mode: "ask",
              allowedReadPaths: [],
            }),
            rules: permissionRules,
            workspaceRoot,
          },
          maxIterations: DESKTOP_CU_MAX_ITERATIONS,
          maxToolCalls: DESKTOP_CU_MAX_TOOL_CALLS,
          maxTotalDurationMs: DESKTOP_CU_MAX_DURATION_MS,
          ...(signal ? { signal } : {}),
          executeTool: async (call, toolSignal) => {
            const listed = catalog.find((entry) => entry.qualifiedName === call.name);
            if (!listed || listed.serverId !== config.id) {
              return {
                isError: true,
                content: `MCP tool '${call.name}' is not in the desktop computer-use catalog`,
              };
            }
            return executeMcpToolCall({
              call,
              signal: toolSignal,
              getClient: async () =>
                this.getClient({ projectId: request.projectId, config }),
            });
          },
          onToolCall: (event) => {
            const summarized = toAskMcpToolCall(event);
            mcpToolCalls.push(summarized);
            this.setProgress(request.projectId, {
              active: true,
              phase: "running",
              toolCallCount: mcpToolCalls.length,
              lastToolName: summarized.toolName,
              lastStatus: summarized.status,
              message: `DeskDive: ${summarized.toolName} (${summarized.status})`,
            });
          },
        },
      );

      const summary =
        response.output.trim() ||
        "Desktop computer use finished (model returned an empty summary).";
      this.setProgress(request.projectId, {
        active: false,
        phase: "done",
        toolCallCount: mcpToolCalls.length,
        message: summary.slice(0, 2_048),
      });
      return {
        projectId: request.projectId,
        summary,
        status: "completed",
        mcpServerId: config.id,
        modelProfileId: profile.id,
        ...(mcpToolCalls.length ? { mcpToolCalls } : {}),
        createdAt,
      };
    } catch (error) {
      const cancelled =
        signal?.aborted ||
        (error instanceof ProjectOSError && error.code === "operation_cancelled");
      // Best-effort emergency stop on the DeskDive session.
      await this.trySessionStop(request.projectId, config);
      const message = error instanceof Error ? error.message : String(error);
      this.setProgress(request.projectId, {
        active: false,
        phase: cancelled ? "done" : "failed",
        toolCallCount: mcpToolCalls.length,
        message: cancelled ? "Stopped." : message.slice(0, 2_048),
      });
      return {
        projectId: request.projectId,
        summary: cancelled
          ? "Desktop computer use was stopped."
          : `Desktop computer use failed: ${message}`,
        status: cancelled ? "cancelled" : "failed",
        mcpServerId: config.id,
        modelProfileId: profile.id,
        ...(mcpToolCalls.length ? { mcpToolCalls } : {}),
        ...(cancelled ? {} : { error: message.slice(0, 4_096) }),
        createdAt,
      };
    }
  }

  /** Best-effort DeskDive session_stop (used on cancel / failure). */
  async trySessionStop(
    projectId: string,
    config: McpServerConfig,
  ): Promise<void> {
    try {
      await executeMcpToolCall({
        call: {
          id: `stop_${Date.now()}`,
          name: `mcp:${config.id}:session_stop`,
          arguments: "{}",
        },
        getClient: async () => this.getClient({ projectId, config }),
      });
    } catch {
      // Ignore — stop is best-effort.
    }
  }

  private setProgress(
    projectId: string,
    patch: Omit<DesktopComputerUseProgress, "projectId" | "updatedAt">,
  ): void {
    const next: DesktopComputerUseProgress = {
      projectId,
      updatedAt: this.now().toISOString(),
      ...patch,
    };
    this.progressByProject.set(projectId, next);
    try {
      this.onProgress?.(next);
    } catch {
      // Observers must not break the CU loop.
    }
  }
}

function idleProgress(projectId: string, updatedAt: string): DesktopComputerUseProgress {
  return {
    projectId,
    active: false,
    phase: "idle",
    toolCallCount: 0,
    updatedAt,
  };
}

function toAskMcpToolCall(event: {
  call: ModelToolCall;
  result?: ModelToolExecutionResult;
  durationMs?: number;
}): AskMcpToolCall {
  const parsed = parseMcpToolName(event.call.name);
  const isError = event.result?.isError === true;
  const policyRejected = event.result?.content.startsWith("tool_policy_") === true;
  return {
    serverId: parsed?.serverId ?? "unknown",
    toolName: parsed?.toolName ?? event.call.name,
    callId: event.call.id,
    status: policyRejected ? "rejected" : isError ? "failed" : "completed",
    durationMs: event.durationMs ?? 0,
    ...(isError || policyRejected
      ? { error: event.result?.content.slice(0, 2_048) }
      : {}),
  };
}
