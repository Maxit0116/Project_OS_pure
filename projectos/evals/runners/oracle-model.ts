/**
 * Deterministic oracle {@link AgentToolLoopModel} for Path A eval wiring.
 *
 * Applies the task's `expected/` overlay via real `write_file` tool calls inside
 * `runAgentToolLoop` — proves the engine + policy path without a live LLM.
 * (V7-1 golden profile: write_file is a first-class primitive.)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallRequest,
  AgentToolLoopModel,
} from "../../services/agent-tool-loop/index.js";
import {
  expectedDirFor,
  listFilesRecursive,
} from "../fixtures.js";
import type { EvalTaskDefinition } from "../types.js";

function expectedIdOf(task: EvalTaskDefinition): string {
  return task.expectedId ?? task.id;
}

function firstExistingWorkspaceFile(workspaceDir: string): string | undefined {
  const stack = [workspaceDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name === ".git" || name === ".projectos" || name === "node_modules") {
        continue;
      }
      const abs = join(dir, name);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (st.isFile()) {
        return abs.slice(workspaceDir.length + 1).split("\\").join("/");
      }
    }
  }
  return undefined;
}

/**
 * Build a scripted model that reads an existing workspace file (when needed),
 * then writes every expected overlay file through `write_file`, then stops.
 */
export function createOracleToolLoopModel(
  task: EvalTaskDefinition,
  workspaceDir?: string,
): AgentToolLoopModel {
  const expectedId = expectedIdOf(task);
  const expectedRoot = expectedDirFor(expectedId);
  const files = listFilesRecursive(expectedRoot);
  let issued = false;

  return {
    async completeTurn(
      _request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      if (issued) {
        return {
          output: `Oracle finished applying ${files.length} expected file(s) for ${task.id}.`,
          finishReason: "stop",
          usage: { inputTokens: 8, outputTokens: 16 },
        };
      }
      issued = true;
      const toolCalls: AgentToolCallRequest[] = [];
      let seq = 0;

      // Satisfy requiredTools: read_file with a real existing path when possible.
      const needsRead = (task.grading.requiredTools ?? []).includes("read_file");
      if (needsRead && workspaceDir) {
        const existingExpected = files.find((rel) =>
          existsSync(join(workspaceDir, rel)),
        );
        const readPath =
          existingExpected ?? firstExistingWorkspaceFile(workspaceDir);
        if (readPath) {
          seq += 1;
          toolCalls.push({
            id: `oracle_r_${seq}`,
            name: "read_file",
            arguments: { path: readPath },
          });
        }
      }

      for (const rel of files) {
        seq += 1;
        const contents = readFileSync(join(expectedRoot, rel), "utf8");
        toolCalls.push({
          id: `oracle_w_${seq}`,
          name: "write_file",
          arguments: {
            path: rel,
            contents,
          },
        });
      }

      return {
        output: `Oracle applying expected overlay for ${task.id} (${files.length} file(s)).`,
        toolCalls,
        finishReason: "tool_calls",
        usage: { inputTokens: 24, outputTokens: 48 },
      };
    },
  };
}
