/**
 * Milestone X12-B — AuditTrail & privacy purge unit tests.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  recordAuditTrailEvent,
  redactAuditText,
} from "../../audit.js";
import {
  createAuditTrail,
  isInsideProjectOsDir,
  purgeLocalPrivacyData,
  resolveProjectOsBase,
} from "../audit-trail.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("AuditTrail", () => {
  it("appends redacted JSONL records and round-trips through read/export", () => {
    const directory = mkdtempSync(join(tmpdir(), "pos-x12b-audit-"));
    roots.push(directory);
    const trail = createAuditTrail({ directory });
    const secret = `sk-${"a".repeat(32)}`;

    const written = trail.append({
      runId: "run_1",
      action: "command",
      summary: `ran npm test with key ${secret}`,
      paths: ["src/a.ts"],
      exitCode: 0,
      meta: { tool: "shell", token: secret },
    });

    expect(written.summary).not.toContain(secret);
    expect(written.summary).toContain("<REDACTED:API_KEY>");
    expect(JSON.stringify(written.meta)).not.toContain(secret);

    trail.append({
      runId: "run_1",
      action: "file_edit",
      summary: "edited src/a.ts",
      paths: ["src/a.ts"],
    });
    trail.append({
      runId: "run_1",
      action: "approval",
      summary: "allow shell",
    });
    trail.append({
      runId: "run_1",
      action: "error",
      summary: "boom",
      exitCode: 1,
    });

    const records = trail.read();
    expect(records).toHaveLength(4);
    expect(records.map((record) => record.action)).toEqual([
      "command",
      "file_edit",
      "approval",
      "error",
    ]);

    const jsonl = trail.exportJsonl();
    expect(jsonl.split("\n").filter(Boolean)).toHaveLength(4);
    expect(jsonl).not.toContain(secret);
    expect(trail.exportJson()).toContain('"runId": "run_1"');

    // Damaged lines are skipped by the reader.
    writeFileSync(
      trail.path,
      `${readFileSync(trail.path, "utf8")}not-json\n{"action":"command"}\n`,
      "utf8",
    );
    expect(trail.read()).toHaveLength(4);
  });

  it("wires through audit.ts helpers without leaking secrets", () => {
    const directory = mkdtempSync(join(tmpdir(), "pos-x12b-audit-wire-"));
    roots.push(directory);
    const secret = `ghp_${"b".repeat(36)}`;
    const record = recordAuditTrailEvent(directory, {
      runId: "run_wire",
      action: "approval",
      summary: `deny ${secret}`,
    });
    expect(record.summary).not.toContain(secret);
    expect(redactAuditText(`Denied ${secret}`)).not.toContain(secret);
  });
});

describe("purgeLocalPrivacyData", () => {
  it("refuses paths outside .projectos", () => {
    const outside = mkdtempSync(join(tmpdir(), "pos-x12b-purge-out-"));
    roots.push(outside);
    writeFileSync(join(outside, "keep.txt"), "nope", "utf8");
    const result = purgeLocalPrivacyData(outside, { dryRun: false });
    expect(result.refused).toMatch(/refused/i);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
    expect(isInsideProjectOsDir(outside)).toBe(false);
  });

  it("dry-runs and then deletes sessions/trajectories/audit/rag caches under .projectos", () => {
    const workspace = mkdtempSync(join(tmpdir(), "pos-x12b-purge-ws-"));
    roots.push(workspace);
    const projectOs = join(workspace, ".projectos");
    mkdirSync(join(projectOs, "sessions"), { recursive: true });
    mkdirSync(join(projectOs, "trajectories"), { recursive: true });
    mkdirSync(join(projectOs, "governance-audit"), { recursive: true });
    mkdirSync(join(projectOs, "cache", "rag"), { recursive: true });
    writeFileSync(join(projectOs, "sessions", "a.json"), "{}", "utf8");
    writeFileSync(join(projectOs, "trajectories", "t.jsonl"), "{}\n", "utf8");
    writeFileSync(
      join(projectOs, "governance-audit", "approvals.jsonl"),
      "{}\n",
      "utf8",
    );
    writeFileSync(join(projectOs, "cache", "rag", "idx.bin"), "x", "utf8");
    writeFileSync(join(projectOs, "keep-config.json"), "{}", "utf8");

    expect(resolveProjectOsBase(workspace)).toBe(projectOs);
    expect(isInsideProjectOsDir(projectOs)).toBe(true);

    const dry = purgeLocalPrivacyData(workspace, { dryRun: true });
    expect(dry.refused).toBeNull();
    expect(dry.dryRun).toBe(true);
    expect(dry.deleted.length).toBeGreaterThan(0);
    expect(existsSync(join(projectOs, "sessions", "a.json"))).toBe(true);

    const live = purgeLocalPrivacyData(projectOs, {
      dryRun: false,
      include: ["sessions", "trajectories", "audit", "rag_caches"],
    });
    expect(live.refused).toBeNull();
    expect(existsSync(join(projectOs, "sessions"))).toBe(false);
    expect(existsSync(join(projectOs, "trajectories"))).toBe(false);
    expect(existsSync(join(projectOs, "governance-audit"))).toBe(false);
    expect(existsSync(join(projectOs, "cache", "rag"))).toBe(false);
    // Unrelated projectos config remains.
    expect(existsSync(join(projectOs, "keep-config.json"))).toBe(true);
  });
});
