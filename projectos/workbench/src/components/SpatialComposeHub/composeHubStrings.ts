export interface ComposeHubStrings {
  expand: string
  collapse: string
  repo: string
  repoEmpty: string
  repoDirty: string
  repoClean: string
  repoLocate: string
  repoLocateSearch: string
  repoLocateRoot: string
  repoLocateLoading: string
  repoLocateEmpty: string
  repoLocateError: string
  repoCurrent: string
  repoOpenGithub: string
  repoOpenGraph: string
  repoFetch: string
  repoPull: string
  repoPush: string
  repoCheckout: string
  repoCheckoutPending: string
  repoNewBranch: string
  repoNewBranchPlaceholder: string
  repoCreateBranch: string
  repoCreatePr: string
  repoViewPr: string
  repoPrTitlePlaceholder: string
  repoAskAgent: string
  repoAskAgentStarted: string
  repoConnectGithub: string
  repoDirtyBlocked: string
  repoOpFailed: string
  repoCancel: string
  repoLocateCheckoutHint: string
  referencesTabRepoHint: string
  folders: string
  foldersEmpty: string
  foldersAdd: string
  scope: string
  scopeEmpty: string
  scopeAdd: string
  scopeModeFolders: string
  scopeModeMap: string
  scopeMapTitle: string
  scopeMapEmpty: string
  scopeMapLoading: string
  scopeMapWeak: string
  scopeMapDrill: string
  scopeMapDone: string
  scopeMapHint: string
  scopeMapSelected: string
  scopeMapLevelContext: string
  scopeMapLevelContainer: string
  scopeMapLevelComponent: string
  scopeMapLevelCode: string
  mcp: string
  mcpEmpty: string
  mcpLibraryEmpty: string
  mcpAdd: string
  mcpOpenSettings: string
  mcpOpenMarketplace: string
  mcpEnabled: string
  mcpDisabled: string
  mcpPolicyHint: string
  skills: string
  skillsEmpty: string
  skillsLibraryEmpty: string
  skillsAdd: string
  skillsOpenMarketplace: string
  assets: string
  assetsEmpty: string
  assetsLibraryEmpty: string
  assetsAdd: string
  assetsOpenMarketplace: string
  references: string
  referencesEmpty: string
  referencesAdd: string
  referencesAddUrl: string
  referencesAddUrlPlaceholder: string
  referencesAddFile: string
  referencesAddFiles: string
  referencesAddPanel: string
  referencesClosePanel: string
  referencesPicking: string
  referencesTabFiles: string
  referencesTabMedia: string
  referencesTabLinks: string
  referencesTabRepo: string
  referencesTypeAll: string
  referencesFolderAll: string
  referencesFolderUnfiled: string
  referencesFolderNew: string
  referencesFolderPlaceholder: string
  referencesFolderEmpty: string
  referencesLibraryEmpty: string
  referencesGithub: string
  referencesUrl: string
  referencesVideo: string
  referencesAudio: string
  referencesImage: string
  referencesFile: string
  research: string
  researchEmpty: string
  researchToggle: string
  subagent: string
  subagentAdd: string
  subagentName: string
  subagentBrief: string
  subagentEnabled: string
  subagentRemove: string
  statusReady: string
  statusQueued: string
  statusRunning: string
  statusDone: string
  statusError: string
}

export const COMPOSE_HUB_STRINGS_EN: ComposeHubStrings = {
  expand: 'Show compose hub',
  collapse: 'Hide compose hub',
  repo: 'GitHub',
  repoEmpty: 'No project',
  repoDirty: 'Dirty',
  repoClean: 'Clean',
  repoLocate: 'Locate branch',
  repoLocateSearch: 'Search branches',
  repoLocateRoot: 'Branches',
  repoLocateLoading: 'Loading branches…',
  repoLocateEmpty: 'No branches found',
  repoLocateError: 'Could not list branches',
  repoCurrent: 'current',
  repoOpenGithub: 'Open on GitHub',
  repoOpenGraph: 'Open GitHub Graph',
  repoFetch: 'Fetch',
  repoPull: 'Pull',
  repoPush: 'Push',
  repoCheckout: 'Checkout',
  repoCheckoutPending: 'Checkout {branch}?',
  repoNewBranch: 'New branch',
  repoNewBranchPlaceholder: 'feature/…',
  repoCreateBranch: 'Create',
  repoCreatePr: 'Create PR',
  repoViewPr: 'View PR',
  repoPrTitlePlaceholder: 'PR title',
  repoAskAgent: 'Ask Agent',
  repoAskAgentStarted: 'Agent is cleaning the working tree…',
  repoConnectGithub: 'Connect GitHub',
  repoDirtyBlocked: 'Working tree is dirty — commit or stash before continuing.',
  repoOpFailed: '{detail}',
  repoCancel: 'Cancel',
  repoLocateCheckoutHint: 'Select a branch, then Checkout on the GitHub card',
  referencesTabRepoHint: 'Reference repos for the agent (not your working checkout)',
  folders: 'Folders',
  foldersEmpty: 'No folders',
  foldersAdd: 'Add folder path',
  scope: 'Scope',
  scopeEmpty: 'Whole repo',
  scopeAdd: 'Add scope',
  scopeModeFolders: 'Folders',
  scopeModeMap: 'Map',
  scopeMapTitle: 'Pick architecture scope',
  scopeMapEmpty: 'No nodes at this level',
  scopeMapLoading: 'Loading map…',
  scopeMapWeak: 'No linked files',
  scopeMapDrill: 'Enter',
  scopeMapDone: 'Done',
  scopeMapHint: 'Click to select · Double-click to enter',
  scopeMapSelected: '{count} selected',
  scopeMapLevelContext: 'Context',
  scopeMapLevelContainer: 'Container',
  scopeMapLevelComponent: 'Component',
  scopeMapLevelCode: 'Code',
  mcp: 'MCP',
  mcpEmpty: 'No MCP loaded',
  mcpLibraryEmpty: 'Library empty — install from Marketplace',
  mcpAdd: 'Load MCP from library',
  mcpOpenSettings: 'Open Settings',
  mcpOpenMarketplace: 'Open Marketplace',
  mcpEnabled: 'On',
  mcpDisabled: 'Off',
  mcpPolicyHint: 'Allow mcp:server:* in permissions',
  skills: 'Skills',
  skillsEmpty: 'No skills loaded',
  skillsLibraryEmpty: 'Library empty — install from Marketplace',
  skillsAdd: 'Load skill from library',
  skillsOpenMarketplace: 'Open Marketplace',
  assets: 'Assets',
  assetsEmpty: 'No asset kits equipped',
  assetsLibraryEmpty: 'Library empty — install from Marketplace',
  assetsAdd: 'Equip asset kit',
  assetsOpenMarketplace: 'Open Marketplace',
  references: 'References',
  referencesEmpty: 'No references',
  referencesAdd: 'Add',
  referencesAddUrl: 'Add URL / GitHub',
  referencesAddUrlPlaceholder: 'https://… or owner/repo',
  referencesAddFile: 'Workspace files',
  referencesAddFiles: 'Add Files',
  referencesAddPanel: 'References',
  referencesClosePanel: 'Close',
  referencesPicking: 'Opening Finder…',
  referencesTabFiles: 'Files',
  referencesTabMedia: 'Media',
  referencesTabLinks: 'Links',
  referencesTabRepo: 'Repo refs',
  referencesTypeAll: 'All',
  referencesFolderAll: 'All',
  referencesFolderUnfiled: 'Unfiled',
  referencesFolderNew: 'New folder',
  referencesFolderPlaceholder: 'Folder name',
  referencesFolderEmpty: 'Nothing in this folder',
  referencesLibraryEmpty: 'No items in this category yet',
  referencesGithub: 'GitHub',
  referencesUrl: 'Website',
  referencesVideo: 'Video',
  referencesAudio: 'Audio',
  referencesImage: 'Image',
  referencesFile: 'File',
  research: 'Research',
  researchEmpty: 'Research is off',
  researchToggle: 'Research',
  subagent: 'Subagent',
  subagentAdd: 'Add subagent',
  subagentName: 'Name',
  subagentBrief: 'Brief',
  subagentEnabled: 'Enabled',
  subagentRemove: 'Remove',
  statusReady: 'Ready',
  statusQueued: 'Queued',
  statusRunning: 'Running',
  statusDone: 'Done',
  statusError: 'Error',
}
