import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  createEmptyChatSessionRecord,
  getChatSession,
  upsertChatSession,
} from "./chat-session-service.js";
import {
  getSessionWorkspaceDoc,
  mutateSessionWorkspace,
  setSessionWorkspacePrefs,
} from "./session-workspace-service.js";

describe("session-workspace-service", () => {
  it("persists a workspace and caches membership on the session head", () => {
    const workspaceRoot = mkdtempSync(join(tmpdir(), "session-workspaces-"));
    try {
      const record = createEmptyChatSessionRecord({
        title: "Auth login",
        messages: [
          {
            id: "m1",
            role: "user",
            content: "Build auth login",
            timestamp: new Date().toISOString(),
          },
        ],
      });
      record.head.classification = "topic";
      record.head.graphId = "g1";
      upsertChatSession(workspaceRoot, record);

      const doc = mutateSessionWorkspace(workspaceRoot, "g1", {
        op: "create",
        title: "Auth",
        sessionIds: [record.head.id],
      });
      expect(doc.workspaces).toHaveLength(1);
      expect(getSessionWorkspaceDoc(workspaceRoot, "g1").workspaces[0]?.title).toBe("Auth");
      expect(getChatSession(workspaceRoot, record.head.id)?.head.workspaceId).toBe(
        doc.workspaces[0]?.id,
      );

      setSessionWorkspacePrefs(workspaceRoot, { maxNestDepth: 5 });
    } finally {
      rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });
});
