import { existsSync, mkdirSync, readFileSync } from "node:fs";
import {
  CollaborationChatDocumentSchema,
  TeamCooperationDocumentSchema,
  emptyCollaborationChatDocument,
  emptyTeamCooperationDocument,
  type CollaborationChatDocument,
  type TeamCooperationDocument,
} from "../../contracts/team-cooperation.js";
import {
  createDurableFilePersistencePrimitives,
  writeDurableTextReplacing,
} from "../../persistence/durable-file.js";
import {
  teamCollaborationChatPath,
  teamCooperationDir,
  teamCooperationStatePath,
} from "./paths.js";

const persistence = createDurableFilePersistencePrimitives();

function ensureTeamDir(workspaceRoot: string): void {
  mkdirSync(teamCooperationDir(workspaceRoot), { recursive: true });
}

function writeJsonAtomic(path: string, value: unknown): void {
  writeDurableTextReplacing(
    path,
    `${JSON.stringify(value, null, 2)}\n`,
    persistence,
  );
}

export function readTeamCooperation(
  workspaceRoot: string,
  projectId?: string,
): TeamCooperationDocument {
  const path = teamCooperationStatePath(workspaceRoot);
  if (!existsSync(path)) {
    return emptyTeamCooperationDocument(projectId);
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const parsed = TeamCooperationDocumentSchema.parse(raw);
    return ensureLocalSelf(parsed, projectId);
  } catch {
    return emptyTeamCooperationDocument(projectId);
  }
}

export function writeTeamCooperation(
  workspaceRoot: string,
  document: TeamCooperationDocument,
): TeamCooperationDocument {
  const normalized = TeamCooperationDocumentSchema.parse({
    ...document,
    updatedAt: new Date().toISOString(),
  });
  ensureTeamDir(workspaceRoot);
  writeJsonAtomic(teamCooperationStatePath(workspaceRoot), normalized);
  return normalized;
}

export function readCollaborationChat(
  workspaceRoot: string,
): CollaborationChatDocument {
  const path = teamCollaborationChatPath(workspaceRoot);
  if (!existsSync(path)) return emptyCollaborationChatDocument();
  try {
    return CollaborationChatDocumentSchema.parse(
      JSON.parse(readFileSync(path, "utf8")),
    );
  } catch {
    return emptyCollaborationChatDocument();
  }
}

export function writeCollaborationChat(
  workspaceRoot: string,
  document: CollaborationChatDocument,
): CollaborationChatDocument {
  const normalized = CollaborationChatDocumentSchema.parse({
    ...document,
    updatedAt: new Date().toISOString(),
  });
  ensureTeamDir(workspaceRoot);
  writeJsonAtomic(teamCollaborationChatPath(workspaceRoot), normalized);
  return normalized;
}

function ensureLocalSelf(
  document: TeamCooperationDocument,
  projectId?: string,
): TeamCooperationDocument {
  const hasSelf = document.roster.some(
    (person) => person.isSelf || person.id === "person_me",
  );
  if (hasSelf) {
    return {
      ...document,
      projectId: document.projectId ?? projectId,
      roster: document.roster.map((person) =>
        person.id === "person_me" || person.isSelf
          ? { ...person, isSelf: true }
          : person,
      ),
    };
  }
  const empty = emptyTeamCooperationDocument(projectId ?? document.projectId);
  return {
    ...document,
    projectId: document.projectId ?? projectId,
    roster: [...empty.roster, ...document.roster],
    activePersonId: document.activePersonId || empty.activePersonId,
  };
}
