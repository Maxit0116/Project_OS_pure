import type { AgentRunEvent, AgentTransientTrace } from "../contracts/events.js";
import type { StreamingDeltaEvent } from "../contracts/run-state.js";
import type { StructureScanProgressEvent } from "../contracts/structure-scan-progress.js";
import type { Disposable } from "../contracts/api.js";

/** Durable run events plus ephemeral token/reasoning deltas on the same IPC channel. */
export type ProjectOSRunStreamEvent = AgentRunEvent | StreamingDeltaEvent;
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from "../contracts/agent-conversation.js";
import type { CurrentWorkState } from "../contracts/context.js";
import type { RestoreApplyResult } from "../contracts/diff.js";
import type { VerificationRunResult } from "../contracts/exec-command.js";
import type { ServicePort } from "../contracts/service-port.js";
import type { VerificationCommandApprovalStatus } from "../contracts/verification-command-approval.js";
import type { ProjectDescription } from "../contracts/project-description.js";
import type { AppMenuState } from "../contracts/app-menu.js";
import type { KeepAwakeMode, KeepAwakeStatus } from "../contracts/keep-awake.js";

export interface ProjectOSBridge {
  platform: string;
  invoke(method: string, ...args: unknown[]): Promise<unknown>;
  askAgent(request: AgentAskRequest): Promise<AgentAnswerResult>;
  getCurrentWork(projectId: string): Promise<CurrentWorkState>;
  getProjectDescription(projectId: string): Promise<ProjectDescription>;
  updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription>;
  runVerification(runId: string): Promise<VerificationRunResult>;
  getVerificationCommandApproval(projectId: string): Promise<VerificationCommandApprovalStatus>;
  approveVerificationCommands(
    projectId: string,
    commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus>;
  restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult>;
  undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult>;
  onRunEvent(listener: (runId: string, event: ProjectOSRunStreamEvent) => void): Disposable;
  onRunTransientTrace(
    listener: (runId: string, trace: AgentTransientTrace) => void,
  ): Disposable;
  streamSubscribe(runId: string): Promise<void>;
  streamUnsubscribe(runId: string): Promise<void>;
  onStructureScanEvent(
    listener: (projectId: string, event: StructureScanProgressEvent) => void,
  ): Disposable;
  structureScanSubscribe(projectId: string): Promise<void>;
  structureScanUnsubscribe(projectId: string): Promise<void>;
  onOrganizationV2Event(
    listener: (
      projectId: string,
      event: import("../contracts/organization-v2.js").OrgV2PushEvent,
    ) => void,
  ): Disposable;
  organizationV2EventsSubscribe(projectId: string): Promise<void>;
  organizationV2EventsUnsubscribe(projectId: string): Promise<void>;
  /**
   * Graph-track Organization v2 client adapter (Wave 3).
   * Call `setProjectId` after workspace load.
   */
  organizationV2: {
    _projectId: string | null;
    setProjectId(projectId: string): void;
    requireProjectId(): string;
    getSnapshot(): Promise<unknown>;
    listDecisionCards(filter?: { status?: string }): Promise<unknown>;
    resolveDecisionCard(input: {
      id: string;
      action: string;
      note?: string;
    }): Promise<unknown>;
    steerClone(input: {
      cloneId: string;
      text: string;
      snapshot?: unknown;
    }): Promise<unknown>;
    previewCloneFromPrompt(input: {
      blueprintId: string;
      podId: string;
      missionPrompt: string;
      snapshot?: unknown;
    }): Promise<unknown>;
    launchCloneFromPreview(input: {
      preview: unknown;
      snapshot?: unknown;
    }): Promise<unknown>;
    proposeRulePromotion(input: {
      cloneId: string;
      ruleId: string;
      snapshot?: unknown;
    }): Promise<unknown>;
  };
  consumeFallbackNotice(projectId: string): Promise<string | undefined>;
  shell: {
    pickWorkspaceFolder(): Promise<string | null>;
    cloneRepository(url: string): Promise<string | null>;
    pickImageFile(): Promise<
      | {
          dataUrl: string;
          fileName: string;
          mimeType: "image/jpeg" | "image/png";
          width: number;
          height: number;
        }
      | { error: "invalid_type" | "too_large" | "failed" }
      | null
    >;
    pickReferenceFiles(options?: {
      extensions?: string[];
    }): Promise<Array<{ path: string; name: string; ext: string }>>;
    openExternal(url: string): Promise<void>;
    /** Voice Phase 2: open/activate a local app after confirm-before (macOS). */
    openLocalApp(payload: {
      appName: string;
      bundleId?: string;
    }): Promise<{ ok: boolean; method?: string; error?: string }>;
  };
  window: {
    isFullScreen(): Promise<boolean>;
    isFocused(): Promise<boolean>;
    setTitle(title: string): Promise<void>;
    handleTitleBarDoubleClick?(): Promise<void>;
    initialWorkspace(): Promise<string | null>;
    openWorkspaceInNewWindow(path: string): Promise<void>;
    onFullScreenChange(listener: (isFullScreen: boolean) => void): Disposable;
    onFocusChange(listener: (focused: boolean) => void): Disposable;
    onMainPromptInvoke?(listener: () => void): Disposable;
    setMainPromptShortcut?(shortcut: {
      key: string;
      meta: boolean;
      ctrl: boolean;
      shift: boolean;
      alt: boolean;
    }): void;
  };
  notify: {
    showDiffReady(payload: {
      title: string
      body: string
      destination: 'ask' | 'diff' | 'decisions' | 'reminder'
      runIds: string[]
      decisionId?: string
    }): Promise<void>;
    onActivated(listener: (payload: {
      destination: 'ask' | 'diff' | 'decisions' | 'reminder'
      runIds: string[]
      decisionId?: string
    }) => void): Disposable;
  };
  trackpad: {
    isAvailable(): Promise<boolean>;
    onContact(
      listener: (payload: {
        phase: number;
        momentumPhase: number;
        scrollingDeltaX: number;
        scrollingDeltaY: number;
      }) => void,
    ): Disposable;
  };
  keepAwake: {
    getStatus(): Promise<KeepAwakeStatus>;
    setMode(mode: KeepAwakeMode): Promise<KeepAwakeStatus>;
    setAgentActivity(active: boolean): Promise<KeepAwakeStatus>;
    onStatus(listener: (status: KeepAwakeStatus) => void): Disposable;
  };
  autoUpdate?: {
    getStatus(): Promise<{
      status:
        | 'idle'
        | 'checking'
        | 'available'
        | 'downloading'
        | 'downloaded'
        | 'unsupported_unsigned'
        | 'error';
      enabled: boolean
      currentVersion: string
      availableVersion?: string
      error?: string
      message?: string
      updatedAt: string
    }>;
    check(): Promise<{
      status:
        | 'idle'
        | 'checking'
        | 'available'
        | 'downloading'
        | 'downloaded'
        | 'unsupported_unsigned'
        | 'error';
      enabled: boolean
      currentVersion: string
      availableVersion?: string
      error?: string
      message?: string
      updatedAt: string
    }>;
    download(): Promise<{
      status:
        | 'idle'
        | 'checking'
        | 'available'
        | 'downloading'
        | 'downloaded'
        | 'unsupported_unsigned'
        | 'error';
      enabled: boolean
      currentVersion: string
      availableVersion?: string
      error?: string
      message?: string
      updatedAt: string
    }>;
    quitAndInstall(): Promise<boolean>;
    onStatus(
      listener: (status: {
        status:
          | 'idle'
          | 'checking'
          | 'available'
          | 'downloading'
          | 'downloaded'
          | 'unsupported_unsigned'
          | 'error';
        enabled: boolean
        currentVersion: string
        availableVersion?: string
        error?: string
        message?: string
        updatedAt: string
      }) => void,
    ): Disposable;
  };
  diagnostics?: {
    exportBundle(): Promise<{
      ok: boolean
      bundlePath?: string
      crashDumpCount: number
      logFileCount: number
      error?: string
      sanitized: boolean
    }>;
    exportBundleInteractive(): Promise<{
      ok: boolean
      bundlePath?: string
      crashDumpCount: number
      logFileCount: number
      error?: string
      sanitized: boolean
    }>;
  };
  terminal: {
    create(cwd: string): Promise<string>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    kill(id: string): Promise<void>;
    onData(listener: (terminalId: string, data: string) => void): Disposable;
    onExit(listener: (terminalId: string, exitCode: number) => void): Disposable;
  };
  services: {
    startWatch(): Promise<void>;
    stopWatch(): Promise<void>;
    register(input: { port: number; host?: string; label?: string }): Promise<ServicePort>;
    unregister(id: string): Promise<void>;
    onChanged(listener: (ports: ServicePort[]) => void): Disposable;
  };
  menu: {
    setState(state: AppMenuState): void;
    onCommand(listener: (command: unknown) => void): Disposable;
  };
  lsp: {
    start(workspaceRoot: string): Promise<{ ok: boolean; error?: string }>;
    stop(): Promise<void>;
    send(message: string): void;
    onMessage(listener: (message: string) => void): Disposable;
  };
  spatialPin: {
    beginCapture(): Promise<{ ok: boolean }>;
    hideOverlay(): Promise<{ ok: boolean }>;
    /** Main-process Escape while showInactive — solidify then hide. */
    onRequestHide(listener: () => void): Disposable;
    closeOverlay(): Promise<{ ok: boolean }>;
    getContext(): Promise<{
      projectId: string | null;
      workspacePath: string | null;
      candidates: Array<{
        projectId: string;
        workspacePath: string;
        displayName: string;
        source: string;
      }>;
      location: unknown;
      webEnhanceAvailable: boolean;
      bridge: {
        connected: boolean;
        port: number | null;
        token: string | null;
        bridgeFilePath: string | null;
        lastUrl: string | null;
        lastProjectId: string | null;
      };
    }>;
    setPreferredProject(projectId: string | null): Promise<{
      projectId: string | null;
      workspacePath: string | null;
      candidates: Array<{
        projectId: string;
        workspacePath: string;
        displayName: string;
        source: string;
      }>;
      location: unknown;
      webEnhanceAvailable: boolean;
    }>;
    getBridgeState(): Promise<{
      connected: boolean;
      port: number | null;
      token: string | null;
      bridgeFilePath: string | null;
      lastUrl: string | null;
      lastProjectId: string | null;
    }>;
    reportBrowserLocation(payload: unknown): Promise<{ ok: boolean }>;
    captureSelection(rect: {
      x: number;
      y: number;
      width: number;
      height: number;
    }): Promise<{
      pngBase64: string | null;
      host: {
        appName?: string;
        bundleId?: string;
        windowTitle?: string;
        deviceKind?: string;
        inferredPath?: string;
        textHint?: string;
      };
      error?: string;
    }>;
    /** React mount — main re-emits beginCapture if it was missed on first load. */
    notifyOverlayMounted(): void;
    /** beginCapture UI painted — main may show / raise opacity. */
    notifyOverlayReady(): void;
    /** Overlay solidified a session — tell Workbench to refresh Spatial Captures. */
    notifySessionSolidified(sessionId: string): void;
    onSessionSolidified(
      listener: (payload: { sessionId: string | null }) => void,
    ): Disposable;
    /**
     * Overlay GitHub card → Workbench host actions (toast / Ask Agent / open Graph).
     * Fire-and-forget; main forwards to non-overlay windows.
     */
    notifyGithubCardHost(payload: {
      kind:
        | 'toast'
        | 'askAgent'
        | 'refreshGithubGraph'
        | 'openGithubGraph'
        | 'openFirstPrinciples'
        | 'selectChatModel'
        | 'setThinkingDepth'
        | 'openSettings'
      type?: 'info' | 'success' | 'warning' | 'error'
      message?: string
      prompt?: string
      branch?: string | null
      prNumber?: number | null
      chatSessionId?: string
      firstPrinciplesSessionId?: string
      profileId?: string
      depth?: 'off' | 'low' | 'medium' | 'high'
    }): void;
    onGithubCardHost(
      listener: (payload: {
        kind:
          | 'toast'
          | 'askAgent'
          | 'refreshGithubGraph'
          | 'openGithubGraph'
          | 'openFirstPrinciples'
          | 'selectChatModel'
          | 'setThinkingDepth'
          | 'openSettings'
        type?: 'info' | 'success' | 'warning' | 'error'
        message?: string
        prompt?: string
        branch?: string | null
        prNumber?: number | null
        chatSessionId?: string
        firstPrinciplesSessionId?: string
        profileId?: string
        depth?: 'off' | 'low' | 'medium' | 'high'
      }) => void,
    ): Disposable;
    onBeginCapture(
      listener: (payload: {
        displayBounds: { x: number; y: number; width: number; height: number };
      }) => void,
    ): Disposable;
    onLocation(listener: (payload: unknown) => void): Disposable;
    onBridgeState(listener: (payload: unknown) => void): Disposable;
  };
  labDesktop: {
    presentRail(): Promise<{ ok: boolean }>;
    hideRail(): Promise<{ ok: boolean }>;
    setIgnoreMouseEvents(
      ignore: boolean,
      options?: { forward?: boolean },
    ): Promise<{ ok: boolean }>;
    getSnapshot(): Promise<unknown>;
    publishSnapshot(snapshot: unknown): void;
    sendCommand(command: unknown): void;
    activateHostApp(payload: {
      appName?: string | null;
      bundleId?: string | null;
    }): Promise<{ ok: boolean; method?: string; error?: string }>;
    focusWorkbench(): Promise<{ ok: boolean }>;
    onSnapshot(listener: (snapshot: unknown) => void): Disposable;
    onCommand(listener: (command: unknown) => void): Disposable;
    onRailPresent(
      listener: (payload: {
        active: boolean;
        /** True only while Spatial Pin capture is the foreground overlay session. */
        captureActive?: boolean;
      }) => void,
    ): Disposable;
    onCaptureEnded(listener: () => void): Disposable;
  };
}

declare global {
  interface Window {
    projectOS?: ProjectOSBridge;
  }
}

export {};
