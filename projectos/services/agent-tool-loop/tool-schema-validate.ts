/**
 * X8-A — Pre-execution tool-call schema validation + self-repair hints.
 *
 * Catches empty `{}` / missing required fields (e.g. `bash.command`) before
 * the tool body runs, and returns a concise structured repair hint with a
 * minimal valid JSON example so the model can recover without spinning.
 */

export const SCHEMA_VALIDATION_ERROR_MARKER = "[SCHEMA_VALIDATION_ERROR]";

export interface ToolSchemaValidationIssue {
  /** Dot-path of the missing / empty required field (e.g. `command`). */
  field: string;
  reason: "missing" | "empty_string" | "wrong_type";
  expectedType?: string;
}

export interface ToolSchemaValidationFailure {
  ok: false;
  toolName: string;
  issues: ToolSchemaValidationIssue[];
  /** Concise structured hint for the model transcript. */
  content: string;
  /** Minimal valid args example (JSON-serializable). */
  example: Record<string, unknown>;
}

export interface ToolSchemaValidationSuccess {
  ok: true;
}

export type ToolSchemaValidationResult =
  | ToolSchemaValidationSuccess
  | ToolSchemaValidationFailure;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function schemaTypeOf(schema: Record<string, unknown> | null): string | undefined {
  if (!schema) return undefined;
  const t = schema.type;
  if (typeof t === "string") return t;
  if (Array.isArray(t) && typeof t[0] === "string") return t[0];
  return undefined;
}

function propertySchema(
  parameters: Record<string, unknown>,
  field: string,
): Record<string, unknown> | null {
  const props = asRecord(parameters.properties);
  if (!props) return null;
  return asRecord(props[field]);
}

/**
 * Build a minimal valid example from a tool's JSON-schema-ish parameters.
 * Prefers realistic coding-agent defaults for common tools.
 */
export function buildMinimalValidArgsExample(
  toolName: string,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  const lower = toolName.toLowerCase();
  if (lower === "bash" || lower === "run_shell" || lower === "shell") {
    return { command: "node --test" };
  }
  if (lower === "read_file") {
    return { path: "src/index.ts" };
  }
  if (lower === "write_file") {
    return { path: "src/index.ts", contents: "// TODO\n" };
  }
  if (lower === "edit_file" || lower === "edit_patch") {
    return {
      path: "src/index.ts",
      oldText: "old",
      newText: "new",
    };
  }
  if (lower === "grep_search" || lower === "grep_workspace") {
    return { pattern: "TODO" };
  }
  if (lower === "glob_files") {
    return { pattern: "**/*.ts" };
  }
  if (lower === "list_dir") {
    return { path: "." };
  }

  const example: Record<string, unknown> = {};
  const required = Array.isArray(parameters.required)
    ? parameters.required.filter((r): r is string => typeof r === "string")
    : [];
  for (const field of required) {
    const prop = propertySchema(parameters, field);
    const type = schemaTypeOf(prop) ?? "string";
    switch (type) {
      case "string":
        example[field] = field === "command" ? "node --test" : `<${field}>`;
        break;
      case "integer":
      case "number":
        example[field] = 1;
        break;
      case "boolean":
        example[field] = true;
        break;
      case "array":
        example[field] = [];
        break;
      case "object":
        example[field] = {};
        break;
      default:
        example[field] = `<${field}>`;
    }
  }
  return example;
}

/**
 * Validate tool args against a lightweight subset of JSON Schema:
 * required fields present, required strings non-empty, basic type checks.
 */
export function validateToolCallArguments(input: {
  toolName: string;
  parameters: Record<string, unknown>;
  args: Record<string, unknown> | null | undefined;
}): ToolSchemaValidationResult {
  const args = input.args ?? {};
  const required = Array.isArray(input.parameters.required)
    ? input.parameters.required.filter((r): r is string => typeof r === "string")
    : [];
  const issues: ToolSchemaValidationIssue[] = [];

  for (const field of required) {
    const prop = propertySchema(input.parameters, field);
    const expectedType = schemaTypeOf(prop);
    if (!(field in args) || args[field] === undefined || args[field] === null) {
      issues.push({
        field,
        reason: "missing",
        ...(expectedType ? { expectedType } : {}),
      });
      continue;
    }
    const value = args[field];
    if (expectedType === "string") {
      if (typeof value !== "string") {
        issues.push({
          field,
          reason: "wrong_type",
          expectedType: "string",
        });
      } else if (value.trim() === "") {
        issues.push({
          field,
          reason: "empty_string",
          expectedType: "string",
        });
      }
      continue;
    }
    if (expectedType === "integer" || expectedType === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        issues.push({
          field,
          reason: "wrong_type",
          expectedType,
        });
      }
      continue;
    }
    if (expectedType === "boolean" && typeof value !== "boolean") {
      issues.push({
        field,
        reason: "wrong_type",
        expectedType: "boolean",
      });
      continue;
    }
    if (expectedType === "array" && !Array.isArray(value)) {
      issues.push({
        field,
        reason: "wrong_type",
        expectedType: "array",
      });
      continue;
    }
    if (
      expectedType === "object" &&
      (typeof value !== "object" || value === null || Array.isArray(value))
    ) {
      issues.push({
        field,
        reason: "wrong_type",
        expectedType: "object",
      });
    }
  }

  if (issues.length === 0) return { ok: true };

  const example = buildMinimalValidArgsExample(input.toolName, input.parameters);
  const content = formatSchemaSelfRepairHint({
    toolName: input.toolName,
    issues,
    example,
  });
  return {
    ok: false,
    toolName: input.toolName,
    issues,
    content,
    example,
  };
}

export function formatSchemaSelfRepairHint(input: {
  toolName: string;
  issues: readonly ToolSchemaValidationIssue[];
  example: Record<string, unknown>;
}): string {
  const missing = input.issues.map((issue) => {
    if (issue.reason === "missing") {
      return `missing required field \`${issue.field}\``;
    }
    if (issue.reason === "empty_string") {
      return `required field \`${issue.field}\` is an empty string`;
    }
    return `field \`${issue.field}\` has wrong type (expected ${issue.expectedType ?? "value"})`;
  });
  const fields = input.issues.map((i) => i.field).join(", ");
  return (
    `${SCHEMA_VALIDATION_ERROR_MARKER} Tool \`${input.toolName}\` args failed pre-execution schema validation.\n` +
    `Issues: ${missing.join("; ")}.\n` +
    `Missing/invalid field(s): ${fields}.\n` +
    `Self-repair: retry the same tool with valid JSON args. Minimal valid example:\n` +
    `${JSON.stringify(input.example)}\n` +
    `Do not emit empty \`{}\` tool arguments.`
  );
}

/** True when a tool result content/data marks a pre-execution schema failure. */
export function isSchemaValidationToolFailure(input: {
  content?: string;
  data?: Record<string, unknown> | null;
}): boolean {
  if (input.data?.schemaValidationError === true) return true;
  const content = input.content ?? "";
  return content.includes(SCHEMA_VALIDATION_ERROR_MARKER);
}
