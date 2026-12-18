import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  TeamBoardDocumentSchema,
  emptyTeamBoardDocument,
  type TeamBoardDocument,
} from "../../contracts/team-board.js";
import { teamBoardPath } from "./paths.js";

export function readTeamBoard(workspaceRoot: string): TeamBoardDocument {
  const path = teamBoardPath(workspaceRoot);
  if (!existsSync(path)) return emptyTeamBoardDocument();
  try {
    return TeamBoardDocumentSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return emptyTeamBoardDocument();
  }
}

export function writeTeamBoard(
  workspaceRoot: string,
  document: TeamBoardDocument,
): TeamBoardDocument {
  const parsed = TeamBoardDocumentSchema.parse(document);
  const path = teamBoardPath(workspaceRoot);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return parsed;
}
