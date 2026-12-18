import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type DiagramVerificationResult = {
  ok: boolean;
  /** Structural errors from built-in JS checks (truncation, missing viewBox, brand leaks). */
  structuralIssues: string[];
  /** Findings from upstream `scripts/self_check.py`. */
  selfCheckIssues: string[];
  /** Findings from upstream `scripts/verify_geometry.py`. */
  geometryIssues: string[];
  /** Combined list of all issues, capped for repair prompts. */
  allIssues: string[];
  /** True when at least one upstream Python checker actually executed. */
  pythonChecked: boolean;
  /** True when Python was not found on PATH (graceful degradation). */
  pythonUnavailable: boolean;
};

const FORBIDDEN_BRAND_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bdiagram\s+design\b/i, label: "upstream brand text 'Diagram Design'" },
  { pattern: /\bmade\s+with\s+diagram/i, label: "tool credit 'Made with Diagram…'" },
  { pattern: /\bdiagramdesign\.dev\b/i, label: "upstream URL 'diagramdesign.dev'" },
  { pattern: /#bf4520\b/i, label: "upstream burnt-tangerine color #bf4520" },
  { pattern: /#f08a59\b/i, label: "upstream dark-tangerine color #f08a59" },
  { pattern: /#2d3142\b/i, label: "upstream default slate-paper color #2d3142" },
];

const SCRIPT_TIMEOUT_MS = 10_000;
const MAX_ISSUES_IN_SUMMARY = 30;

function runStructuralChecks(html: string): string[] {
  const issues: string[] = [];
  const trimmed = html.trim();
  if (!trimmed) {
    issues.push("Document is empty.");
    return issues;
  }
  if (!/<html[\s>]/i.test(trimmed) || !/<\/html>/i.test(trimmed)) {
    issues.push("HTML document is incomplete (missing <html> or closing </html> — possibly truncated).");
  }
  const svgOpen = /<svg\b[^>]*>/i.exec(trimmed);
  if (!svgOpen || !/<\/svg>/i.test(trimmed)) {
    issues.push("Missing complete inline <svg>...</svg> element.");
  } else if (!/\bviewBox\s*=\s*["'][^"']+["']/i.test(svgOpen[0])) {
    issues.push("Root <svg> is missing a viewBox attribute.");
  }
  for (const { pattern, label } of FORBIDDEN_BRAND_PATTERNS) {
    if (pattern.test(trimmed)) {
      issues.push(`Remove ${label}; use Project OS tech tokens from references/style-guide.md.`);
    }
  }
  return issues;
}

function parseScriptFindings(stdout: string, stderr: string, exitCode: number | null): string[] {
  const combined = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^Summary:\s*\d+\s+file\(s\)\s+checked,\s*0\s+finding/i.test(line))
    .filter((line) => !/^OK\s+/i.test(line));
  if (combined.length > 0) return combined;
  if (exitCode !== 0) {
    return [`Checker exited with code ${exitCode ?? "unknown"}.`];
  }
  return [];
}

function runPythonChecker(
  scriptPath: string,
  targetHtmlPath: string,
  cwd: string,
): { issues: string[]; ran: boolean; unavailable: boolean } {
  if (!existsSync(scriptPath)) {
    return { issues: [], ran: false, unavailable: false };
  }
  const result = spawnSync("python3", [scriptPath, targetHtmlPath], {
    cwd,
    encoding: "utf8",
    timeout: SCRIPT_TIMEOUT_MS,
  });
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { issues: [], ran: false, unavailable: true };
    }
    if (code === "ETIMEDOUT") {
      return {
        issues: [`Checker ${scriptPath} timed out after ${SCRIPT_TIMEOUT_MS}ms.`],
        ran: true,
        unavailable: false,
      };
    }
    return { issues: [], ran: false, unavailable: false };
  }
  if (result.status === 0) {
    return { issues: [], ran: true, unavailable: false };
  }
  return {
    issues: parseScriptFindings(result.stdout ?? "", result.stderr ?? "", result.status),
    ran: true,
    unavailable: false,
  };
}

/**
 * Verify a generated self-contained diagram HTML file using built-in structural
 * checks plus the upstream `self_check.py` and `verify_geometry.py` helpers
 * (pure Python stdlib, no third-party dependencies).
 */
export function verifyDiagramHtml(
  html: string,
  skillDir: string,
  slug = "diagram",
): DiagramVerificationResult {
  const structuralIssues = runStructuralChecks(html);
  const selfCheckPath = join(skillDir, "scripts", "self_check.py");
  const geometryPath = join(skillDir, "scripts", "verify_geometry.py");
  const hasAnyScript = existsSync(selfCheckPath) || existsSync(geometryPath);

  let selfCheckIssues: string[] = [];
  let geometryIssues: string[] = [];
  let pythonChecked = false;
  let pythonUnavailable = false;

  if (hasAnyScript && structuralIssues.length === 0) {
    const safeSlug = slug.replace(/[^a-z0-9-]/gi, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "diagram";
    const staging = mkdtempSync(join(tmpdir(), "projectos-diagram-verify-"));
    const target = join(staging, `${safeSlug}.html`);
    try {
      writeFileSync(target, html, "utf8");
      const selfRes = runPythonChecker(selfCheckPath, target, skillDir);
      if (selfRes.unavailable) {
        pythonUnavailable = true;
      } else {
        pythonChecked = pythonChecked || selfRes.ran;
        selfCheckIssues = selfRes.issues;
        const geoRes = runPythonChecker(geometryPath, target, skillDir);
        if (geoRes.unavailable) {
          pythonUnavailable = true;
        } else {
          pythonChecked = pythonChecked || geoRes.ran;
          geometryIssues = geoRes.issues;
        }
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  const allIssues = [
    ...structuralIssues.map((msg) => `[structure] ${msg}`),
    ...selfCheckIssues.map((msg) => `[self_check] ${msg}`),
    ...geometryIssues.map((msg) => `[geometry] ${msg}`),
  ].slice(0, MAX_ISSUES_IN_SUMMARY);

  return {
    ok: allIssues.length === 0,
    structuralIssues,
    selfCheckIssues,
    geometryIssues,
    allIssues,
    pythonChecked,
    pythonUnavailable,
  };
}
