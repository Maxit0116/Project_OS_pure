/**
 * Shared citation formatting for retrieval fences (Mirabase-style path@version).
 * Advisory only — never write authorization.
 */

export function shortContentRevision(revision: string): string {
  const trimmed = revision.trim();
  if (!trimmed) return "unknown";
  if (trimmed.startsWith("sha256:") && trimmed.length >= 15) {
    return trimmed.slice(0, 15);
  }
  return trimmed.length > 24 ? `${trimmed.slice(0, 24)}…` : trimmed;
}

export function formatCitationRef(pathOrLabel: string, revision: string): string {
  const path = pathOrLabel.trim() || "unknown";
  return `${path}@${shortContentRevision(revision)}`;
}

export function formatCitationBlock(input: {
  index: number;
  corpus: string;
  path?: string;
  label: string;
  sourceRevision: string;
  quote: string;
}): string {
  const ref = formatCitationRef(input.path?.trim() || input.label, input.sourceRevision);
  const quote = input.quote.replaceAll("```", "'''");
  return [
    `[${input.index}] ${ref} (${input.corpus})`,
    "```",
    quote,
    "```",
  ].join("\n");
}
