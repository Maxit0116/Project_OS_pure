export { isCodeGraphDirectoryName, pathHasCodeGraphComponent } from "./ignore.js";
export {
  getCodeGraphSessionStatus,
  queryCodeGraph,
  rebuildCodeGraphWorkspace,
  setCodeGraphWorkspaceEnabled,
  shouldAutoStartCodeGraph,
  startCodeGraphWorkspace,
  stopAllCodeGraphWorkspaces,
  stopCodeGraphWorkspace,
  hookCodeGraphProcessExit,
} from "./lifecycle.js";
export {
  graphCallersForFile,
  graphContextMarkdown,
  graphFileFacts,
  graphScanEvidence,
  graphImpactOverlay,
  graphLookupSymbols,
  graphSuggestedTests,
  graphSymbolsInFile,
  installCodeGraphTestBackend,
} from "./adapter.js";
