type IpcArgumentKind =
  | 'string'
  | 'number'
  | 'record'
  | 'boolean'
  | 'array'
  | 'decision_status'

const PROJECTOS_IPC_SIGNATURES = {
  openSampleWorkspace: [],
  openWorkspace: ['string'],
  analyzeWorkspace: ['string', 'record'],
  getStructureScanProgress: ['string'],
  cancelStructureScan: ['string'],
  cancelAsk: ['string'],
  getProjectGraph: ['string'],
  getSemanticTree: ['string'],
  listWorkspaceDirectory: ['string', 'string'],
  assignFileOwner: ['string', 'string', 'string'],
  getWorkspaceGitStatus: ['string'],
  listWorkspaceGitBranches: ['string'],
  listWorkspaceGitCommits: ['string', 'record'],
  getWorkspaceGitCommit: ['string', 'string', 'record'],
  getGithubGraphStore: ['string'],
  upsertGithubGraphFeature: ['string', 'record'],
  deleteGithubGraphFeature: ['string', 'string'],
  upsertGithubGraphRelation: ['string', 'record'],
  removeGithubGraphRelation: ['string', 'string'],
  checkoutWorkspaceBranch: ['string', 'string'],
  stashWorkspaceChanges: ['string', 'record'],
  commitWorkspaceChanges: ['string', 'record'],
  createWorkspaceBranch: ['string', 'record'],
  renameWorkspaceBranch: ['string', 'record'],
  deleteWorkspaceBranch: ['string', 'record'],
  rollbackWorkspaceBranch: ['string', 'record'],
  pushWorkspaceBranch: ['string', 'string'],
  pullWorkspaceBranch: ['string', 'string'],
  revertWorkspaceCommit: ['string', 'record'],
  fetchWorkspaceGit: ['string'],
  listWorkspacePullRequests: ['string'],
  createWorkspacePullRequest: ['string', 'record'],
  mergeWorkspacePullRequest: ['string', 'record'],
  closeWorkspacePullRequest: ['string', 'record'],
  listWorkspaceIssues: ['string'],
  createWorkspaceIssue: ['string', 'record'],
  listWorkspaceCommitCheckRuns: ['string', 'string'],
  getGitHubAuthStatus: [],
  beginGitHubOAuth: [],
  cancelGitHubOAuth: [],
  disconnectGitHub: [],
  getAccountProfile: [],
  saveGitHubOAuthClientId: ['string'],
  importGitHubAuthFromGhCli: [],
  getUserAccountStatus: [],
  getUserAccountProfile: [],
  beginGoogleOAuth: [],
  cancelGoogleOAuth: [],
  activateUserAccountProvider: ['string'],
  signOutUserAccount: [],
  getNodeContext: ['string', 'string'],
  getFileContext: ['string', 'string'],
  getGlobalAgentContext: ['string', 'string'],
  inspectAgentNode: ['string', 'string', 'string'],
  extractRequestIntent: ['record'],
  approveRequestIntent: ['string', 'string', 'number', 'array'],
  prepareIntentExecution: ['string', 'string'],
  getFileContent: ['string', 'string'],
  getCodeGraphStatus: ['string'],
  getCodeGraphFileFacts: ['string', 'string'],
  rebuildCodeGraph: ['string'],
  getWorkspaceFileDataUrl: ['string', 'string'],
  writeFileContent: ['string', 'string', 'string'],
  saveFileWithHistory: ['string', 'string', 'string'],
  listFileTimeline: ['string', 'string'],
  getFileTimelineSnapshot: ['string', 'string'],
  recordProposedFileTimeline: ['string', 'string', 'array'],
  listChatSessionHeads: ['string'],
  getChatSessionIndex: ['string'],
  getChatSession: ['string', 'string'],
  upsertChatSession: ['string', 'record'],
  setChatSessionArchived: ['string', 'string', 'boolean'],
  setChatSessionPinned: ['string', 'string', 'boolean'],
  renameChatSession: ['string', 'string', 'string'],
  summarizeChatSessionTitle: ['string', 'string'],
  judgeSessionAffinityHygiene: ['string', 'record'],
  judgeSessionAffinityRoute: ['string', 'record'],
  forkChatSession: ['string', 'string', 'string'],
  setChatSessionClassification: ['string', 'string', 'string'],
  deleteChatSession: ['string', 'string'],
  setLastActiveChatSession: ['string', 'string'],
  getSessionWorkspacePrefs: ['string'],
  setSessionWorkspacePrefs: ['string', 'record'],
  listSessionWorkspaceDocs: ['string'],
  getSessionWorkspaceDoc: ['string', 'string'],
  mutateSessionWorkspace: ['string', 'string', 'record'],
  mergeSessionWorkspaceGraphs: ['string', 'string', 'string'],
  suggestSessionWorkspaces: ['string', 'string'],
  applySuggestedSessionWorkspaces: ['string', 'string', 'record', 'array'],
  matchChatSessionToWorkspace: ['string', 'string'],
  getCurrentWork: ['string'],
  getProjectDescription: ['string'],
  updateProjectDescription: ['string', 'string'],
  ensureCodeFileUnderstanding: ['string', 'string'],
  askAgent: ['record'],
  runDesktopComputerUse: ['record'],
  getDesktopComputerUseProgress: ['string'],
  listSkills: ['string'],
  listAssetPacks: ['string'],
  searchAssets: ['string', 'record'],
  getAssetItem: ['string', 'string'],
  installAsset: ['string', 'record'],
  capturePrivateAsset: ['string', 'record'],
  updatePrivateAsset: ['string', 'record'],
  deletePrivateAsset: ['string', 'string'],
  scanRepoAssets: ['string'],
  promoteAssetToPersonal: ['string', 'record'],
  deletePersonalAsset: ['string', 'string'],
  listAssetProviders: ['string'],
  getAssetCacheStats: ['string'],
  clearAssetCache: ['string'],
  generateAssetCredits: ['string'],
  listExecutors: ['string'],
  probeAvailableRuntimes: ['string'],
  resolveCodingApproval: ['string', 'record'],
  getComposerMentions: ['string', 'string'],
  getSkill: ['string', 'string'],
  listAgentWorktrees: ['string'],
  createAgentWorktree: ['string', 'record'],
  mergeAgentWorktree: ['string', 'record'],
  removeAgentWorktree: ['string', 'string', 'record'],
  getAgentWorktreeDiff: ['string', 'string'],
  getAgentHarnessConfig: ['string'],
  saveAgentHarnessConfig: ['string', 'record'],
  getAgentMemory: ['string'],
  getAgentMemoryTopic: ['string', 'string'],
  saveAgentMemorySettings: ['string', 'record'],
  submitAgentMemory: ['string', 'record'],
  setAgentMemoryEntryState: ['string', 'string', 'string'],
  deleteAgentMemoryEntry: ['string', 'string'],
  consolidateAgentMemory: ['string'],
  createPlan: ['record'],
  updatePlan: ['record'],
  savePlanToWorkspace: ['string'],
  listWorkspacePlans: ['string'],
  loadPlanFromWorkspace: ['string', 'string'],
  buildPlan: ['string'],
  refinePrompt: ['record'],
  confirmAlignment: ['record'],
  confirmExecution: ['string'],
  cancelAgentRun: ['string'],
  pauseAgentRun: ['string'],
  continueAgentRun: ['string'],
  getAgentRun: ['string'],
  listRunDecisions: ['string', 'string'],
  listRestoredPendingDecisions: ['string', 'string'],
  resolveRunDecision: ['string', 'string', 'number', 'record', 'decision_status'],
  getDelegateLiveWaitSnapshot: ['string'],
  getRunCheckpoint: ['string', 'string'],
  getAgentRunEvents: ['string'],
  getAgentRunEventSnapshot: ['string'],
  ensureAgentPoolRun: ['record'],
  getAgentPoolRun: ['string'],
  listAgentRunsByDefinition: ['record'],
  setAgentRunAcceptance: ['record'],
  listWorkforceAgents: ['record'],
  listDomainPlaybooks: ['record'],
  getSpecialistState: ['record'],
  resolveSpecialistProposal: ['record'],
  updateSpecialistSettings: ['record'],
  draftWorkforceAgent: ['record'],
  assembleWorkforceAgent: ['record'],
  createWorkforceAgent: ['record'],
  updateWorkforceAgent: ['record'],
  getWorkforceAgent: ['string', 'string'],
  // Organization v2 (Wave 2) — alongside workforce/specialist thin bridges
  getOrganizationV2: ['string'],
  getOrganizationV2Snapshot: ['string'],
  listOrganizationV2Pods: ['string'],
  listOrganizationV2Blueprints: ['string'],
  listOrganizationV2Clones: ['record'],
  createOrganizationV2Clone: ['record'],
  previewOrganizationV2Clone: ['record'],
  launchOrganizationV2CloneFromPreview: ['record'],
  forkOrganizationV2Clone: ['record'],
  resolveOrganizationV2Charter: ['string', 'string'],
  proposeOrganizationV2RulePromotion: ['record'],
  completeOrganizationV2CloneVerified: ['record'],
  steerOrganizationV2Clone: ['record'],
  listOrganizationV2DecisionCards: ['record'],
  resolveOrganizationV2DecisionCard: ['record'],
  publishOrganizationV2Blackboard: ['record'],
  deliverOrganizationV2Artifact: ['record'],
  runOrganizationV2VerificationGate: ['record'],
  createOrganizationV2WarRoom: ['record'],
  archiveOrganizationV2WarRoom: ['record'],
  recordOrganizationV2BudgetUsage: ['record'],
  getOrganizationV2ExecutiveBriefing: ['record'],
  getDiff: ['string'],
  applyDiff: ['string'],
  applyDespiteUnmetRequirements: ['string'],
  runVerification: ['string'],
  getVerificationCommandApproval: ['string'],
  approveVerificationCommands: ['string', 'string'],
  restoreApplyBackup: ['string', 'string'],
  undoGreenfieldInitialization: ['string', 'string'],
  reportError: ['string', 'string'],
  startHarnessFix: ['string'],
  startDebugSession: ['record'],
  submitDebugRepro: ['record'],
  proposeDebugFix: ['string'],
  confirmDebugFix: ['string'],
  cleanupDebugInstrumentation: ['string'],
  confirmBugAlignment: ['record'],
  markBugFixed: ['record'],
  getDebugLogPort: [],
  getSettings: ['string'],
  updateSettings: ['string', 'record'],
  testModelConnection: ['string', 'string'],
  listAvailableModels: ['string', 'string'],
  listMcpServers: ['string'],
  saveMcpServer: ['string', 'record'],
  deleteMcpServer: ['string', 'string'],
  testMcpServer: ['string', 'string'],
  refreshMcpTools: ['string', 'string'],
  listMcpCatalog: ['string', 'record'],
  refreshMcpCatalog: ['string'],
  installMcpFromCatalog: ['string', 'record'],
  disableMcpCatalogListing: ['string', 'string'],
  reportMcpCatalogListing: ['string', 'record'],
  listSkillCatalog: ['string', 'record'],
  refreshSkillCatalog: ['string'],
  installSkillFromCatalog: ['string', 'record'],
  uninstallSkillFromCatalog: ['string', 'record'],
  disableSkillCatalogListing: ['string', 'string'],
  reportSkillCatalogListing: ['string', 'record'],
  listRulesCatalog: ['string', 'record'],
  refreshRulesCatalog: ['string'],
  installRulesFromCatalog: ['string', 'record'],
  uninstallRulesFromCatalog: ['string', 'record'],
  disableRulesCatalogListing: ['string', 'string'],
  reportRulesCatalogListing: ['string', 'record'],
  listInstalledRulesPackIds: ['string'],
  listAgentCatalog: ['string', 'record'],
  refreshAgentCatalog: ['string'],
  installAgentFromCatalog: ['string', 'record'],
  uninstallAgentFromCatalog: ['string', 'record'],
  disableAgentCatalogListing: ['string', 'string'],
  reportAgentCatalogListing: ['string', 'record'],
  listInstalledMarketplaceAgentListingIds: ['string'],
  exportCapabilityPack: ['string', 'record'],
  installAgentFromExportPack: ['string', 'record'],
  installRulesFromExportPack: ['string', 'record'],
  listWorkflowCatalog: ['string', 'record'],
  refreshWorkflowCatalog: ['string'],
  installWorkflowFromCatalog: ['string', 'record'],
  uninstallWorkflowFromCatalog: ['string', 'record'],
  disableWorkflowCatalogListing: ['string', 'string'],
  reportWorkflowCatalogListing: ['string', 'record'],
  listInstalledWorkflowListingIds: ['string'],
  listLoopGraphPresets: ['string'],
  resolveLoopGraphPreset: ['string', 'string'],
  installWorkflowFromExportPack: ['string', 'record'],
  listStencilCatalog: ['string', 'record'],
  refreshStencilCatalog: ['string'],
  installStencilFromCatalog: ['string', 'record'],
  uninstallStencilFromCatalog: ['string', 'record'],
  disableStencilCatalogListing: ['string', 'string'],
  reportStencilCatalogListing: ['string', 'record'],
  listInstalledStencilListingIds: ['string'],
  listMergedStencilDefinitions: ['string'],
  installStencilFromExportPack: ['string', 'record'],
  installFromGitUrl: ['string', 'record'],
  setSecret: ['string', 'string'],
  deleteSecret: ['string'],
  listLoopConnectorCredentials: [],
  setLoopConnectorCredential: ['string', 'string'],
  deleteLoopConnectorCredential: ['string'],
  consumeFallbackNotice: ['string'],
  transcribeAudio: ['record'],
  getMapContent: ['string'],
  createMapArtifact: ['string', 'record'],
  createMapImageArtifact: ['string', 'record'],
  getMapAssetDataUrl: ['string', 'string'],
  updateMapArtifact: ['string', 'string', 'record'],
  initMapArtifactStack: ['string', 'string', 'string'],
  attachMapArtifactToStack: ['string', 'string', 'record'],
  detachMapArtifactFromStack: ['string', 'string', 'record'],
  setMapArtifactStackActive: ['string', 'string', 'string'],
  reorderMapArtifactStack: ['string', 'string', 'record'],
  applyMapWorkGroupMutation: ['string', 'record'],
  updateMapWorkGroup: ['string', 'string', 'record'],
  deleteMapArtifact: ['string', 'string'],
  listSpatialPins: ['string'],
  getSpatialPin: ['string', 'string'],
  upsertSpatialPin: ['string', 'record'],
  deleteSpatialPin: ['string', 'string'],
  resolveSpatialPins: ['string', 'record'],
  submitSpatialPin: ['string', 'string'],
  saveSpatialPinSnapshot: ['string', 'string', 'string'],
  getRepoDesignSystem: ['string'],
  listSpatialCaptureSessions: ['string'],
  getSpatialCaptureSession: ['string', 'string'],
  upsertSpatialCaptureSession: ['string', 'record'],
  deleteSpatialCaptureSession: ['string', 'string'],
  listSpatialCaptureFolders: ['string'],
  placeSpatialCaptureSession: ['string', 'string', 'record'],
  createSpatialCaptureFolder: ['string', 'string'],
  renameSpatialCaptureFolder: ['string', 'string', 'string'],
  deleteSpatialCaptureFolder: ['string', 'string', 'record'],
  mergeSpatialCaptureFolders: ['string', 'string', 'string', 'record'],
  suggestCaptureVersionTitle: ['string', 'record'],
  saveSpatialCaptureBackdrop: ['string', 'string', 'string'],
  readProjectAssetBase64: ['string', 'string'],
  listLoopGraphs: ['string'],
  getLoopGraphIndex: ['string'],
  getLoopGraph: ['string', 'string'],
  upsertLoopGraph: ['string', 'record'],
  createLoopGraph: ['string'],
  deleteLoopGraph: ['string', 'string'],
  setLastActiveLoopGraph: ['string', 'string'],
  linkLoopGraphToSession: ['string', 'string', 'string'],
  unlinkLoopGraphFromSession: ['string', 'string', 'string'],
  compileLoopGraph: ['string', 'string'],
  approveLoopSpec: ['string', 'string', 'record'],
  preflightLoopRun: ['string', 'string', 'record'],
  ingestLoopTaskMaterial: ['string', 'record'],
  ingestLoopUrlMaterial: ['string', 'record'],
  startLoopInstance: ['string', 'string', 'string', 'string', 'record'],
  startLoopInstanceWithParams: ['string', 'string', 'record', 'record'],
  startLoopInstanceFromEvent: ['string', 'string', 'record'],
  enqueueOfflineLoopEvent: ['string', 'string', 'record'],
  listOfflineLoopEventQueue: ['string'],
  drainOfflineLoopEventQueue: ['string', 'record'],
  recoverAndSettleLoopOfflineQueue: ['string', 'record'],
  getLastLoopOfflineAutoSettleSummary: ['string'],
  listPendingLoopConnectorOps: ['string', 'string'],
  settleLoopConnectorOp: ['string', 'string', 'string'],
  restoreLoopInstanceFromCheckpoint: ['string', 'string', 'string'],
  listLoopRunHistory: ['string', 'string'],
  deriveDraftFromLoopInstance: ['string', 'string', 'string'],
  pauseLoopInstance: ['string', 'string', 'string'],
  cancelLoopInstance: ['string', 'string', 'string'],
  resumeLoopInstance: ['string', 'string', 'string'],
  resolveLoopHitl: ['string', 'string', 'string', 'array'],
  patchLoopDutyProgress: ['string', 'string', 'string', 'record'],
  mutateLoopDutyChecklist: ['string', 'string', 'string', 'record'],
  getLoopInstanceEvents: ['string', 'string', 'string'],
  advanceLoopInstance: ['string', 'string', 'string'],
  sendLoopAuthoringTurn: ['string', 'string', 'record'],
  setLoopAuthoringLoopbackMode: ['string'],
  setLoopExecutionLoopbackMode: ['string'],
  answerLoopGoalClarification: ['string', 'string', 'array', 'record'],
  cancelLoopGoalClarification: ['string', 'string'],
  confirmLoopGoalContext: ['string', 'string'],
  acceptLoopGraphEditOffer: ['string', 'string'],
  dismissLoopGraphEditOffer: ['string', 'string'],
  undoLoopDraft: ['string', 'string'],
  redoLoopDraft: ['string', 'string'],
  setLoopComposerMode: ['string', 'string', 'string'],
  ensureDiagramDesignSkill: ['string'],
  getDiagramSkillPackStatus: ['string'],
  getDiagramIndex: ['string'],
  listDiagrams: ['string'],
  getDiagram: ['string', 'string'],
  deleteDiagram: ['string', 'string'],
  updateDiagramNotes: ['string', 'string', 'record'],
  chooseDiagramStyle: ['string', 'record'],
  generateDiagram: ['string', 'record'],
  listWireframePacks: ['string'],
  getWireframePackIndex: ['string'],
  getWireframePack: ['string', 'string'],
  generateWireframePack: ['string', 'record'],
  updateWireframePackDraft: ['string', 'string', 'record'],
  deleteWireframeScreen: ['string', 'string', 'string'],
  freezeWireframePack: ['string', 'string', 'record'],
  buildImplementAgainstPackBrief: ['string', 'string'],
  listWireframeGaps: ['string', 'string'],
  upsertWireframeGap: ['string', 'string', 'record'],
  scanWireframeStructGaps: ['string', 'string', 'record'],
  markWireframePackRealized: ['string', 'string'],
  deleteWireframePack: ['string', 'string'],
  bindWireframePackFeature: ['string', 'string', 'string'],
  getLabState: ['string'],
  upsertLabState: ['string', 'record'],
  getLabLaunchProfile: ['string'],
  listTheses: ['string'],
  getThesisSession: ['string', 'string'],
  upsertThesisSession: ['string', 'record'],
  startFirstPrinciplesSession: ['record'],
  answerFirstPrinciplesTurn: ['record'],
  resolveFirstPrinciplesConflict: ['record'],
  writeFirstPrinciplesPlannedFeature: ['record'],
  getReminderTimeline: ['string'],
  syncReminderTimeline: ['string'],
  reorderReminderItem: ['string', 'record'],
  acceptReminderEditOffer: ['string'],
  dismissReminderEditOffer: ['string'],
  setReminderMilestoneStatus: ['string', 'record'],
  sendReminderAuthoringTurn: ['string', 'record'],
  setReminderComposerMode: ['string', 'string'],
  applyReminderDayMutation: ['string', 'record'],
  getReminderSourceExcerpt: ['string', 'record'],
  getTeamBoard: ['string'],
  saveTeamBoard: ['string', 'record'],
  runChatBoardDigest: ['string', 'record'],
  getTeamSnapshot: ['string'],
  setActiveTeamPerson: ['string', 'string'],
  upsertRosterPerson: ['string', 'record'],
  removeRosterPerson: ['string', 'string'],
  claimNode: ['string', 'string'],
  markNodePlanned: ['string', 'string'],
  completeFeature: ['string', 'string'],
  submitAcceptance: ['string', 'string'],
  resolveAcceptance: ['string', 'record'],
  endWork: ['string', 'record'],
  continueHandoff: ['string', 'string', 'boolean'],
  saveDecision: ['string', 'record'],
  updateDecision: ['string', 'record'],
  deleteDecision: ['string', 'string'],
  createQuickIdea: ['string', 'record'],
  importMeetingNotes: ['string', 'string', 'string'],
  applyMeetingDraft: ['string', 'string', 'array', 'array'],
  getCollaborationDirectory: ['string'],
  getCollaborationChat: ['string'],
  saveCollaborationChat: ['string', 'record'],
  runCollaborationAgentTurn: ['record'],
} as const satisfies Record<string, readonly IpcArgumentKind[]>

export type ProjectOsIpcMethod = keyof typeof PROJECTOS_IPC_SIGNATURES
export const PROJECTOS_IPC_METHODS = Object.freeze(
  Object.keys(PROJECTOS_IPC_SIGNATURES) as ProjectOsIpcMethod[],
)

export function assertProjectOsIpcArgs(
  method: ProjectOsIpcMethod,
  args: unknown[],
): void {
  const signature = PROJECTOS_IPC_SIGNATURES[method]
  if (args.length !== signature.length) {
    throw new Error(`Invalid arguments for projectos:${method}`)
  }
  signature.forEach((kind, index) => {
    const value = args[index]
    if (
      kind === 'string'
        ? typeof value !== 'string'
        : kind === 'number'
          ? typeof value !== 'number' || !Number.isFinite(value)
          : kind === 'decision_status'
            ? value !== undefined && value !== 'resolved' && value !== 'declined'
        : kind === 'boolean'
          ? typeof value !== 'boolean'
          : kind === 'array'
            ? !Array.isArray(value)
            : !isRecord(value)
    ) {
      throw new Error(`Invalid arguments for projectos:${method}`)
    }
  })
}

export function assertIpcString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    throw new Error(`${label} must be a non-empty string`)
  }
  return value
}

export function parseTerminalCreateArgs(cwd: unknown): string {
  const value = assertIpcString(cwd, 'Terminal cwd')
  if (value.length > 32_768) throw new Error('Terminal cwd is too long')
  return value
}

export function parseTerminalWriteArgs(
  id: unknown,
  data: unknown,
): { id: string; data: string } {
  const parsedId = assertIpcString(id, 'Terminal id')
  if (typeof data !== 'string' || data.length > 1_048_576) {
    throw new Error('Terminal data must be a bounded string')
  }
  return { id: parsedId, data }
}

export function parseTerminalResizeArgs(
  id: unknown,
  cols: unknown,
  rows: unknown,
): { id: string; cols: number; rows: number } {
  const parsedId = assertIpcString(id, 'Terminal id')
  if (
    typeof cols !== 'number' ||
    typeof rows !== 'number' ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 1 || cols > 2_000 ||
    rows < 1 || rows > 2_000
  ) {
    throw new Error('Terminal dimensions must be bounded positive integers')
  }
  return { id: parsedId, cols, rows }
}

export function parseDiffReadyNotificationPayload(input: unknown): {
  title: string
  body: string
  destination: 'ask' | 'diff' | 'decisions' | 'reminder'
  runIds: string[]
  decisionId?: string
} {
  if (!isRecord(input)) throw new Error('Notification payload is invalid')
  const { title, body, runIds } = input
  const destination = input.destination ?? 'diff'
  const decisionId = input.decisionId
  if (
    typeof title !== 'string' || !title.trim() || title.length > 200 ||
    typeof body !== 'string' || !body.trim() || body.length > 2_000 ||
    (destination !== 'ask' && destination !== 'diff' && destination !== 'decisions' && destination !== 'reminder') ||
    // An answer to a question belongs to no run, so only a change, a decision or a reminder must name one.
    !Array.isArray(runIds) || (runIds.length === 0 && destination !== 'ask') || runIds.length > 128 ||
    runIds.some((runId) =>
      typeof runId !== 'string' || !runId || runId.length > 256 || runId.includes('\0')) ||
    new Set(runIds).size !== runIds.length ||
    destination === 'decisions' && (typeof decisionId !== 'string' || !decisionId || decisionId.length > 256 || decisionId.includes('\0')) ||
    destination !== 'decisions' && decisionId !== undefined
  ) {
    throw new Error('Notification payload is invalid')
  }
  return {
    title,
    body,
    destination,
    runIds: [...runIds],
    ...(typeof decisionId === 'string' ? { decisionId } : {}),
  }
}

export function parseWindowTitle(input: unknown): string {
  if (
    typeof input !== 'string' ||
    !input.trim() ||
    input.length > 512 ||
    /[\0\r\n]/u.test(input)
  ) {
    throw new Error('Window title is invalid')
  }
  return input
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
