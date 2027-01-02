import { contextBridge, ipcRenderer } from 'electron'
import type { AgentRunEvent, AgentTransientTrace } from '../../../contracts/events.js'
import type { StreamingDeltaEvent } from '../../../contracts/run-state.js'
import type { StructureScanProgressEvent } from '../../../contracts/structure-scan-progress.js'
import type { OrgV2PushEvent } from '../../../contracts/organization-v2.js'
import type { Disposable } from '../../../contracts/api.js'
import type {
  AgentAnswerResult,
  AgentAskRequest,
} from '../../../contracts/agent-conversation.js'
import type { CurrentWorkState } from '../../../contracts/context.js'
import type { RestoreApplyResult } from '../../../contracts/diff.js'
import type { VerificationRunResult } from '../../../contracts/exec-command.js'
import type { ServicePort } from '../../../contracts/service-port.js'
import type { VerificationCommandApprovalStatus } from '../../../contracts/verification-command-approval.js'
import type { ProjectDescription } from '../../../contracts/project-description.js'
import type { AppMenuState } from '../../../contracts/app-menu.js'
import type { KeepAwakeMode, KeepAwakeStatus } from '../../../contracts/keep-awake.js'
type ProjectOSRunStreamEvent = AgentRunEvent | StreamingDeltaEvent
type RunEventListener = (runId: string, event: ProjectOSRunStreamEvent) => void
type KeepAwakeStatusListener = (status: KeepAwakeStatus) => void
type AutoUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'unsupported_unsigned'
  | 'error'
type AutoUpdateSnapshot = {
  status: AutoUpdateStatus
  enabled: boolean
  currentVersion: string
  availableVersion?: string
  error?: string
  message?: string
  updatedAt: string
}
type AutoUpdateStatusListener = (status: AutoUpdateSnapshot) => void
type DiagnosticExportResult = {
  ok: boolean
  bundlePath?: string
  crashDumpCount: number
  logFileCount: number
  error?: string
  sanitized: boolean
}
type TrackpadContactListener = (payload: {
  phase: number
  momentumPhase: number
  scrollingDeltaX: number
  scrollingDeltaY: number
}) => void
type RunTransientTraceListener = (runId: string, trace: AgentTransientTrace) => void
type StructureScanEventListener = (
  projectId: string,
  event: StructureScanProgressEvent,
) => void
type OrganizationV2EventListener = (
  projectId: string,
  event: OrgV2PushEvent,
) => void
type TerminalDataListener = (terminalId: string, data: string) => void
type TerminalExitListener = (terminalId: string, exitCode: number) => void
type ServicesChangedListener = (ports: ServicePort[]) => void
type LspMessageListener = (message: string) => void
type FocusChangeListener = (focused: boolean) => void
type DiffReadyActivatedListener = (payload: {
  destination: 'ask' | 'diff' | 'decisions' | 'reminder'
  runIds: string[]
  decisionId?: string
}) => void
const runEventListeners = new Set<RunEventListener>()
const runTransientTraceListeners = new Set<RunTransientTraceListener>()
const structureScanEventListeners = new Set<StructureScanEventListener>()
const organizationV2EventListeners = new Set<OrganizationV2EventListener>()
const terminalDataListeners = new Set<TerminalDataListener>()
const terminalExitListeners = new Set<TerminalExitListener>()
const servicesChangedListeners = new Set<ServicesChangedListener>()
const lspMessageListeners = new Set<LspMessageListener>()
const focusChangeListeners = new Set<FocusChangeListener>()
const mainPromptInvokeListeners = new Set<() => void>()
const diffReadyActivatedListeners = new Set<DiffReadyActivatedListener>()
const keepAwakeStatusListeners = new Set<KeepAwakeStatusListener>()
const autoUpdateStatusListeners = new Set<AutoUpdateStatusListener>()
const trackpadContactListeners = new Set<TrackpadContactListener>()
ipcRenderer.on('projectos:runEvent', (_event, runId: string, agentEvent: ProjectOSRunStreamEvent) => {
  for (const listener of runEventListeners) {
    listener(runId, agentEvent)
  }
})

ipcRenderer.on('projectos:runTransientTrace', (_event, runId: string, trace: AgentTransientTrace) => {
  for (const listener of runTransientTraceListeners) {
    listener(runId, trace)
  }
})

ipcRenderer.on(
  'projectos:structureScanEvent',
  (_event, projectId: string, scanEvent: StructureScanProgressEvent) => {
    for (const listener of structureScanEventListeners) {
      listener(projectId, scanEvent)
    }
  },
)

ipcRenderer.on(
  'projectos:organizationV2Event',
  (_event, projectId: string, orgEvent: OrgV2PushEvent) => {
    for (const listener of organizationV2EventListeners) {
      listener(projectId, orgEvent)
    }
  },
)

ipcRenderer.on('terminal:data', (_event, terminalId: string, data: string) => {
  for (const listener of terminalDataListeners) {
    listener(terminalId, data)
  }
})

ipcRenderer.on('terminal:exit', (_event, terminalId: string, exitCode: number) => {
  for (const listener of terminalExitListeners) {
    listener(terminalId, exitCode)
  }
})

ipcRenderer.on('services:changed', (_event, ports: ServicePort[]) => {
  for (const listener of servicesChangedListeners) {
    listener(ports)
  }
})

ipcRenderer.on('lsp:message', (_event, message: string) => {
  for (const listener of lspMessageListeners) {
    listener(message)
  }
})

ipcRenderer.on('window:focusChange', (_event, focused: boolean) => {
  for (const listener of focusChangeListeners) {
    listener(focused)
  }
})

ipcRenderer.on('main-prompt:invoke', () => {
  for (const listener of mainPromptInvokeListeners) {
    listener()
  }
})

ipcRenderer.on('notify:diffReadyActivated', (_event, payload: {
  destination: 'ask' | 'diff' | 'decisions' | 'reminder'
  runIds: string[]
  decisionId?: string
}) => {
  for (const listener of diffReadyActivatedListeners) {
    listener(payload)
  }
})

ipcRenderer.on('keepAwake:status', (_event, status: KeepAwakeStatus) => {
  for (const listener of keepAwakeStatusListeners) {
    listener(status)
  }
})
ipcRenderer.on('autoUpdate:status', (_event, status: AutoUpdateSnapshot) => {
  for (const listener of autoUpdateStatusListeners) {
    listener(status)
  }
})
ipcRenderer.on(
  'trackpad:contact',
  (
    _event,
    payload: {
      phase: number
      momentumPhase: number
      scrollingDeltaX: number
      scrollingDeltaY: number
    },
  ) => {
    for (const listener of trackpadContactListeners) {
      listener(payload)
    }
  },
)

const api = {
  platform: process.platform,
  invoke(method: string, ...args: unknown[]): Promise<unknown> {
    return ipcRenderer.invoke(`projectos:${method}`, ...args)
  },
  askAgent(request: AgentAskRequest): Promise<AgentAnswerResult> {
    return ipcRenderer.invoke('projectos:askAgent', request)
  },
  getCurrentWork(projectId: string): Promise<CurrentWorkState> {
    return ipcRenderer.invoke('projectos:getCurrentWork', projectId)
  },
  getProjectDescription(projectId: string): Promise<ProjectDescription> {
    return ipcRenderer.invoke('projectos:getProjectDescription', projectId)
  },
  updateProjectDescription(
    projectId: string,
    conciseDescription: string,
  ): Promise<ProjectDescription> {
    return ipcRenderer.invoke('projectos:updateProjectDescription', projectId, conciseDescription)
  },
  runVerification(runId: string): Promise<VerificationRunResult> {
    return ipcRenderer.invoke('projectos:runVerification', runId)
  },
  getVerificationCommandApproval(projectId: string): Promise<VerificationCommandApprovalStatus> {
    return ipcRenderer.invoke('projectos:getVerificationCommandApproval', projectId)
  },
  approveVerificationCommands(
    projectId: string,
    commandSetHash: string,
  ): Promise<VerificationCommandApprovalStatus> {
    return ipcRenderer.invoke('projectos:approveVerificationCommands', projectId, commandSetHash)
  },
  restoreApplyBackup(projectId: string, backupId: string): Promise<RestoreApplyResult> {
    return ipcRenderer.invoke('projectos:restoreApplyBackup', projectId, backupId)
  },
  undoGreenfieldInitialization(projectId: string, runId: string): Promise<RestoreApplyResult> {
    return ipcRenderer.invoke('projectos:undoGreenfieldInitialization', projectId, runId)
  },
  onRunEvent(listener: RunEventListener): Disposable {
    runEventListeners.add(listener)
    return {
      dispose() {
        runEventListeners.delete(listener)
      },
    }
  },
  onRunTransientTrace(listener: RunTransientTraceListener): Disposable {
    runTransientTraceListeners.add(listener)
    return {
      dispose() {
        runTransientTraceListeners.delete(listener)
      },
    }
  },
  streamSubscribe(runId: string): Promise<void> {
    return ipcRenderer.invoke('projectos:streamSubscribe', runId).then(() => undefined)
  },
  streamUnsubscribe(runId: string): Promise<void> {
    return ipcRenderer.invoke('projectos:streamUnsubscribe', runId).then(() => undefined)
  },
  onStructureScanEvent(listener: StructureScanEventListener): Disposable {
    structureScanEventListeners.add(listener)
    return {
      dispose() {
        structureScanEventListeners.delete(listener)
      },
    }
  },
  structureScanSubscribe(projectId: string): Promise<void> {
    return ipcRenderer
      .invoke('projectos:structureScanSubscribe', projectId)
      .then(() => undefined)
  },
  structureScanUnsubscribe(projectId: string): Promise<void> {
    return ipcRenderer
      .invoke('projectos:structureScanUnsubscribe', projectId)
      .then(() => undefined)
  },
  onOrganizationV2Event(listener: OrganizationV2EventListener): Disposable {
    organizationV2EventListeners.add(listener)
    return {
      dispose() {
        organizationV2EventListeners.delete(listener)
      },
    }
  },
  organizationV2EventsSubscribe(projectId: string): Promise<void> {
    return ipcRenderer
      .invoke('projectos:organizationV2EventsSubscribe', projectId)
      .then(() => undefined)
  },
  organizationV2EventsUnsubscribe(projectId: string): Promise<void> {
    return ipcRenderer
      .invoke('projectos:organizationV2EventsUnsubscribe', projectId)
      .then(() => undefined)
  },
  /**
   * Graph-track organizationV2Client adapter.
   * Bind projectId once after workspace load; methods mirror the frontend client.
   */
  organizationV2: {
    _projectId: null as string | null,
    setProjectId(projectId: string): void {
      api.organizationV2._projectId = projectId
    },
    requireProjectId(): string {
      if (!api.organizationV2._projectId) {
        throw new Error(
          'organizationV2.setProjectId(projectId) must be called before Org v2 client methods',
        )
      }
      return api.organizationV2._projectId
    },
    getSnapshot(): Promise<unknown> {
      return api.invoke(
        'getOrganizationV2Snapshot',
        api.organizationV2.requireProjectId(),
      )
    },
    listDecisionCards(filter?: { status?: string }): Promise<unknown> {
      return api.invoke('listOrganizationV2DecisionCards', {
        projectId: api.organizationV2.requireProjectId(),
        ...(filter?.status ? { status: filter.status } : {}),
      })
    },
    resolveDecisionCard(input: {
      id: string
      action: string
      note?: string
    }): Promise<unknown> {
      return api.invoke('resolveOrganizationV2DecisionCard', {
        projectId: api.organizationV2.requireProjectId(),
        id: input.id,
        action: input.action,
        ...(input.note ? { note: input.note } : {}),
      })
    },
    steerClone(input: {
      cloneId: string
      text: string
      snapshot?: unknown
    }): Promise<unknown> {
      return api
        .invoke('steerOrganizationV2Clone', {
          projectId: api.organizationV2.requireProjectId(),
          cloneId: input.cloneId,
          text: input.text,
        })
        .then((ack: unknown) => {
          const event =
            ack && typeof ack === 'object' && 'event' in ack
              ? (ack as { event?: { id?: string; class?: string; badge?: string } })
                  .event
              : undefined
          const className = event?.class ?? 'append'
          const ackLabel =
            className === 'conflict_gate'
              ? 'conflict'
              : className === 'auto_fork'
                ? 'forked_parallel'
                : className === 'live_steer'
                  ? 'hot_injected'
                  : 'queued_next'
          const forkedClone =
            ack && typeof ack === 'object' && 'forkedClone' in ack
              ? (ack as { forkedClone?: unknown }).forkedClone
              : undefined
          const decisionCard =
            ack && typeof ack === 'object' && 'decisionCard' in ack
              ? (ack as { decisionCard?: unknown }).decisionCard
              : undefined
          return {
            class: className,
            eventId: event?.id ?? `steer_${Date.now().toString(36)}`,
            ackLabel,
            ...(forkedClone ? { forkedClone } : {}),
            ...(decisionCard ? { decisionCard } : {}),
          }
        })
    },
    previewCloneFromPrompt(input: {
      blueprintId: string
      podId: string
      missionPrompt: string
      snapshot?: unknown
    }): Promise<unknown> {
      return api.invoke('previewOrganizationV2Clone', {
        projectId: api.organizationV2.requireProjectId(),
        blueprintId: input.blueprintId,
        podId: input.podId,
        missionPrompt: input.missionPrompt,
      })
    },
    launchCloneFromPreview(input: {
      preview: {
        blueprintId: string
        podId: string
        missionPrompt: string
        rows?: Array<{
          patchStatement: string | null
          conflict: boolean
          keepParent: boolean
          fingerprint: string
          statement: string
        }>
      }
      snapshot?: unknown
    }): Promise<unknown> {
      const ruleDiff = (input.preview.rows ?? [])
        .filter((row) => row.patchStatement && (!row.conflict || !row.keepParent))
        .map((row, index) => ({
          schemaVersion: 1,
          id: `rule_clone_launch_${index}`,
          tier: 'clone_patch',
          scopeId: 'clone_pending_launch',
          kind: 'constraint',
          statement: row.patchStatement as string,
          overridePolicy: 'allow_override',
          enabled: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }))
      return api
        .invoke('launchOrganizationV2CloneFromPreview', {
          projectId: api.organizationV2.requireProjectId(),
          blueprintId: input.preview.blueprintId,
          podId: input.preview.podId,
          missionPrompt: input.preview.missionPrompt,
          ruleDiff,
        })
        .then((result: unknown) =>
          result && typeof result === 'object' && 'clone' in result
            ? (result as { clone: unknown }).clone
            : result,
        )
    },
    proposeRulePromotion(input: {
      cloneId: string
      ruleId: string
      snapshot?: unknown
    }): Promise<unknown> {
      return api.invoke('proposeOrganizationV2RulePromotion', {
        projectId: api.organizationV2.requireProjectId(),
        cloneId: input.cloneId,
        ruleId: input.ruleId,
        targetTier: 'blueprint',
      })
    },
  },
  consumeFallbackNotice(projectId: string): Promise<string | undefined> {
    return ipcRenderer.invoke('projectos:consumeFallbackNotice', projectId)
  },
  shell: {
    pickWorkspaceFolder(): Promise<string | null> {
      return ipcRenderer.invoke('shell:pickWorkspaceFolder')
    },
    cloneRepository(url: string): Promise<string | null> {
      return ipcRenderer.invoke('shell:cloneRepository', url)
    },
    pickImageFile(): Promise<
      | {
          dataUrl: string
          fileName: string
          mimeType: 'image/jpeg' | 'image/png'
          width: number
          height: number
        }
      | { error: 'invalid_type' | 'too_large' | 'failed' }
      | null
    > {
      return ipcRenderer.invoke('shell:pickImageFile')
    },
    pickReferenceFiles(options?: {
      extensions?: string[]
    }): Promise<Array<{ path: string; name: string; ext: string }>> {
      return ipcRenderer.invoke('shell:pickReferenceFiles', options ?? {})
    },
    openExternal(url: string): Promise<void> {
      return ipcRenderer.invoke('shell:openExternal', url)
    },
    openLocalApp(payload: {
      appName: string
      bundleId?: string
    }): Promise<{ ok: boolean; method?: string; error?: string }> {
      return ipcRenderer.invoke('shell:openLocalApp', payload)
    },
  },
  window: {
    isFullScreen(): Promise<boolean> {
      return ipcRenderer.invoke('window:isFullScreen')
    },
    isFocused(): Promise<boolean> {
      return ipcRenderer.invoke('window:isFocused')
    },
    setTitle(title: string): Promise<void> {
      return ipcRenderer.invoke('window:setTitle', title).then(() => undefined)
    },
    handleTitleBarDoubleClick(): Promise<void> {
      return ipcRenderer.invoke('window:titleBarDoubleClick').then(() => undefined)
    },
    initialWorkspace(): Promise<string | null> {
      return ipcRenderer.invoke('window:initialWorkspace')
    },
    openWorkspaceInNewWindow(path: string): Promise<void> {
      return ipcRenderer.invoke('window:openWorkspaceInNewWindow', path).then(() => undefined)
    },
    onFullScreenChange(listener: (isFullScreen: boolean) => void): Disposable {
      const handler = (_event: unknown, isFullScreen: boolean) => {
        listener(isFullScreen)
      }
      ipcRenderer.on('window:fullScreenChange', handler)
      return {
        dispose() {
          ipcRenderer.off('window:fullScreenChange', handler)
        },
      }
    },
    onFocusChange(listener: FocusChangeListener): Disposable {
      focusChangeListeners.add(listener)
      return {
        dispose() {
          focusChangeListeners.delete(listener)
        },
      }
    },
    onMainPromptInvoke(listener: () => void): Disposable {
      mainPromptInvokeListeners.add(listener)
      return {
        dispose() {
          mainPromptInvokeListeners.delete(listener)
        },
      }
    },
    setMainPromptShortcut(shortcut: {
      key: string
      meta: boolean
      ctrl: boolean
      shift: boolean
      alt: boolean
    }): void {
      ipcRenderer.send('main-prompt:set-shortcut', shortcut)
    },
  },
  notify: {
    showDiffReady(payload: {
      title: string
      body: string
      destination: 'ask' | 'diff' | 'decisions' | 'reminder'
      runIds: string[]
      decisionId?: string
    }): Promise<void> {
      return ipcRenderer.invoke('notify:showDiffReady', payload).then(() => undefined)
    },
    onActivated(listener: DiffReadyActivatedListener): Disposable {
      diffReadyActivatedListeners.add(listener)
      return {
        dispose() {
          diffReadyActivatedListeners.delete(listener)
        },
      }
    },
  },
  trackpad: {
    isAvailable(): Promise<boolean> {
      return ipcRenderer.invoke('trackpad:isAvailable')
    },
    onContact(listener: TrackpadContactListener): Disposable {
      trackpadContactListeners.add(listener)
      return {
        dispose() {
          trackpadContactListeners.delete(listener)
        },
      }
    },
  },
  keepAwake: {
    getStatus(): Promise<KeepAwakeStatus> {
      return ipcRenderer.invoke('keepAwake:getStatus')
    },
    setMode(mode: KeepAwakeMode): Promise<KeepAwakeStatus> {
      return ipcRenderer.invoke('keepAwake:setMode', mode)
    },
    setAgentActivity(active: boolean): Promise<KeepAwakeStatus> {
      return ipcRenderer.invoke('keepAwake:setAgentActivity', active)
    },
    onStatus(listener: KeepAwakeStatusListener): Disposable {
      keepAwakeStatusListeners.add(listener)
      return {
        dispose() {
          keepAwakeStatusListeners.delete(listener)
        },
      }
    },
  },
  autoUpdate: {
    getStatus(): Promise<AutoUpdateSnapshot> {
      return ipcRenderer.invoke('autoUpdate:getStatus')
    },
    check(): Promise<AutoUpdateSnapshot> {
      return ipcRenderer.invoke('autoUpdate:check')
    },
    download(): Promise<AutoUpdateSnapshot> {
      return ipcRenderer.invoke('autoUpdate:download')
    },
    quitAndInstall(): Promise<boolean> {
      return ipcRenderer.invoke('autoUpdate:quitAndInstall')
    },
    onStatus(listener: AutoUpdateStatusListener): Disposable {
      autoUpdateStatusListeners.add(listener)
      return {
        dispose() {
          autoUpdateStatusListeners.delete(listener)
        },
      }
    },
  },
  diagnostics: {
    exportBundle(): Promise<DiagnosticExportResult> {
      return ipcRenderer.invoke('diagnostics:exportBundle')
    },
    exportBundleInteractive(): Promise<DiagnosticExportResult> {
      return ipcRenderer.invoke('diagnostics:exportBundleInteractive')
    },
  },
  terminal: {
    create(cwd: string): Promise<string> {
      return ipcRenderer.invoke('terminal:create', cwd)
    },
    write(id: string, data: string): void {
      ipcRenderer.send('terminal:write', id, data)
    },
    resize(id: string, cols: number, rows: number): void {
      ipcRenderer.send('terminal:resize', id, cols, rows)
    },
    kill(id: string): Promise<void> {
      return ipcRenderer.invoke('terminal:kill', id)
    },
    onData(listener: TerminalDataListener): Disposable {
      terminalDataListeners.add(listener)
      return {
        dispose() {
          terminalDataListeners.delete(listener)
        },
      }
    },
    onExit(listener: TerminalExitListener): Disposable {
      terminalExitListeners.add(listener)
      return {
        dispose() {
          terminalExitListeners.delete(listener)
        },
      }
    },
  },
  services: {
    startWatch(): Promise<void> {
      return ipcRenderer.invoke('services:startWatch').then(() => undefined)
    },
    stopWatch(): Promise<void> {
      return ipcRenderer.invoke('services:stopWatch').then(() => undefined)
    },
    register(input: { port: number; host?: string; label?: string }): Promise<ServicePort> {
      return ipcRenderer.invoke('services:register', input)
    },
    unregister(id: string): Promise<void> {
      return ipcRenderer.invoke('services:unregister', id).then(() => undefined)
    },
    onChanged(listener: ServicesChangedListener): Disposable {
      servicesChangedListeners.add(listener)
      return {
        dispose() {
          servicesChangedListeners.delete(listener)
        },
      }
    },
  },
  menu: {
    setState(state: AppMenuState): void {
      ipcRenderer.send('menu:setState', state)
    },
    onCommand(listener: (command: unknown) => void): Disposable {
      const handler = (_event: unknown, command: unknown) => {
        listener(command)
      }
      ipcRenderer.on('menu:command', handler)
      return {
        dispose() {
          ipcRenderer.off('menu:command', handler)
        },
      }
    },
  },
  lsp: {
    start(workspaceRoot: string): Promise<{ ok: boolean; error?: string }> {
      return ipcRenderer.invoke('lsp:start', workspaceRoot)
    },
    stop(): Promise<void> {
      return ipcRenderer.invoke('lsp:stop').then(() => undefined)
    },
    send(message: string): void {
      ipcRenderer.send('lsp:send', message)
    },
    onMessage(listener: LspMessageListener): Disposable {
      lspMessageListeners.add(listener)
      return {
        dispose() {
          lspMessageListeners.delete(listener)
        },
      }
    },
  },
  spatialPin: {
    beginCapture(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('spatial-pin:beginCapture')
    },
    hideOverlay(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('spatial-pin:hideOverlay')
    },
    /** Main Escape (showInactive): solidify then hideOverlay. */
    onRequestHide(listener: () => void): Disposable {
      const handler = () => {
        listener()
      }
      ipcRenderer.on('spatial-pin:requestHide', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:requestHide', handler)
        },
      }
    },
    closeOverlay(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('spatial-pin:closeOverlay')
    },
    getContext(): Promise<{
      projectId: string | null
      workspacePath: string | null
      candidates: Array<{
        projectId: string
        workspacePath: string
        displayName: string
        source: string
      }>
      location: unknown
      webEnhanceAvailable: boolean
      bridge: {
        connected: boolean
        port: number | null
        token: string | null
        bridgeFilePath: string | null
        lastUrl: string | null
        lastProjectId: string | null
      }
    }> {
      return ipcRenderer.invoke('spatial-pin:getContext')
    },
    setPreferredProject(projectId: string | null): Promise<{
      projectId: string | null
      workspacePath: string | null
      candidates: Array<{
        projectId: string
        workspacePath: string
        displayName: string
        source: string
      }>
      location: unknown
      webEnhanceAvailable: boolean
    }> {
      return ipcRenderer.invoke('spatial-pin:setPreferredProject', projectId)
    },
    getBridgeState(): Promise<{
      connected: boolean
      port: number | null
      token: string | null
      bridgeFilePath: string | null
      lastUrl: string | null
      lastProjectId: string | null
    }> {
      return ipcRenderer.invoke('spatial-pin:getBridgeState')
    },
    reportBrowserLocation(payload: unknown): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('spatial-pin:reportBrowserLocation', payload)
    },
    captureSelection(rect: {
      x: number
      y: number
      width: number
      height: number
    }): Promise<{
      pngBase64: string | null
      host: {
        appName?: string
        bundleId?: string
        windowTitle?: string
        deviceKind?: string
        inferredPath?: string
        textHint?: string
      }
      error?: string
    }> {
      return ipcRenderer.invoke('spatial-pin:captureSelection', rect)
    },
    /** First paint / React mount — main re-emits beginCapture if it was missed. */
    notifyOverlayMounted(): void {
      ipcRenderer.send('spatial-pin:overlayMounted')
    },
    /** Signal main that beginCapture UI has been painted (opacity handshake). */
    notifyOverlayReady(): void {
      ipcRenderer.send('spatial-pin:overlayReady')
    },
    /** Overlay Esc flush finished — main broadcasts to Workbench to refresh gallery. */
    notifySessionSolidified(sessionId: string): void {
      ipcRenderer.send('spatial-pin:sessionSolidified', { sessionId })
    },
    onSessionSolidified(
      listener: (payload: { sessionId: string | null }) => void,
    ): Disposable {
      const handler = (
        _event: unknown,
        payload: { sessionId?: string | null },
      ) => {
        listener({ sessionId: payload?.sessionId ?? null })
      }
      ipcRenderer.on('spatial-pin:sessionSolidified', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:sessionSolidified', handler)
        },
      }
    },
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
    }): void {
      ipcRenderer.send('spatial-pin:githubCardHost', payload)
    },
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
    ): Disposable {
      const handler = (
        _event: unknown,
        payload: {
          kind?:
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
        },
      ) => {
        if (!payload?.kind) return
        listener({
          kind: payload.kind,
          ...(payload.type ? { type: payload.type } : {}),
          ...(payload.message !== undefined
            ? { message: payload.message }
            : {}),
          ...(payload.prompt !== undefined ? { prompt: payload.prompt } : {}),
          ...(payload.branch !== undefined ? { branch: payload.branch } : {}),
          ...(payload.prNumber !== undefined
            ? { prNumber: payload.prNumber }
            : {}),
          ...(payload.chatSessionId !== undefined
            ? { chatSessionId: payload.chatSessionId }
            : {}),
          ...(payload.firstPrinciplesSessionId !== undefined
            ? {
                firstPrinciplesSessionId: payload.firstPrinciplesSessionId,
              }
            : {}),
          ...(payload.profileId !== undefined
            ? { profileId: payload.profileId }
            : {}),
          ...(payload.depth !== undefined ? { depth: payload.depth } : {}),
        })
      }
      ipcRenderer.on('spatial-pin:githubCardHost', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:githubCardHost', handler)
        },
      }
    },
    onBeginCapture(
      listener: (payload: {
        displayBounds: { x: number; y: number; width: number; height: number }
      }) => void,
    ): Disposable {
      const handler = (
        _event: unknown,
        payload: {
          displayBounds: { x: number; y: number; width: number; height: number }
        },
      ) => {
        listener(payload)
        window.dispatchEvent(
          new CustomEvent('spatial-pin:beginCapture', { detail: payload }),
        )
      }
      ipcRenderer.on('spatial-pin:beginCapture', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:beginCapture', handler)
        },
      }
    },
    onLocation(listener: (payload: unknown) => void): Disposable {
      const handler = (_event: unknown, payload: unknown) => {
        listener(payload)
        window.dispatchEvent(
          new CustomEvent('spatial-pin:location', { detail: payload }),
        )
      }
      ipcRenderer.on('spatial-pin:location', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:location', handler)
        },
      }
    },
    onBridgeState(listener: (payload: unknown) => void): Disposable {
      const handler = (_event: unknown, payload: unknown) => listener(payload)
      ipcRenderer.on('spatial-pin:bridgeState', handler)
      return {
        dispose() {
          ipcRenderer.off('spatial-pin:bridgeState', handler)
        },
      }
    },
  },
  labDesktop: {
    presentRail(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('lab-desktop:presentRail')
    },
    hideRail(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('lab-desktop:hideRail')
    },
    setIgnoreMouseEvents(
      ignore: boolean,
      options?: { forward?: boolean },
    ): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('lab-desktop:setIgnoreMouseEvents', {
        ignore,
        forward: options?.forward !== false,
      })
    },
    getSnapshot(): Promise<unknown> {
      return ipcRenderer.invoke('lab-desktop:getSnapshot')
    },
    publishSnapshot(snapshot: unknown): void {
      ipcRenderer.send('lab-desktop:publishSnapshot', snapshot)
    },
    sendCommand(command: unknown): void {
      ipcRenderer.send('lab-desktop:command', command)
    },
    activateHostApp(payload: {
      appName?: string | null
      bundleId?: string | null
    }): Promise<{ ok: boolean; method?: string; error?: string }> {
      return ipcRenderer.invoke('lab-desktop:activateHostApp', payload)
    },
    focusWorkbench(): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke('lab-desktop:focusWorkbench')
    },
    onSnapshot(listener: (snapshot: unknown) => void): Disposable {
      const handler = (_event: unknown, snapshot: unknown) => listener(snapshot)
      ipcRenderer.on('lab-desktop:snapshot', handler)
      return {
        dispose() {
          ipcRenderer.off('lab-desktop:snapshot', handler)
        },
      }
    },
    onCommand(listener: (command: unknown) => void): Disposable {
      const handler = (_event: unknown, command: unknown) => listener(command)
      ipcRenderer.on('lab-desktop:command', handler)
      return {
        dispose() {
          ipcRenderer.off('lab-desktop:command', handler)
        },
      }
    },
    onRailPresent(
      listener: (payload: {
        active: boolean
        captureActive?: boolean
      }) => void,
    ): Disposable {
      const handler = (
        _event: unknown,
        payload: { active?: boolean; captureActive?: boolean },
      ) => {
        listener({
          active: Boolean(payload?.active),
          captureActive: Boolean(payload?.captureActive),
        })
      }
      ipcRenderer.on('lab-desktop:railPresent', handler)
      return {
        dispose() {
          ipcRenderer.off('lab-desktop:railPresent', handler)
        },
      }
    },
    onCaptureEnded(listener: () => void): Disposable {
      const handler = () => listener()
      ipcRenderer.on('lab-desktop:captureEnded', handler)
      return {
        dispose() {
          ipcRenderer.off('lab-desktop:captureEnded', handler)
        },
      }
    },
  },
}

contextBridge.exposeInMainWorld('projectOS', api)
// Alias expected by graph-track organizationV2Client (`window.projectosDesktop`).
contextBridge.exposeInMainWorld('projectosDesktop', {
  organizationV2: api.organizationV2,
})

export type ProjectOSBridge = typeof api
