import { join } from "node:path";

export function teamCooperationDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".projectos", "team");
}

export function teamCooperationStatePath(workspaceRoot: string): string {
  return join(teamCooperationDir(workspaceRoot), "state.json");
}

export function teamCollaborationChatPath(workspaceRoot: string): string {
  return join(teamCooperationDir(workspaceRoot), "chat.json");
}
