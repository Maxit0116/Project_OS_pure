import { z } from "zod";

import { AskMcpToolCallSchema } from "./agent-conversation.js";

/** Canonical MCP server id collaborators should use for DeskDive. */
export const DESKDIVE_MCP_SERVER_ID = "deskdive";

export const DesktopComputerUseRequestSchema = z
  .object({
    projectId: z.string().min(1),
    /** Natural-language desktop goal from Pure Voice (or Chat). */
    goal: z.string().trim().min(1).max(8_000),
    /**
     * MCP server id for DeskDive. Defaults to {@link DESKDIVE_MCP_SERVER_ID}.
     */
    mcpServerId: z.string().min(1).max(128).optional(),
  })
  .strict();

export const DesktopComputerUseProgressSchema = z
  .object({
    projectId: z.string().min(1),
    active: z.boolean(),
    phase: z.enum(["idle", "starting", "running", "stopping", "done", "failed"]),
    toolCallCount: z.number().int().nonnegative(),
    lastToolName: z.string().max(256).optional(),
    lastStatus: z.enum(["completed", "failed", "rejected"]).optional(),
    message: z.string().max(2_048).optional(),
    updatedAt: z.string().min(1),
  })
  .strict();

export const DesktopComputerUseResultSchema = z
  .object({
    projectId: z.string().min(1),
    summary: z.string().min(1),
    status: z.enum(["completed", "failed", "cancelled"]),
    mcpServerId: z.string().min(1),
    modelProfileId: z.string().min(1),
    mcpToolCalls: z.array(AskMcpToolCallSchema).max(128).optional(),
    error: z.string().max(4_096).optional(),
    createdAt: z.string().min(1),
  })
  .strict();

export type DesktopComputerUseRequest = z.infer<
  typeof DesktopComputerUseRequestSchema
>;
export type DesktopComputerUseProgress = z.infer<
  typeof DesktopComputerUseProgressSchema
>;
export type DesktopComputerUseResult = z.infer<
  typeof DesktopComputerUseResultSchema
>;

/** Higher than Ask defaults — multi-step GUI loops need headroom. */
export const DESKTOP_CU_MAX_ITERATIONS = 24;
export const DESKTOP_CU_MAX_TOOL_CALLS = 64;
export const DESKTOP_CU_MAX_DURATION_MS = 300_000;
