/**
 * Apply unique, non-overlapping search/replace edits to a full file snapshot.
 * Offsets are resolved against the original text, then applied back-to-front so
 * earlier replacements cannot shift later matches (critical for distant regions
 * in one large file).
 */

export type ExactEditFailure =
  | "search_absent"
  | "search_ambiguous"
  | "overlapping_edits"
  | "no_effect"
  | "output_too_large";

export class ExactEditError extends Error {
  constructor(readonly category: ExactEditFailure) {
    super(category);
    this.name = "ExactEditError";
  }
}

export interface ExactEdit {
  search: string;
  replace: string;
}

export function materializeExactEdits(
  original: string,
  edits: readonly ExactEdit[],
  resultByteLimit: number,
  replacementByteLimit = resultByteLimit,
): string {
  const replacementBytes = edits.reduce(
    (total, edit) => total + new TextEncoder().encode(edit.replace).byteLength,
    0,
  );
  if (replacementBytes > replacementByteLimit) {
    throw new ExactEditError("output_too_large");
  }
  const spans = edits.map((edit) => {
    const start = original.indexOf(edit.search);
    if (start < 0) {
      throw new ExactEditError("search_absent");
    }
    if (original.indexOf(edit.search, start + 1) >= 0) {
      throw new ExactEditError("search_ambiguous");
    }
    return { ...edit, start, end: start + edit.search.length };
  }).sort((left, right) => left.start - right.start);

  for (let index = 1; index < spans.length; index += 1) {
    if (spans[index]!.start < spans[index - 1]!.end) {
      throw new ExactEditError("overlapping_edits");
    }
  }

  let result = original;
  for (const span of [...spans].sort((left, right) => right.start - left.start)) {
    result = `${result.slice(0, span.start)}${span.replace}${result.slice(span.end)}`;
  }
  if (result === original) {
    throw new ExactEditError("no_effect");
  }
  if (new TextEncoder().encode(result).byteLength > resultByteLimit) {
    throw new ExactEditError("output_too_large");
  }
  return result;
}
