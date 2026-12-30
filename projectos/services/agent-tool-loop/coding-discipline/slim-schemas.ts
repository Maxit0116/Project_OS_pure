/**
 * Strip nested JSON-Schema `description` fields from tool parameter objects
 * before they are sent to the model. Top-level tool descriptions stay; param
 * names + types + enums carry the signal. Cuts per-turn tool payload ~25–40%.
 */

export function stripJsonSchemaDescriptions(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripJsonSchemaDescriptions(item));
  }
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(record)) {
    if (key === "description") continue;
    out[key] = stripJsonSchemaDescriptions(nested);
  }
  return out;
}

/**
 * Slim a tool parameters object for the model-facing schema.
 */
export function slimToolParametersForModel(
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  return stripJsonSchemaDescriptions(parameters) as Record<string, unknown>;
}
