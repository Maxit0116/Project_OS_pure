/**
 * Incremental NDJSON / JSONL parser for CLI stdout streams.
 * Handles partial chunks across `data` events and skips malformed lines.
 */

export type NdjsonParseIssue = {
  line: string;
  error: string;
};

export class NdjsonStreamParser {
  private buffer = "";

  /**
   * Push a utf-8 chunk. Returns successfully parsed objects for complete lines.
   * Incomplete trailing data stays buffered. Malformed complete lines are
   * reported via `onIssue` (when provided) and otherwise dropped.
   */
  push(
    chunk: string,
    onIssue?: (issue: NdjsonParseIssue) => void,
  ): unknown[] {
    if (!chunk) return [];
    this.buffer += chunk;
    return this.drain(false, onIssue);
  }

  /** Parse any trailing buffered line after the stream ends. */
  flush(onIssue?: (issue: NdjsonParseIssue) => void): unknown[] {
    return this.drain(true, onIssue);
  }

  /** Bytes still waiting for a newline. */
  pending(): string {
    return this.buffer;
  }

  private drain(
    includeTrailing: boolean,
    onIssue?: (issue: NdjsonParseIssue) => void,
  ): unknown[] {
    const parts = this.buffer.split("\n");
    if (!includeTrailing) {
      this.buffer = parts.pop() ?? "";
    } else {
      this.buffer = "";
    }
    const out: unknown[] = [];
    for (const raw of parts) {
      const line = raw.trim();
      if (!line) continue;
      try {
        out.push(JSON.parse(line) as unknown);
      } catch (error) {
        onIssue?.({
          line,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return out;
  }
}
