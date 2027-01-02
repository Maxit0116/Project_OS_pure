import { describe, expect, it, vi } from "vitest";

import { NdjsonStreamParser } from "./ndjson.js";

describe("NdjsonStreamParser", () => {
  it("parses complete lines and keeps a partial trailing chunk", () => {
    const parser = new NdjsonStreamParser();
    expect(parser.push('{"a":1}\n{"b":')).toEqual([{ a: 1 }]);
    expect(parser.pending()).toBe('{"b":');
    expect(parser.push('2}\n')).toEqual([{ b: 2 }]);
    expect(parser.pending()).toBe("");
  });

  it("skips blank lines and reports malformed complete lines", () => {
    const issues: Array<{ line: string; error: string }> = [];
    const parser = new NdjsonStreamParser();
    const parsed = parser.push('{"ok":true}\n\n{bad\n{"c":3}\n', (issue) => issues.push(issue));
    expect(parsed).toEqual([{ ok: true }, { c: 3 }]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.line).toBe("{bad");
  });

  it("flushes a trailing line without a final newline", () => {
    const parser = new NdjsonStreamParser();
    expect(parser.push('{"x":1}')).toEqual([]);
    expect(parser.flush()).toEqual([{ x: 1 }]);
    expect(parser.pending()).toBe("");
  });

  it("ignores malformed flush lines when no issue handler is set", () => {
    const parser = new NdjsonStreamParser();
    parser.push("{nope");
    expect(parser.flush()).toEqual([]);
  });

  it("invokes the issue handler on flush for a bad trailing line", () => {
    const onIssue = vi.fn();
    const parser = new NdjsonStreamParser();
    parser.push("{nope");
    expect(parser.flush(onIssue)).toEqual([]);
    expect(onIssue).toHaveBeenCalledOnce();
  });
});
