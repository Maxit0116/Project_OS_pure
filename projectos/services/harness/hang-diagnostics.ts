/**
 * Structured hanging-test / timeout diagnostics (Path C V9-3 / V15-1).
 *
 * Pure helpers — parse partial `node --test` / vitest / jest / pytest output
 * captured right before a timeout kill, and inject `--test-timeout` into
 * `node --test` invocations so unsettled promises fail fast with the exact
 * test name instead of hanging until the outer shell timeout.
 *
 * V15-1 also detects foreground long-lived server starts (`node server.mjs`,
 * `npm run dev`, …) and caps them with a short `timeout` so agents don't burn
 * the full 60s bash wall-clock waiting for a process that never exits.
 *
 * No new LLM tool schemas; compose via the golden `bash` primitive.
 */

/** Default wall-clock seconds for foreground long-lived server commands. */
export const DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC = 8;

export type TestRunnerKind =
  | "node-test"
  | "vitest"
  | "jest"
  | "pytest"
  | "unknown";

export interface HangDiagnosticReport {
  runner: TestRunnerKind;
  /** Last test that started (TAP `# Subtest:` / vitest `❯` / etc.). */
  lastStartedTest: string | null;
  /** Alias of lastStartedTest when no pass/fail was observed for it. */
  unfinishedTest: string | null;
  passedCount: number | null;
  failedCount: number | null;
  /** Compact root-cause hint for the model. */
  rootCauseHint: string;
  /** Actionable block, always < 15 lines. */
  diagnosticBlock: string;
  elapsedMs: number;
  command: string;
}

const MAX_DIAG_LINES = 14;

function combinedOutput(stdout: string, stderr: string): string {
  if (!stderr) return stdout ?? "";
  if (!stdout) return stderr;
  return `${stdout}\n${stderr}`;
}

function detectRunner(command: string, output: string): TestRunnerKind {
  const cmd = command.toLowerCase();
  if (
    /\bnode\b/.test(cmd) &&
    /--test\b/.test(cmd)
  ) {
    return "node-test";
  }
  if (/\bvitest\b/.test(cmd) || /\bvitest\b/i.test(output)) return "vitest";
  if (/\bjest\b/.test(cmd) || /PASS\s+|FAIL\s+/.test(output)) {
    // Prefer jest when command says so; also when classic jest banners appear.
    if (/\bjest\b/.test(cmd) || /Tests:\s+\d+\s+failed/.test(output)) {
      return "jest";
    }
  }
  if (
    /\bpytest\b/.test(cmd) ||
    /\bpython\b.*-m\s+pytest/.test(cmd) ||
    /={5,}\s*(test session starts|FAILURES|short test summary)/i.test(output)
  ) {
    return "pytest";
  }
  if (/\bjest\b/.test(cmd)) return "jest";
  // Heuristic from output alone
  if (/# Subtest:|^(ok|not ok)\s+\d+/m.test(output)) return "node-test";
  if (/[✔✖✓×]|❯\s+\S+.*\.test\./.test(output) && /Test Files|Duration/i.test(output)) {
    return "vitest";
  }
  if (/passed in|FAILED|PASSED|::test_/.test(output)) return "pytest";
  return "unknown";
}

interface ParsedProgress {
  lastStartedTest: string | null;
  unfinishedTest: string | null;
  passedCount: number | null;
  failedCount: number | null;
  finishedNames: Set<string>;
}

function parseNodeTest(output: string): ParsedProgress {
  const finishedNames = new Set<string>();
  let lastStartedTest: string | null = null;
  let passedCount = 0;
  let failedCount = 0;
  let sawPassFail = false;

  const lines = output.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trimEnd();

    // TAP: # Subtest: name
    const sub = line.match(/^\s*#\s*Subtest:\s+(.+)\s*$/);
    if (sub) {
      lastStartedTest = sub[1]!.trim();
      continue;
    }

    // Node default reporter: ▶ suite / ❯ name  OR indented titles before ✔/✖
    const play = line.match(/^\s*[▶►]\s+(.+)\s*$/);
    if (play) {
      lastStartedTest = play[1]!.trim();
      continue;
    }

    // TAP ok / not ok
    const tapOk = line.match(/^\s*(not )?ok\s+\d+\s+-\s+(.+?)(?:\s+#.*)?\s*$/);
    if (tapOk) {
      sawPassFail = true;
      const name = tapOk[2]!.trim();
      finishedNames.add(name);
      if (tapOk[1]) failedCount += 1;
      else passedCount += 1;
      continue;
    }

    // Unicode reporters: ✔ name (12ms) / ✖ name
    const mark = line.match(/^\s*([✔✓✖×✘]|PASS|FAIL)\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/);
    if (mark) {
      sawPassFail = true;
      const name = mark[2]!.trim();
      finishedNames.add(name);
      if (/[✖×✘]|FAIL/.test(mark[1]!)) failedCount += 1;
      else passedCount += 1;
      // Starting a new case often isn't printed separately; treat mark lines
      // as completion of that name.
      continue;
    }

    // "… name" running (node sometimes prints the title then hangs)
    const dots = line.match(/^\s*[·•…]\s+(.+)\s*$/);
    if (dots) {
      lastStartedTest = dots[1]!.trim();
    }
  }

  let unfinishedTest: string | null = null;
  if (lastStartedTest && !finishedNames.has(lastStartedTest)) {
    // Suite names may be parents; still useful as "last started".
    unfinishedTest = lastStartedTest;
  } else if (lastStartedTest && finishedNames.has(lastStartedTest)) {
    unfinishedTest = null;
  }

  // If TAP nested: last `# Subtest:` that never got ok/not ok is unfinished.
  // Walk again for nested names more carefully.
  const startedStack: string[] = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    const sub = line.match(/^\s*#\s*Subtest:\s+(.+)\s*$/);
    if (sub) {
      startedStack.push(sub[1]!.trim());
      lastStartedTest = sub[1]!.trim();
      continue;
    }
    const tapOk = line.match(/^\s*(not )?ok\s+\d+\s+-\s+(.+?)(?:\s+#.*)?\s*$/);
    if (tapOk) {
      const name = tapOk[2]!.trim();
      // pop matching or last
      const idx = startedStack.lastIndexOf(name);
      if (idx >= 0) startedStack.splice(idx, 1);
      else startedStack.pop();
    }
  }
  if (startedStack.length > 0) {
    unfinishedTest = startedStack[startedStack.length - 1]!;
    lastStartedTest = unfinishedTest;
  }

  return {
    lastStartedTest,
    unfinishedTest,
    passedCount: sawPassFail || passedCount > 0 ? passedCount : null,
    failedCount: sawPassFail || failedCount > 0 ? failedCount : null,
    finishedNames,
  };
}

function parseVitest(output: string): ParsedProgress {
  const finishedNames = new Set<string>();
  let lastStartedTest: string | null = null;
  let passedCount: number | null = null;
  let failedCount: number | null = null;

  const summary = output.match(
    /Tests\s+(\d+)\s+failed\s*\|\s*(\d+)\s+passed/i,
  ) ?? output.match(/(\d+)\s+failed.*?(\d+)\s+passed/i);
  if (summary) {
    failedCount = Number(summary[1]);
    passedCount = Number(summary[2]);
  } else {
    const passedOnly = output.match(/Tests\s+(\d+)\s+passed/i);
    if (passedOnly) passedCount = Number(passedOnly[1]);
  }

  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const running = line.match(/^\s*[❯>]\s+(.+?)\s*(?:\(?\d*\)?)?\s*$/);
    if (running && !/[✔✓✖×]/.test(line)) {
      lastStartedTest = running[1]!.trim();
      continue;
    }
    const mark = line.match(
      /^\s*([✔✓✖×✘]|✓|×)\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/,
    );
    if (mark) {
      const name = mark[2]!.trim();
      finishedNames.add(name);
      lastStartedTest = lastStartedTest ?? name;
      continue;
    }
    // FAIL  path > suite > test
    const fail = line.match(/^\s*FAIL\s+(.+)\s*$/);
    if (fail) {
      lastStartedTest = fail[1]!.trim();
    }
  }

  const unfinished =
    lastStartedTest && !finishedNames.has(lastStartedTest)
      ? lastStartedTest
      : lastStartedTest && !/[✔✓]/.test(output.slice(output.lastIndexOf(lastStartedTest)))
        ? lastStartedTest
        : null;

  return {
    lastStartedTest,
    unfinishedTest: unfinished,
    passedCount,
    failedCount,
    finishedNames,
  };
}

function parseJest(output: string): ParsedProgress {
  const finishedNames = new Set<string>();
  let lastStartedTest: string | null = null;
  let passedCount: number | null = null;
  let failedCount: number | null = null;

  const summary = output.match(
    /Tests:\s+(\d+)\s+failed,\s+(\d+)\s+passed/i,
  );
  if (summary) {
    failedCount = Number(summary[1]);
    passedCount = Number(summary[2]);
  } else {
    const passed = output.match(/Tests:\s+(\d+)\s+passed/i);
    if (passed) passedCount = Number(passed[1]);
    const failed = output.match(/Tests:\s+(\d+)\s+failed/i);
    if (failed) failedCount = Number(failed[1]);
  }

  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const run = line.match(/^\s*(?:RUNS|●)\s+(.+)\s*$/);
    if (run) {
      lastStartedTest = run[1]!.trim();
      continue;
    }
    const mark = line.match(/^\s*(✓|✕|×|√)\s+(.+?)(?:\s+\([\d.]+m?s\))?\s*$/);
    if (mark) {
      finishedNames.add(mark[2]!.trim());
      continue;
    }
  }

  const unfinished =
    lastStartedTest && !finishedNames.has(lastStartedTest)
      ? lastStartedTest
      : null;

  return {
    lastStartedTest,
    unfinishedTest: unfinished,
    passedCount,
    failedCount,
    finishedNames,
  };
}

function parsePytest(output: string): ParsedProgress {
  const finishedNames = new Set<string>();
  let lastStartedTest: string | null = null;
  let passedCount: number | null = null;
  let failedCount: number | null = null;

  const summary = output.match(/(\d+)\s+failed(?:,\s*(\d+)\s+passed)?/i);
  if (summary) {
    failedCount = Number(summary[1]);
    if (summary[2]) passedCount = Number(summary[2]);
  } else {
    const passed = output.match(/(\d+)\s+passed/i);
    if (passed) passedCount = Number(passed[1]);
  }

  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd();
    // verbose: path::test PASSED/FAILED or bare path::test when hanging
    const row = line.match(
      /^(\S+::\S+|\S+\.py::\S+)(?:\s+(PASSED|FAILED|ERROR|SKIPPED))?\s*$/,
    );
    if (row) {
      const name = row[1]!;
      lastStartedTest = name;
      if (row[2]) {
        finishedNames.add(name);
      }
      continue;
    }
    // progress dots line doesn't name tests; ignore
  }

  const unfinished =
    lastStartedTest && !finishedNames.has(lastStartedTest)
      ? lastStartedTest
      : null;

  return {
    lastStartedTest,
    unfinishedTest: unfinished,
    passedCount,
    failedCount,
    finishedNames,
  };
}

function rootCauseFor(
  runner: TestRunnerKind,
  unfinished: string | null,
  elapsedMs: number,
  command?: string,
): string {
  if (command && looksLikeForegroundLongLivedServer(command)) {
    return (
      "foreground long-lived server start never exits " +
      "(node server.mjs / npm run dev blocks bash until outer timeout)"
    );
  }
  if (runner === "node-test" && unfinished) {
    return "unsettled Promise / open handle / missing abort cleanup";
  }
  if (runner === "node-test") {
    return "node --test hung without finishing a case (likely open handle or unsettled Promise)";
  }
  if (runner === "vitest" || runner === "jest") {
    return unfinished
      ? "test case started but never settled (async leak / missing await / open handle)"
      : "test runner timed out (async leak / open handle / deadlock)";
  }
  if (runner === "pytest") {
    return unfinished
      ? "pytest case started but never returned (blocking I/O / missing timeout / deadlock)"
      : "pytest session timed out";
  }
  if (elapsedMs >= 30_000) {
    return "command exceeded timeout with no recognizable test progress";
  }
  return "command timed out before completion";
}

const FOREGROUND_SERVER_VERIFY_HINT =
  "action: verify HTTP in one self-contained probe — " +
  "`node server.mjs >/dev/null 2>&1 & PID=$!; trap 'kill $PID 2>/dev/null' EXIT; " +
  "sleep 0.3; curl -sf http://127.0.0.1:PORT/path` " +
  "(redirect stdio; never use `kill %1` — job control fails in non-interactive bash)";

function buildBlock(input: {
  runner: TestRunnerKind;
  command: string;
  elapsedMs: number;
  lastStartedTest: string | null;
  unfinishedTest: string | null;
  passedCount: number | null;
  failedCount: number | null;
  rootCauseHint: string;
}): string {
  const lines: string[] = [
    "=== hang / timeout diagnostic ===",
    `runner: ${input.runner}`,
    `elapsedMs: ${input.elapsedMs}`,
    `lastStarted: ${input.lastStartedTest ?? "(unknown)"}`,
    `unfinished: ${input.unfinishedTest ?? "(none detected)"}`,
    `passed: ${input.passedCount ?? "?"}`,
    `failed: ${input.failedCount ?? "?"}`,
    `hint: ${input.rootCauseHint}`,
  ];

  if (looksLikeForegroundLongLivedServer(input.command)) {
    lines.push(FOREGROUND_SERVER_VERIFY_HINT);
    lines.push(
      "action: do NOT run long-lived servers in foreground bash " +
        "(use redirected & + trap EXIT + curl; avoid kill %1)",
    );
  } else if (input.runner === "node-test") {
    lines.push(
      "action: re-run with --test-timeout=15000 (see withNodeTestTimeout)",
      "action: inspect unfinished case for missing AbortSignal / drain()",
    );
  } else if (input.runner === "vitest") {
    lines.push("action: re-run unfinished file with --testTimeout=15000 --reporter=verbose");
  } else if (input.runner === "jest") {
    lines.push("action: re-run with --testTimeout=15000 --verbose");
  } else if (input.runner === "pytest") {
    lines.push("action: re-run unfinished node with -vv --timeout=15");
  } else {
    lines.push("action: re-run with a tighter per-test timeout and verbose reporter");
  }

  lines.push(`command: ${truncateCmd(input.command)}`);
  lines.push("=== end diagnostic ===");

  // Hard cap < 15 lines
  return lines.slice(0, MAX_DIAG_LINES).join("\n");
}

function truncateCmd(command: string, max = 160): string {
  const one = command.replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  return `${one.slice(0, max - 1)}…`;
}

/**
 * Parse partial test-runner output captured before a timeout kill.
 */
export function analyzeCommandTimeout(
  command: string,
  stdout: string,
  stderr: string,
  elapsedMs: number,
): HangDiagnosticReport {
  const output = combinedOutput(stdout, stderr);
  const runner = detectRunner(command, output);

  let parsed: ParsedProgress;
  switch (runner) {
    case "node-test":
      parsed = parseNodeTest(output);
      break;
    case "vitest":
      parsed = parseVitest(output);
      break;
    case "jest":
      parsed = parseJest(output);
      break;
    case "pytest":
      parsed = parsePytest(output);
      break;
    default:
      parsed = parseNodeTest(output);
      if (!parsed.lastStartedTest) parsed = parseVitest(output);
      if (!parsed.lastStartedTest) parsed = parsePytest(output);
      break;
  }

  const rootCauseHint = rootCauseFor(
    runner,
    parsed.unfinishedTest,
    elapsedMs,
    command,
  );

  const diagnosticBlock = buildBlock({
    runner,
    command,
    elapsedMs,
    lastStartedTest: parsed.lastStartedTest,
    unfinishedTest: parsed.unfinishedTest,
    passedCount: parsed.passedCount,
    failedCount: parsed.failedCount,
    rootCauseHint,
  });

  return {
    runner,
    lastStartedTest: parsed.lastStartedTest,
    unfinishedTest: parsed.unfinishedTest,
    passedCount: parsed.passedCount,
    failedCount: parsed.failedCount,
    rootCauseHint,
    diagnosticBlock,
    elapsedMs,
    command,
  };
}

function commandHasTestTimeout(tokens: readonly string[]): boolean {
  return tokens.some(
    (t) =>
      t === "--test-timeout" ||
      t.startsWith("--test-timeout=") ||
      t === "--testTimeout" ||
      t.startsWith("--testTimeout="),
  );
}

function isNodeBinary(token: string): boolean {
  return (
    token === "node" ||
    token.endsWith("/node") ||
    token.endsWith("\\node") ||
    token.endsWith("\\node.exe") ||
    token.endsWith("/node.exe")
  );
}

function isNodeTestInvocation(tokens: readonly string[]): boolean {
  // node [--flags] --test [...]
  const nodeIdx = tokens.findIndex((t) => isNodeBinary(t));
  if (nodeIdx < 0) {
    // bare argv already starting at flags (no binary)
    return tokens.includes("--test");
  }
  return tokens.slice(nodeIdx + 1).includes("--test");
}

function tokenizeCommand(command: string): string[] {
  // Lightweight shell-ish split: respects simple double/single quotes.
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function injectTimeoutIntoTokens(
  tokens: string[],
  timeoutMs: number,
): string[] {
  if (!isNodeTestInvocation(tokens) || commandHasTestTimeout(tokens)) {
    return [...tokens];
  }
  const out = [...tokens];
  const testIdx = out.indexOf("--test");
  if (testIdx < 0) return out;
  // Place timeout immediately after `--test` so it binds to the test runner.
  out.splice(testIdx + 1, 0, `--test-timeout=${Math.max(1, Math.floor(timeoutMs))}`);
  return out;
}

/**
 * V12-2: surgically splice `--test-timeout=<ms>` into the original shell
 * string immediately after the first standalone `--test` token.
 *
 * Critical: never tokenize + `.join(" ")` — that flattens multiline bash
 * heredocs (`cat <<'EOF'\n…\nEOF`) into a single line and breaks bash.
 */
function injectTimeoutPreservingWhitespace(
  command: string,
  timeoutMs: number,
): string {
  const flag = `--test-timeout=${Math.max(1, Math.floor(timeoutMs))}`;
  // Standalone `--test` token (not `--test-timeout` / `--testTimeout`).
  const re = /(^|[\s])(--test)(?=[\s]|$)/g;
  const match = re.exec(command);
  if (!match || match.index < 0) {
    return command;
  }
  const insertAt = match.index + match[0].length;
  return `${command.slice(0, insertAt)} ${flag}${command.slice(insertAt)}`;
}

/**
 * Inject `--test-timeout=<ms>` into `node --test` invocations when absent.
 * Leaves other commands unchanged. Accepts a shell string or argv array.
 *
 * String path preserves newlines / heredoc bodies byte-for-byte aside from
 * the inserted timeout flag (Path C V12-2).
 */
export function withNodeTestTimeout(command: string, timeoutMs: number): string;
export function withNodeTestTimeout(
  command: readonly string[],
  timeoutMs: number,
): string[];
export function withNodeTestTimeout(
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
}

// ---------------------------------------------------------------------------
// Path C V15-1 — foreground long-lived server hang guard
// ---------------------------------------------------------------------------

const SERVER_SCRIPT_RE =
  /(?:^|\/)(?:server|app|index|main|dev-server|devserver)(?:\.(?:mjs|cjs|js|ts|mts|cts))?$/i;

const NPM_DEV_SCRIPT_RE =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|develop)\b/i;

/**
 * Matches `node [runtime flags…] server.mjs` style starts.
 * Intentionally excludes check/test/eval/print one-shots — those flags are
 * filtered before this regex runs (V21: `node --check server.mjs` must NOT
 * look like an unbounded foreground server).
 */
const NODE_SERVER_RE =
  /\bnode(?:\.exe)?\b(?:\s+(?:--(?:experimental-[^\s]+|import=[^\s]+|loader=[^\s]+|require=[^\s]+)|-[rReu]))*\s+(?:\.\/)?(?:src\/|dist\/|server\/|backend\/)?(?:server|app|index|main)(?:\.(?:mjs|cjs|js|ts))?\b/i;

/**
 * POSIX-safe single-quote wrapping for `bash -c <quoted>`.
 * Turns `abc'def` into `'abc'\''def'`.
 */
export function shellSingleQuote(command: string): string {
  return `'${command.replace(/'/g, `'\\''`)}'`;
}

/**
 * True when the shell string already backgrounds the server (`&`) or wraps
 * it in `timeout` / `timeout(1)`.
 */
export function commandAlreadyBoundedOrBackgrounded(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  // Already under GNU/BusyBox timeout.
  if (/^\s*timeout\b/i.test(trimmed) || /\btimeout\s+\d/.test(trimmed)) {
    return true;
  }
  // Backgrounded (`cmd &` or `cmd & PID=$!`).
  if (/(?:^|[\n;])[^&\n;]*&\s*(?:PID=|$|\n|curl|sleep|kill)/m.test(trimmed)) {
    return true;
  }
  if (/&\s*$/.test(trimmed) || /&\s*(?:PID=|curl|sleep|kill)/.test(trimmed)) {
    return true;
  }
  // Bounded probe scripts that start a server then kill/trap it.
  if (/&/.test(trimmed) && /\b(?:kill|trap)\b/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * True when a `node …` invocation is a one-shot check/test/eval, not a server.
 * Scopes flags to the node argv window so `bash -c 'node server.mjs'` is not
 * mistaken for a node `-c/--check` one-shot.
 */
function isNodeOneShotInvocation(
  trimmed: string,
  tokens: readonly string[],
): boolean {
  if (isNodeTestInvocation(tokens)) return true;

  const nodeIdx = tokens.findIndex((t) => isNodeBinary(t));
  if (nodeIdx >= 0) {
    const nodeArgs = tokens.slice(nodeIdx + 1);
    if (
      nodeArgs.some(
        (t) =>
          t === "-e" ||
          t === "--eval" ||
          t === "-p" ||
          t === "--print" ||
          t === "--check" ||
          t === "-c" ||
          t === "--test" ||
          t.startsWith("--test-") ||
          t.startsWith("--test="),
      )
    ) {
      return true;
    }
  }

  // Shell-string fallback when tokenization strips quotes oddly.
  if (/\bnode(?:\.exe)?\b(?:\s+--[^\s]+)*\s+--(?:check|test|eval|print)\b/.test(trimmed)) {
    return true;
  }
  if (/\bnode(?:\.exe)?\b(?:\s+--[^\s]+)*\s+-[epc]\b/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Detect foreground long-lived server starts that never exit on their own
 * (`node server.mjs`, `npm run dev`, …). Excludes `node --check`, `node --test`,
 * `node -e`, bounded probe scripts (`&` + `kill`/`trap`), and already
 * backgrounded / `timeout`-wrapped commands.
 */
export function looksLikeForegroundLongLivedServer(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (commandAlreadyBoundedOrBackgrounded(trimmed)) return false;

  const tokens = tokenizeCommand(trimmed);

  // Never treat test / eval / syntax-check / one-shot node invocations as servers.
  if (isNodeOneShotInvocation(trimmed, tokens)) return false;

  if (NPM_DEV_SCRIPT_RE.test(trimmed)) return true;
  if (NODE_SERVER_RE.test(trimmed)) return true;

  // argv-style: node … server.mjs / src/server.js (skip leading one-shot flags)
  const nodeIdx = tokens.findIndex((t) => isNodeBinary(t));
  if (nodeIdx >= 0) {
    const after = tokens.slice(nodeIdx + 1).filter((t) => {
      if (t === "--check" || t === "-c" || t === "--test" || t === "-e") {
        return false;
      }
      if (t === "--eval" || t === "-p" || t === "--print") return false;
      if (t.startsWith("--test")) return false;
      if (t.startsWith("-") && !t.startsWith("--")) return false;
      // Keep non-flag args; drop long runtime flags (`--experimental-*`).
      if (t.startsWith("--")) return false;
      return true;
    });
    const script = after[0];
    if (script && SERVER_SCRIPT_RE.test(script.replace(/^\.\//, ""))) {
      return true;
    }
  }

  return false;
}

/**
 * V19: Prepend `set -o pipefail;` to bash `-lc` / `-c` script bodies so
 * pipelines like `node --test … | tail` propagate the real non-zero exit
 * code. Idempotent. Safe no-op for non-bash shells (caller decides).
 *
 * String path preserves newlines / heredoc bodies (prefix only).
 */
export function withBashPipefail(script: string): string {
  const trimmed = script.replace(/^\uFEFF?/, "");
  if (!trimmed.trim()) return script;
  // Already present (common forms).
  if (/^\s*set\s+(?:-o\s+pipefail|-[a-z]*e[a-z]*\s+-o\s+pipefail)/m.test(trimmed)) {
    return script;
  }
  if (/^\s*set\s+-[a-z]*o[a-z]*\s+pipefail/m.test(trimmed)) {
    return script;
  }
  // Prefix only — never rewrite the body (heredoc-safe).
  return `set -o pipefail; ${trimmed}`;
}

/**
 * Wrap a foreground long-lived server command with
 * `timeout <sec>s bash -c <quoted>` so shell builtins (`cd`, `export`, `set`)
 * and `&&` chains actually execute (V21). Bare `timeout Ns <command>` makes
 * `timeout` exec the first token directly — `timeout 8s cd /tmp && …` →
 * exit 127 (`failed to run command 'cd'`).
 *
 * Leaves non-server, already-bounded, `node --check` / `node --test` /
 * `node -e` commands alone. String path preserves newlines / heredoc bodies
 * inside the quoted `bash -c` payload.
 */
export function withForegroundServerTimeout(
  command: string,
  timeoutSec?: number,
): string;
export function withForegroundServerTimeout(
  command: readonly string[],
  timeoutSec?: number,
): string[];
export function withForegroundServerTimeout(
  command: string | readonly string[],
  timeoutSec: number = DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
): string | string[] {
  const sec = Math.max(1, Math.floor(timeoutSec));
  if (typeof command !== "string") {
    const joined = command.join(" ");
    if (!looksLikeForegroundLongLivedServer(joined)) {
      return [...command];
    }
    if (command[0]?.toLowerCase() === "timeout") {
      return [...command];
    }
    // Always go through bash -c so argv forms with shell metacharacters are safe
    // when later joined, and builtins like `cd` work under GNU timeout.
    return ["timeout", `${sec}s`, "bash", "-c", joined];
  }
  if (!looksLikeForegroundLongLivedServer(command)) {
    return command;
  }
  return `timeout ${sec}s bash -c ${shellSingleQuote(command)}`;
}

/**
 * Compact diagnostic string telling the agent how to verify HTTP without
 * blocking bash on a long-lived server.
 */
export function foregroundServerHangHint(command: string): string {
  return [
    "=== foreground server hang guard ===",
    `detected: ${truncateCmd(command)}`,
    "hint: long-lived servers never exit in foreground bash",
    FOREGROUND_SERVER_VERIFY_HINT,
    "action: prefer a self-contained probe script; OS reaps leftover process groups on bash exit",
    "=== end diagnostic ===",
  ].join("\n");
}
