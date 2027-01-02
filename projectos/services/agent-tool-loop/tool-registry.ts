import type { ModelToolDefinition } from "../../contracts/model-gateway.js";
import { slimToolParametersForModel } from "./coding-discipline/slim-schemas.js";
import { validateToolCallArguments } from "./tool-schema-validate.js";
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolExecutionOutput,
} from "./types.js";

export class AgentToolRegistry {
  private readonly tools = new Map<string, AgentToolDefinition>();

  register(tool: AgentToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  registerAll(tools: readonly AgentToolDefinition[]): void {
    for (const tool of tools) this.register(tool);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): AgentToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): AgentToolDefinition[] {
    return [...this.tools.values()];
  }

  toModelTools(): ModelToolDefinition[] {
    return this.list().map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.name,
        description: tool.description,
        // V6-3: drop nested param descriptions — names/types/enums carry the
        // signal and cut per-turn tool schema tokens substantially.
        parameters: slimToolParametersForModel(tool.parameters),
      },
    }));
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
    ctx: AgentToolExecutionContext,
  ): Promise<AgentToolExecutionOutput> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        content: `Unknown tool '${name}'`,
        ok: false,
        isError: true,
      };
    }
    // X8-A: pre-execution schema validation with structured self-repair hint.
    // Do not run the tool body for empty `{}` / missing required fields.
    const schema = validateToolCallArguments({
      toolName: tool.name,
      parameters: tool.parameters,
      args,
    });
    if (!schema.ok) {
      return {
        content: schema.content,
        ok: false,
        isError: true,
        data: {
          schemaValidationError: true,
          missingFields: schema.issues.map((i) => i.field),
          issues: schema.issues,
          example: schema.example,
        },
      };
    }
    return tool.execute(args, ctx);
  }

  isReadOnly(name: string): boolean {
    return this.tools.get(name)?.readOnly === true;
  }
}

export function mergeToolDefinitions(
  builtins: readonly AgentToolDefinition[],
  overrides: readonly AgentToolDefinition[] = [],
): AgentToolDefinition[] {
  const map = new Map<string, AgentToolDefinition>();
  for (const tool of builtins) map.set(tool.name, tool);
  for (const tool of overrides) map.set(tool.name, tool);
  return [...map.values()];
}
