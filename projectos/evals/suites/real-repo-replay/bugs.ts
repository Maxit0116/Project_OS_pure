/**
 * V13-1 Path C — deterministic bug-injection patches for `--suite real-repo-replay`.
 *
 * Each task mutates ONE real Project OS source file (tests stay intact).
 * Patches are applied to an isolated full-repo snapshot before the agent runs.
 * Gold fixes are the pre-injection file bytes (written under tasks/expected/).
 */

export interface RealRepoReplayBugPatch {
  /** Workspace-relative path of the source file to mutate. */
  readonly targetPath: string;
  /**
   * Unique substring that must appear exactly once in the clean source.
   * Replaced with `replacement` to inject the bug.
   */
  readonly search: string;
  /** Buggy multi-line replacement (must differ from search). */
  readonly replacement: string;
  /** Real vitest file(s) used for behavioral grading. */
  readonly testFiles: readonly string[];
  /** Source roots for the focused `tsc --noEmit` grade project. */
  readonly typecheckInclude: readonly string[];
}

export const REAL_REPO_REPLAY_TASK_IDS = [
  "real-repo-replay-hang-heredoc",
  "real-repo-replay-compactor-pairing",
  "real-repo-replay-patch-ambiguity",
  "real-repo-replay-bon-scoring",
  "real-repo-replay-ts-query-refs",
  "real-repo-replay-sandbox-bind",
] as const;

export type RealRepoReplayTaskId = (typeof REAL_REPO_REPLAY_TASK_IDS)[number];

export const REAL_REPO_REPLAY_BUGS: Record<
  RealRepoReplayTaskId,
  RealRepoReplayBugPatch
> = {
  /**
   * V12-2 regression: flatten multiline bash via tokenize + join(" "),
   * destroying heredoc newline bodies when injecting --test-timeout.
   */
  "real-repo-replay-hang-heredoc": {
    targetPath: "services/harness/hang-diagnostics.ts",
    testFiles: ["services/harness/__tests__/hang-diagnostics.test.ts"],
    typecheckInclude: ["services/harness/hang-diagnostics.ts"],
    search: `export function withNodeTestTimeout(
  command: string | readonly string[],
  timeoutMs: number,
): string | string[] {
  if (typeof command !== "string") {
    return injectTimeoutIntoTokens([...command], timeoutMs);
  }
  const tokens = tokenizeCommand(command);
  if (!isNodeTestInvocation(tokens) || commandHasTestTimeout(tokens)) {
    return command;
  }
  return injectTimeoutPreservingWhitespace(command, timeoutMs);
}`,
    replacement: `export function withNodeTestTimeout(
  command: string | readonly string[],
  timeoutMs: number,
): string | string[] {
  if (typeof command !== "string") {
    return injectTimeoutIntoTokens([...command], timeoutMs);
  }
  const tokens = tokenizeCommand(command);
  if (!isNodeTestInvocation(tokens) || commandHasTestTimeout(tokens)) {
    return command;
  }
  // BUG(V13-1): classic flatten — tokenize + join(" ") destroys heredoc newlines
  // and strips shell quoting that injectTimeoutPreservingWhitespace preserves.
  return injectTimeoutIntoTokens(tokens, timeoutMs).join(" ");
}`,
  },

  /**
   * Break tool_call / tool_result pairing after surgical stubs by rewriting
   * toolCallId, and disable the compaction refuse-on-broken-pairing guard.
   */
  "real-repo-replay-compactor-pairing": {
    targetPath: "services/harness/context-compactor.ts",
    testFiles: ["services/harness/__tests__/context-compactor.test.ts"],
    typecheckInclude: ["services/harness/context-compactor.ts"],
    search: `    messages[index] = {
      role: "tool",
      toolCallId: message.toolCallId,
      content: stub,
      ...(message.isError ? { isError: true } : {}),
    };
    stubsCreated += 1;
  }
  return stubsCreated;
}`,
    replacement: `    messages[index] = {
      role: "tool",
      // BUG(V13-1): rewrite id so assistant tool_calls no longer pair with results.
      toolCallId: \`unpaired_\${message.toolCallId}\`,
      content: stub,
      ...(message.isError ? { isError: true } : {}),
    };
    stubsCreated += 1;
  }
  return stubsCreated;
}`,
  },

  /**
   * Indent-normalized unique fallback: silently apply the first ambiguous match
   * instead of refusing with edit_mismatch.
   */
  "real-repo-replay-patch-ambiguity": {
    targetPath: "services/agent-tool-loop/patch-editor.ts",
    testFiles: ["services/agent-tool-loop/patch-editor.test.ts"],
    typecheckInclude: ["services/agent-tool-loop/patch-editor.ts"],
    search: `    if (!hunk.replaceAll && matches.length !== 1) {
      const mismatch = buildMismatchError({
        hunkIndex: index,
        haystack: next,
        needle: hunk.oldText,
        matches,
        reason: "ambiguous",
      });
      return {
        ok: false,
        error: mismatch.error,
        mismatch: mismatch.details,
      };
    }

    matchTiers.push(located.tier);`,
    replacement: `    // BUG(V13-1): ambiguity guard removed — indent-normalized / exact multi-hits
    // silently apply matches[0] instead of refusing with edit_mismatch.
    // (replaceAll still applies every match below.)

    matchTiers.push(located.tier);`,
  },

  /**
   * Invert Best-of-N scoring so worse candidates outrank verified winners,
   * and prefer later attempts on ties (non-deterministic promotion vs gold).
   */
  "real-repo-replay-bon-scoring": {
    targetPath: "services/harness/best-of-n-worktree-runner.ts",
    testFiles: ["services/harness/__tests__/best-of-n-worktree-runner.test.ts"],
    typecheckInclude: ["services/harness/best-of-n-worktree-runner.ts"],
    search: `export function scoreBestOfNCandidate(report: VerificationReport): number {
  const verifiedPass = report.passed;
  const tscClean = report.typecheckErrors.length === 0;
  const testsFailedCount = report.testFailures.length;
  // VerificationReport only surfaces failures; treat a green non-skipped test
  // gate as a single synthetic "passed suite" unit for ranking.
  const testsPassedCount =
    !report.testsSkipped && testsFailedCount === 0 ? 1 : 0;
  const diffLinePenalty = countDiffLinePenalty(report.diffSummary.unifiedDiff);
  return (
    (verifiedPass ? 1000 : 0) +
    (tscClean ? 200 : 0) +
    testsPassedCount * 10 -
    testsFailedCount * 20 -
    diffLinePenalty
  );
}`,
    replacement: `export function scoreBestOfNCandidate(report: VerificationReport): number {
  const verifiedPass = report.passed;
  const tscClean = report.typecheckErrors.length === 0;
  const testsFailedCount = report.testFailures.length;
  // VerificationReport only surfaces failures; treat a green non-skipped test
  // gate as a single synthetic "passed suite" unit for ranking.
  const testsPassedCount =
    !report.testsSkipped && testsFailedCount === 0 ? 1 : 0;
  const diffLinePenalty = countDiffLinePenalty(report.diffSummary.unifiedDiff);
  // BUG(V13-1): invert the ranking so failing / dirty candidates outscore winners.
  return (
    (verifiedPass ? 0 : 1000) +
    (tscClean ? 0 : 200) +
    testsFailedCount * 20 -
    testsPassedCount * 10 +
    diffLinePenalty
  );
}`,
  },

  /**
   * Semantic refs degrade to string-name matching (grep false positives on
   * comments / string literals).
   */
  "real-repo-replay-ts-query-refs": {
    targetPath: "services/harness/ts-query-cli.ts",
    testFiles: ["services/harness/__tests__/ts-query-cli.test.ts"],
    typecheckInclude: ["services/harness/ts-query-cli.ts"],
    search: `  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    if (sf.fileName.includes("node_modules")) continue;
    const rel = toRel(workspaceRoot, sf.fileName);
    if (rel.includes("node_modules")) continue;

    const visit = (node: ts.Node): void => {
      if (truncated) return;
      if (ts.isIdentifier(node) && node.text === targetId.getName()) {
        const sym = checker.getSymbolAtLocation(node);
        if (!sym) {
          ts.forEachChild(node, visit);
          return;
        }
        const resolved = unwrapSymbol(checker, sym);
        if (resolved === targetId || sym === targetId) {
          if (references.length >= maxResults) {
            truncated = true;
            return;
          }
          const { line, column } = locOf(node);
          const isDefinition = Boolean(
            sym.declarations?.some((d) => d === node.parent || d === node),
          );
          // Prefer declaration-site flag when the identifier is the name of its decl.
          const parent = node.parent;
          const declName =
            (ts.isClassDeclaration(parent) ||
              ts.isInterfaceDeclaration(parent) ||
              ts.isTypeAliasDeclaration(parent) ||
              ts.isEnumDeclaration(parent) ||
              ts.isFunctionDeclaration(parent) ||
              ts.isMethodDeclaration(parent) ||
              ts.isVariableDeclaration(parent) ||
              ts.isModuleDeclaration(parent)) &&
            (parent as ts.NamedDeclaration).name === node;

          references.push({
            file: rel,
            line,
            column,
            snippet: lineSnippet(sf, line),
            isDefinition: Boolean(declName) || isDefinition,
          });
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sf);
    if (truncated) break;
  }

  return { references, truncated };
}`,
    replacement: `  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    if (sf.fileName.includes("node_modules")) continue;
    const rel = toRel(workspaceRoot, sf.fileName);
    if (rel.includes("node_modules")) continue;

    // BUG(V13-1): string-grep scan — every line containing the symbol name is a
    // "reference", including comments and string-literal decoys.
    const needle = targetId.getName();
    const lines = sf.getFullText().split("\\n");
    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i]!;
      if (!lineText.includes(needle)) continue;
      if (references.length >= maxResults) {
        truncated = true;
        break;
      }
      references.push({
        file: rel,
        line: i + 1,
        column: Math.max(1, lineText.indexOf(needle) + 1),
        snippet: lineText.trim().slice(0, 160),
        isDefinition: false,
      });
    }
    if (truncated) break;
  }

  return { references, truncated };
}`,
  },

  /**
   * Sandbox toolchain: stop expanding .bin → parent node_modules / symlink
   * target parents (breaks offline bwrap RO binds).
   */
  "real-repo-replay-sandbox-bind": {
    targetPath: "services/harness/sandbox-toolchain.ts",
    testFiles: ["services/harness/sandbox-toolchain.test.ts"],
    typecheckInclude: ["services/harness/sandbox-toolchain.ts"],
    search: `  for (const dir of dirs) {
    if (!dir?.trim()) continue;
    const absolute = resolve(dir.trim());
    add(absolute);

    if (basename(absolute) === ".bin") {
      const parent = dirname(absolute);
      if (basename(parent) === "node_modules") {
        add(parent);
      }
    }

    let entries: string[] = [];
    try {
      entries = readdirSync(absolute);
    } catch {
      continue;
    }

    let scanned = 0;
    for (const name of entries) {
      if (scanned >= maxSymlinks) break;
      const entryPath = join(absolute, name);
      let isLink = false;
      try {
        isLink = lstatSync(entryPath).isSymbolicLink();
      } catch {
        continue;
      }
      if (!isLink) continue;
      scanned += 1;
      try {
        const real = realpathSync(entryPath);
        add(dirname(real));
        // Walk up a few levels so package roots under node_modules are covered
        // (e.g. typescript/bin → typescript → node_modules).
        let cur = dirname(real);
        for (let i = 0; i < 4; i += 1) {
          if (basename(cur) === "node_modules") {
            add(cur);
            break;
          }
          const next = dirname(cur);
          if (next === cur) break;
          cur = next;
        }
      } catch {
        // Dangling / unreadable symlink — skip.
      }
    }
  }`,
    replacement: `  for (const dir of dirs) {
    if (!dir?.trim()) continue;
    const absolute = resolve(dir.trim());
    add(absolute);

    // BUG(V13-1): do not expand .bin → parent node_modules, and do not follow
    // symlink targets. Relative .bin shims then dangle inside bwrap when only
    // the .bin directory is --ro-bind'd (classic broken-symlink sandbox failure).
    void maxSymlinks;
    void readdirSync;
    void lstatSync;
    void realpathSync;
    void join;
    void basename;
    void dirname;
  }`,
  },
};

export interface RealRepoReplayExtraPatch {
  readonly search: string;
  readonly replacement: string;
}

/** Additional patches applied after the primary bug (same target file). */
export const REAL_REPO_REPLAY_EXTRA_BUGS: Partial<
  Record<RealRepoReplayTaskId, readonly RealRepoReplayExtraPatch[]>
> = {
  "real-repo-replay-compactor-pairing": [
    {
      search: `  // Enforce pairing; if somehow broken, refuse the compaction and return original.
  const pairing = validateToolCallPairing(resultMessages);
  if (!pairing.ok) {
    return {
      messages: original,
      compacted: false,
      strategy: "none",
      tokensBefore,
      tokensAfter: tokensBefore,
      prefixPreservedCount: original.length,
      stubsCreated: 0,
    };
  }`,
      replacement: `  // BUG(V13-1): skip refuse-on-broken-pairing so unpaired stubs ship to the model.
  const pairing = validateToolCallPairing(resultMessages);
  void pairing;`,
    },
  ],
  "real-repo-replay-bon-scoring": [
    {
      search: `function pickWinnerIndex(candidates: readonly InternalCandidate[]): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    if (cur.score > lead.score) {
      best = i;
      continue;
    }
    if (cur.score === lead.score) {
      // Tie-break: prefer earlier attempt for determinism.
      if (cur.attempt < lead.attempt) best = i;
    }
  }
  return best;
}`,
      replacement: `function pickWinnerIndex(candidates: readonly InternalCandidate[]): number {
  if (candidates.length === 0) return -1;
  let best = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    const lead = candidates[best]!;
    // BUG(V13-1): prefer LOWER scores and later attempts — undoes winner promotion.
    if (cur.score < lead.score) {
      best = i;
      continue;
    }
    if (cur.score === lead.score) {
      if (cur.attempt > lead.attempt) best = i;
    }
  }
  return best;
}`,
    },
  ],
};

export function isRealRepoReplayTaskId(id: string): id is RealRepoReplayTaskId {
  return (REAL_REPO_REPLAY_TASK_IDS as readonly string[]).includes(id);
}
