import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DIAGRAM_DESIGN_SKILL_ID,
  type DiagramSkillPackStatus,
  type EnsureDiagramDesignSkillResult,
} from "../../contracts/diagram-graph.js";
import { ensureUnifiedDiagramStyle } from "./diagram-store.js";
import { diagramSkillDir } from "./paths.js";
import {
  UNIFIED_DIAGRAM_STYLE_GUIDE,
} from "./unified-style-guide.js";

/** Pinned upstream `cathrynlavery/diagram-design` commit for deterministic installs. */
export const UPSTREAM_DIAGRAM_DESIGN_PINNED_REF =
  "f2013f5efdaedc65706aaf4fecedce7687c1223e";

function resolveUpstreamTarballUrl(): string {
  const ref =
    process.env.PROJECTOS_DIAGRAM_DESIGN_REF?.trim() ||
    UPSTREAM_DIAGRAM_DESIGN_PINNED_REF;
  return `https://codeload.github.com/cathrynlavery/diagram-design/tar.gz/${ref}`;
}
const MAX_EXAMPLE_BYTES = 120_000;

export type EnsureDiagramDesignSkillPackOptions = {
  workspaceRoot: string;
  /** Local mirror of skills/diagram-design (optional offline source). */
  vendorRoot?: string | undefined;
  /** Override fetch for tests. */
  fetchImpl?: typeof fetch | undefined;
  /** Skip network; only vendor/fixture. */
  offline?: boolean | undefined;
};

function skillStatus(workspaceRoot: string): DiagramSkillPackStatus {
  const dir = diagramSkillDir(workspaceRoot);
  const skillFile = join(dir, "SKILL.md");
  const refs = join(dir, "references");
  const installed = existsSync(skillFile);
  const hasReferences = installed && existsSync(refs);
  let version: string | undefined;
  if (installed) {
    try {
      const raw = readFileSync(skillFile, "utf8");
      const match = raw.match(/metadata:\s*\n\s*version:\s*["']?([^"'\n]+)/);
      version = match?.[1]?.trim();
    } catch {
      /* ignore */
    }
  }
  return {
    installed,
    skillId: DIAGRAM_DESIGN_SKILL_ID,
    hasReferences,
    ...(version ? { version } : {}),
  };
}

function copyTree(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dest, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      copyTree(from, to);
      continue;
    }
    if (!entry.isFile()) continue;
    const size = statSync(from).size;
    const normalized = from.replaceAll("\\", "/");
    if (
      size > MAX_EXAMPLE_BYTES &&
      normalized.includes("/assets/example")
    ) {
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
  }
}

async function extractSkillFromTarball(
  buffer: Buffer,
  destDir: string,
): Promise<void> {
  const staging = join(
    tmpdir(),
    `projectos-diagram-design-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(staging, { recursive: true });
  const tarballPath = join(staging, "pack.tar.gz");
  writeFileSync(tarballPath, buffer);

  const { spawnSync } = await import("node:child_process");
  const result = spawnSync("tar", ["-xzf", tarballPath, "-C", staging], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    rmSync(staging, { recursive: true, force: true });
    throw new Error(
      `Failed to extract diagram-design skill pack: ${result.stderr || result.stdout || "tar error"}`,
    );
  }
  const topDir = readdirSync(staging, { withFileTypes: true }).find(
    (entry) =>
      entry.isDirectory() &&
      existsSync(join(staging, entry.name, "skills", "diagram-design", "SKILL.md")),
  );
  const extracted = topDir
    ? join(staging, topDir.name, "skills", "diagram-design")
    : join(staging, "diagram-design-main", "skills", "diagram-design");
  if (!existsSync(join(extracted, "SKILL.md"))) {
    rmSync(staging, { recursive: true, force: true });
    throw new Error("diagram-design tarball missing skills/diagram-design/SKILL.md");
  }
  if (existsSync(destDir)) rmSync(destDir, { recursive: true, force: true });
  copyTree(extracted, destDir);
  rmSync(staging, { recursive: true, force: true });
}

async function downloadSkillPack(
  destDir: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await fetchImpl(resolveUpstreamTarballUrl(), {
    headers: { Accept: "application/octet-stream" },
  });
  if (!response.ok) {
    throw new Error(
      `Failed to download diagram-design skill pack (${response.status})`,
    );
  }
  const arrayBuffer = await response.arrayBuffer();
  await extractSkillFromTarball(Buffer.from(arrayBuffer), destDir);
}

/**
 * Ensure the full diagram-design skill tree is present under
 * `.projectos/skills/community.diagram-design/`.
 */
export async function ensureDiagramDesignSkillPack(
  options: EnsureDiagramDesignSkillPackOptions,
): Promise<EnsureDiagramDesignSkillResult> {
  const current = skillStatus(options.workspaceRoot);
  if (current.installed && current.hasReferences) {
    ensureUnifiedDiagramStyle(options.workspaceRoot);
    return { status: skillStatus(options.workspaceRoot), installedNow: false };
  }

  const dest = diagramSkillDir(options.workspaceRoot);
  mkdirSync(dirname(dest), { recursive: true });

  if (options.vendorRoot && existsSync(join(options.vendorRoot, "SKILL.md"))) {
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
    copyTree(options.vendorRoot, dest);
    ensureUnifiedDiagramStyle(options.workspaceRoot);
    return { status: skillStatus(options.workspaceRoot), installedNow: true };
  }

  if (options.offline) {
    throw new Error(
      "diagram-design skill pack is missing and offline ensure was requested",
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  await downloadSkillPack(dest, fetchImpl);
  ensureUnifiedDiagramStyle(options.workspaceRoot);
  return { status: skillStatus(options.workspaceRoot), installedNow: true };
}

export function getDiagramSkillPackStatus(
  workspaceRoot: string,
): DiagramSkillPackStatus {
  return skillStatus(workspaceRoot);
}

/** Test helper: write a minimal skill pack fixture. */
export function writeMinimalDiagramSkillPack(destDir: string): void {
  mkdirSync(join(destDir, "references"), { recursive: true });
  writeFileSync(
    join(destDir, "SKILL.md"),
    `---
name: diagram-design
description: Create branded diagrams as HTML/SVG.
metadata:
  version: "2.6-fixture"
---

# Diagram Design (fixture)

Create one self-contained HTML file with inline SVG.
`,
    "utf8",
  );
  writeFileSync(
    join(destDir, "references", "style-guide.md"),
    `${UNIFIED_DIAGRAM_STYLE_GUIDE}\n`,
    "utf8",
  );
}
