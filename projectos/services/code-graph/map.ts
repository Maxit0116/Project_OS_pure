import type { CodeSymbolKind } from "../../contracts/code-intelligence.js";
import type { CodeGraphEdgeProvenance } from "../../contracts/code-graph.js";
import { graphSymbolId as hashGraphSymbolId, sha256Hex } from "./hash.js";

export interface GraphNodeRecord {
  id: string;
  kind: string;
  name: string;
  qualifiedName?: string;
  filePath: string;
  startLine: number;
  endLine?: number;
  signature?: string;
  isExported?: boolean;
}

const KIND_MAP: Record<string, CodeSymbolKind | undefined> = {
  function: "function",
  method: "function",
  class: "class",
  struct: "class",
  interface: "interface",
  protocol: "interface",
  trait: "interface",
  type_alias: "type",
  union: "type",
  enum: "enum",
  constant: "const",
  variable: "const",
};

export function mapGraphKind(kind: string): CodeSymbolKind | null {
  return KIND_MAP[kind] ?? null;
}

export function mapProvenance(value: unknown): CodeGraphEdgeProvenance {
  if (value === "scip" || value === "heuristic" || value === "tree-sitter") return value;
  return "tree-sitter";
}

export function graphSymbolId(
  path: string,
  kind: CodeSymbolKind,
  name: string,
  startLine: number,
): string {
  return hashGraphSymbolId(path, kind, name, startLine);
}

export function contentLooksLikeSymbol(text: string, name: string, startLine: number): boolean {
  const lines = text.split(/\r?\n/u);
  const line = lines[startLine - 1];
  if (line && line.includes(name)) return true;
  const window = lines.slice(Math.max(0, startLine - 2), startLine + 1).join("\n");
  return window.includes(name);
}

export function hashId(parts: readonly string[]): string {
  return sha256Hex(parts.join("\0"));
}
