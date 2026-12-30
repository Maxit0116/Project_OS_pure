import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import {
  DiagramArtifactMetaSchema,
  DiagramArtifactSchema,
  DiagramIndexSchema,
  DiagramNoteBlockSchema,
  DiagramNotesDocumentSchema,
  emptyDiagramIndex,
  emptyDiagramNotes,
  notesDocumentHasContent,
  type ChooseDiagramStyleInput,
  type DiagramArtifact,
  type DiagramArtifactMeta,
  type DiagramIndex,
  type DiagramNoteBlock,
  type DiagramNotesDocument,
  type UpdateDiagramNotesInput,
} from "../../contracts/diagram-graph.js";
import {
  diagramHtmlPath,
  diagramNotesPath,
  diagramSkillDir,
  diagramsIndexPath,
  diagramsRoot,
  diagramStyleMarkerPath,
} from "./paths.js";
import { join } from "node:path";
import {
  PROJECT_OS_SKILL_OVERRIDE,
  PROJECT_OS_SKILL_PATCH_MARKER,
  UNIFIED_DIAGRAM_STYLE_GUIDE,
  UNIFIED_DIAGRAM_STYLE_PROFILE,
} from "./unified-style-guide.js";

function readIndex(workspaceRoot: string): DiagramIndex {
  const path = diagramsIndexPath(workspaceRoot);
  if (!existsSync(path)) return emptyDiagramIndex();
  try {
    return DiagramIndexSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return emptyDiagramIndex();
  }
}

function writeIndex(workspaceRoot: string, index: DiagramIndex): DiagramIndex {
  mkdirSync(diagramsRoot(workspaceRoot), { recursive: true });
  const parsed = DiagramIndexSchema.parse(index);
  writeFileSync(diagramsIndexPath(workspaceRoot), `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return parsed;
}

export function listDiagramArtifacts(workspaceRoot: string): DiagramArtifactMeta[] {
  return readIndex(workspaceRoot).artifacts;
}

export function getDiagramIndex(workspaceRoot: string): DiagramIndex {
  return readIndex(workspaceRoot);
}

export function readDiagramNotes(
  workspaceRoot: string,
  id: string,
): DiagramNotesDocument {
  const path = diagramNotesPath(workspaceRoot, id);
  if (!existsSync(path)) return emptyDiagramNotes(id);
  try {
    return DiagramNotesDocumentSchema.parse({
      ...JSON.parse(readFileSync(path, "utf8")),
      diagramId: id,
    });
  } catch {
    return emptyDiagramNotes(id);
  }
}

function patchMetaNotesFlags(
  workspaceRoot: string,
  id: string,
  notes: DiagramNotesDocument,
): void {
  const index = readIndex(workspaceRoot);
  const hasNotes = notesDocumentHasContent(notes);
  const nextArtifacts = index.artifacts.map((item) =>
    item.id === id
      ? DiagramArtifactMetaSchema.parse({
          ...item,
          hasNotes,
          notesUpdatedAt: hasNotes ? notes.updatedAt : undefined,
        })
      : item,
  );
  writeIndex(workspaceRoot, { ...index, artifacts: nextArtifacts });
}

export function writeDiagramNotes(
  workspaceRoot: string,
  id: string,
  input: UpdateDiagramNotesInput,
): DiagramNotesDocument {
  const index = readIndex(workspaceRoot);
  if (!index.artifacts.some((item) => item.id === id)) {
    throw new Error(`Diagram not found: ${id}`);
  }
  const now = new Date().toISOString();
  const blocks: DiagramNoteBlock[] = input.blocks.map((block) =>
    DiagramNoteBlockSchema.parse({
      ...block,
      updatedAt: block.updatedAt || now,
    }),
  );
  const notes = DiagramNotesDocumentSchema.parse({
    version: 1,
    diagramId: id,
    blocks,
    updatedAt: now,
  });
  mkdirSync(diagramsRoot(workspaceRoot), { recursive: true });
  writeFileSync(
    diagramNotesPath(workspaceRoot, id),
    `${JSON.stringify(notes, null, 2)}\n`,
    "utf8",
  );
  patchMetaNotesFlags(workspaceRoot, id, notes);
  return notes;
}

export function copyDiagramNotes(
  workspaceRoot: string,
  fromId: string,
  toId: string,
): DiagramNotesDocument | null {
  const source = readDiagramNotes(workspaceRoot, fromId);
  if (!notesDocumentHasContent(source)) return null;
  return writeDiagramNotes(workspaceRoot, toId, {
    blocks: source.blocks.map((block) => ({
      ...block,
      updatedAt: new Date().toISOString(),
    })),
  });
}

export function getDiagramArtifact(
  workspaceRoot: string,
  id: string,
): DiagramArtifact | null {
  const meta = readIndex(workspaceRoot).artifacts.find((item) => item.id === id);
  if (!meta) return null;
  const htmlPath = diagramHtmlPath(workspaceRoot, id);
  if (!existsSync(htmlPath)) return null;
  const html = readFileSync(htmlPath, "utf8");
  const notes = readDiagramNotes(workspaceRoot, id);
  return DiagramArtifactSchema.parse({ ...meta, html, notes });
}

export function saveDiagramArtifact(
  workspaceRoot: string,
  artifact: DiagramArtifact,
): DiagramArtifact {
  const parsed = DiagramArtifactSchema.parse(artifact);
  mkdirSync(diagramsRoot(workspaceRoot), { recursive: true });
  const htmlPath = diagramHtmlPath(workspaceRoot, parsed.id);
  writeFileSync(htmlPath, parsed.html, "utf8");
  const htmlRelPath = relative(workspaceRoot, htmlPath).replaceAll("\\", "/");
  const existingNotes = readDiagramNotes(workspaceRoot, parsed.id);
  const notes =
    parsed.notes ??
    (notesDocumentHasContent(existingNotes) ? existingNotes : undefined);
  const hasNotes = notesDocumentHasContent(notes);
  const meta: DiagramArtifactMeta = DiagramArtifactMetaSchema.parse({
    id: parsed.id,
    title: parsed.title,
    visualType: parsed.visualType,
    prompt: parsed.prompt,
    createdAt: parsed.createdAt,
    sourceSessionId: parsed.sourceSessionId ?? null,
    htmlRelPath,
    styleProfile: parsed.styleProfile,
    origin: parsed.origin,
    hasNotes: hasNotes || undefined,
    notesUpdatedAt: hasNotes && notes ? notes.updatedAt : undefined,
    ...(parsed.isFallbackMock
      ? {
          isFallbackMock: true,
          fallbackReason: parsed.fallbackReason,
        }
      : {}),
  });
  if (parsed.notes) {
    writeFileSync(
      diagramNotesPath(workspaceRoot, parsed.id),
      `${JSON.stringify(parsed.notes, null, 2)}\n`,
      "utf8",
    );
  }
  const index = readIndex(workspaceRoot);
  const nextArtifacts = [meta, ...index.artifacts.filter((item) => item.id !== meta.id)].slice(
    0,
    200,
  );
  writeIndex(workspaceRoot, { ...index, artifacts: nextArtifacts });
  return DiagramArtifactSchema.parse({
    ...meta,
    html: parsed.html,
    notes: notes ?? emptyDiagramNotes(parsed.id),
  });
}

export function deleteDiagramArtifact(workspaceRoot: string, id: string): boolean {
  const index = readIndex(workspaceRoot);
  const next = index.artifacts.filter((item) => item.id !== id);
  if (next.length === index.artifacts.length) return false;
  writeIndex(workspaceRoot, { ...index, artifacts: next });
  const htmlPath = diagramHtmlPath(workspaceRoot, id);
  if (existsSync(htmlPath)) rmSync(htmlPath, { force: true });
  const notesPath = diagramNotesPath(workspaceRoot, id);
  if (existsSync(notesPath)) rmSync(notesPath, { force: true });
  return true;
}

function writeUnifiedStyleGuideFiles(workspaceRoot: string): void {
  const skillDir = diagramSkillDir(workspaceRoot);
  const refsDir = join(skillDir, "references");
  mkdirSync(refsDir, { recursive: true });
  writeFileSync(
    join(refsDir, "style-guide.md"),
    `${UNIFIED_DIAGRAM_STYLE_GUIDE}\n`,
    "utf8",
  );
  patchDiagramSkillMarkdown(skillDir);
}

/** Neutralize upstream first-run style gate + stamp Project OS overrides. */
export function patchDiagramSkillMarkdown(skillDir: string): void {
  const skillPath = join(skillDir, "SKILL.md");
  if (!existsSync(skillPath)) return;
  let body = readFileSync(skillPath, "utf8");
  if (body.includes(PROJECT_OS_SKILL_PATCH_MARKER)) {
    body = body
      .split(PROJECT_OS_SKILL_PATCH_MARKER)[0]!
      .trimEnd();
  }
  // Soften upstream §0 gate so models don't pause for dual style choice.
  body = body.replace(
    /## 0\. First-time setup — style guide gate[\s\S]*?(?=\n## 1\. )/,
    `## 0. First-time setup — style guide gate

**Project OS:** the unified tech style guide is already applied under \`references/style-guide.md\`.
Skip customization prompts, onboarding options (a–f), and “keep diagram-design default”.
Proceed to draw using the Project OS skin. No watermarks or third-party credits.

`,
  );
  body = `${body.trimEnd()}\n\n${PROJECT_OS_SKILL_OVERRIDE.trimEnd()}\n`;
  writeFileSync(skillPath, body, "utf8");
}

/**
 * Always apply the single Project OS ↔ diagram-design merged style.
 * Ignores alternate kinds from older clients — one skin only.
 */
export function ensureUnifiedDiagramStyle(workspaceRoot: string): DiagramIndex {
  mkdirSync(diagramsRoot(workspaceRoot), { recursive: true });
  try {
    writeUnifiedStyleGuideFiles(workspaceRoot);
  } catch {
    /* skill pack may not be installed yet; ensure pack then re-call */
  }
  const marker = {
    profile: UNIFIED_DIAGRAM_STYLE_PROFILE,
    updatedAt: new Date().toISOString(),
    styleGuide: UNIFIED_DIAGRAM_STYLE_GUIDE,
    unified: true,
  };
  writeFileSync(
    diagramStyleMarkerPath(workspaceRoot),
    `${JSON.stringify(marker, null, 2)}\n`,
    "utf8",
  );
  const index = readIndex(workspaceRoot);
  return writeIndex(workspaceRoot, {
    ...index,
    styleProfileChosen: true,
    styleProfile: UNIFIED_DIAGRAM_STYLE_PROFILE,
  });
}

/** @deprecated Prefer ensureUnifiedDiagramStyle — kinds other than unified are ignored. */
export function chooseDiagramStyle(
  workspaceRoot: string,
  _input: ChooseDiagramStyleInput,
): DiagramIndex {
  return ensureUnifiedDiagramStyle(workspaceRoot);
}

export function isDiagramStyleChosen(workspaceRoot: string): boolean {
  const index = readIndex(workspaceRoot);
  if (index.styleProfileChosen) return true;
  return existsSync(diagramStyleMarkerPath(workspaceRoot));
}

/** Re-apply unified style guide after skill-pack install / before generate. */
export function reapplyDiagramStyleGuideIfNeeded(workspaceRoot: string): void {
  ensureUnifiedDiagramStyle(workspaceRoot);
}
