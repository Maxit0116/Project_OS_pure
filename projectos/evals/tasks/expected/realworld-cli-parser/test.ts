import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CliError, parseArgv, tokenize } from "./src/index.ts";

describe("CLI parser refactor", () => {
  it("tokenizes --flag=value without retaining '='", () => {
    assert.deepEqual(tokenize(["--target=es2020", "src"]), [
      { kind: "flag", name: "target", value: "es2020" },
      { kind: "arg", value: "src" },
    ]);
  });

  it("parses build with required --target", () => {
    const parsed = parseArgv(["build", "-t", "node", "--verbose", "pkg/"]);
    assert.equal(parsed.command, "build");
    assert.equal(parsed.flags.target, "node");
    assert.equal(parsed.flags.verbose, true);
    assert.deepEqual(parsed.args, ["pkg/"]);
  });

  it("rejects missing required flags", () => {
    assert.throws(() => parseArgv(["build"]), CliError);
  });

  it("boolean flags do not consume the next positional", () => {
    const parsed = parseArgv(["test", "--watch", "unit"]);
    assert.equal(parsed.flags.watch, true);
    assert.deepEqual(parsed.args, ["unit"]);
  });

  it("supports --filter=value form", () => {
    const parsed = parseArgv(["test", "--filter=auth"]);
    assert.equal(parsed.flags.filter, "auth");
  });
});
