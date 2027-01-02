import { z } from "zod";

import { CodeSymbolKindSchema } from "./code-intelligence.js";

/** Read-only CodeGraph status. Never a write grant. */
export const CODE_GRAPH_ENGINE_VERSION = "1.6.7" as const;

export const CodeGraphBackendSchema = z.enum(["codegraph", "legacy"]);

export const CodeGraphIndexStateSchema = z.enum([
  "indexing",
  "complete",
  "partial",
  "failed",
  "absent",
]);

export const CodeGraphEdgeProvenanceSchema = z.enum([
  "tree-sitter",
  "scip",
  "heuristic",
]);

export const CodeGraphOmissionSchema = z
  .object({
    path: z.string().min(1).max(1_024),
    reason: z.string().min(1).max(64),
  })
  .strict();

export const CodeGraphStatusSchema = z
  .object({
    available: z.boolean(),
    enabled: z.boolean(),
    backend: CodeGraphBackendSchema,
    indexState: CodeGraphIndexStateSchema,
    pendingPaths: z.array(z.string().min(1).max(1_024)).max(20_000),
    engineVersion: z.string().min(1).max(64).nullable(),
    extractionVersion: z.number().int().nonnegative().nullable(),
    rebuildRecommended: z.boolean(),
    fileCount: z.number().int().nonnegative(),
    symbolCount: z.number().int().nonnegative(),
    edgeCount: z.number().int().nonnegative(),
    failureReason: z.string().max(2_000).nullable(),
    omissions: z.array(CodeGraphOmissionSchema).max(20_000),
  })
  .strict();

export const CodeGraphSymbolFactSchema = z
  .object({
    id: z.string().min(1).max(128),
    kind: CodeSymbolKindSchema,
    name: z.string().min(1).max(512),
    path: z.string().min(1).max(1_024),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive().optional(),
    exported: z.boolean(),
    qualifiedName: z.string().min(1).max(1_024).optional(),
    graphNodeId: z.string().min(1).max(256).optional(),
    signature: z.string().max(2_000).optional(),
    contentHash: z.string().regex(/^[a-f0-9]{24}$/u),
    nodeIds: z.array(z.string().min(1)).max(64),
  })
  .strict();

export const CodeGraphCallSchema = z
  .object({
    fromPath: z.string().min(1).max(1_024),
    fromName: z.string().min(1).max(512),
    fromLine: z.number().int().positive(),
    toPath: z.string().min(1).max(1_024),
    toName: z.string().min(1).max(512),
    toLine: z.number().int().positive(),
    edgeKind: z.string().min(1).max(64),
    provenance: CodeGraphEdgeProvenanceSchema,
    nodeIds: z.array(z.string().min(1)).max(64),
  })
  .strict();

export const CodeGraphFileFactsSchema = z
  .object({
    path: z.string().min(1).max(1_024),
    status: CodeGraphStatusSchema,
    stale: z.boolean(),
    symbols: z.array(CodeGraphSymbolFactSchema).max(5_000),
    callers: z.array(CodeGraphCallSchema).max(2_000),
    callees: z.array(CodeGraphCallSchema).max(2_000),
    omissions: z.array(CodeGraphOmissionSchema).max(2_000),
    /** Import cycles that include this file. Read-only Debug evidence, never a failure. */
    cycles: z.array(z.array(z.string().min(1).max(1_024)).min(2).max(32)).max(20).optional(),
  })
  .strict();

export type CodeGraphBackend = z.infer<typeof CodeGraphBackendSchema>;
export type CodeGraphIndexState = z.infer<typeof CodeGraphIndexStateSchema>;
export type CodeGraphEdgeProvenance = z.infer<typeof CodeGraphEdgeProvenanceSchema>;
export type CodeGraphOmission = z.infer<typeof CodeGraphOmissionSchema>;
export type CodeGraphStatus = z.infer<typeof CodeGraphStatusSchema>;
export type CodeGraphSymbolFact = z.infer<typeof CodeGraphSymbolFactSchema>;
export type CodeGraphCall = z.infer<typeof CodeGraphCallSchema>;
export type CodeGraphFileFacts = z.infer<typeof CodeGraphFileFactsSchema>;

export function emptyCodeGraphStatus(
  reason: string | null = null,
): CodeGraphStatus {
  return {
    available: false,
    enabled: true,
    backend: "legacy",
    indexState: "absent",
    pendingPaths: [],
    engineVersion: null,
    extractionVersion: null,
    rebuildRecommended: false,
    fileCount: 0,
    symbolCount: 0,
    edgeCount: 0,
    failureReason: reason,
    omissions: [],
  };
}
