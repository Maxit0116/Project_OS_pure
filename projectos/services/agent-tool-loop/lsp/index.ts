export {
  TypeScriptSymbolBridge,
  createTypeScriptSymbolBridge,
} from "./typescript-symbol-bridge.js";
export type {
  SymbolLocation,
  DefinitionResult,
  ReferenceResult,
  TypeInfoResult,
  BridgeDiagnostic,
  TypeScriptSymbolBridgeOptions,
} from "./typescript-symbol-bridge.js";

export {
  lspDefinitionTool,
  lspReferencesTool,
  lspTypeInfoTool,
  getBridgeDiagnostics,
  getOrCreateTypeScriptBridge,
  disposeTypeScriptBridge,
  clearTypeScriptBridgeCache,
  MAX_REFERENCES,
  MAX_DIAGNOSTICS,
  MAX_OUTPUT_CHARS,
} from "./lsp-tools.js";
