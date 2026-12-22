import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

import type {
  DomainPlaybook,
  SpecialistLanguage,
  SpecialistPlaybookState,
  TopicCoverage,
  TopicStatus,
} from "../../contracts/domain-playbook.js";
import { loc } from "./registry.js";

export const SNOOZE_AFTER_IGNORES = 2;

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".projectos",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
  ".cache",
]);
const MAX_FILES = 4_000;
const MAX_DEPTH = 8;

/** Bounded workspace walk; returns lowercase workspace-relative paths. */
export function scanWorkspaceEvidence(workspaceRoot: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (out.length >= MAX_FILES || depth > MAX_DEPTH) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_FILES) return;
      if (entry.name.startsWith(".") && entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        out.push(relative(workspaceRoot, full).split("\\").join("/").toLowerCase());
      }
    }
  };
  walk(workspaceRoot, 0);
  return out;
}

const RESOLVED: ReadonlySet<TopicStatus> = new Set([
  "decided",
  "defaulted",
  "covered",
  "not_needed",
]);
const DEP_SATISFIED: ReadonlySet<TopicStatus> = new Set([
  "decided",
  "defaulted",
  "covered",
  "not_needed",
  "deferred",
]);

export interface CoverageResult {
  topics: TopicCoverage[];
  counts: { total: number; resolved: number; gap: number; resolvedPercent: number };
}

export function computeCoverage(
  playbook: DomainPlaybook,
  state: SpecialistPlaybookState,
  evidencePaths: readonly string[],
  language: SpecialistLanguage,
): CoverageResult {
  const byId = new Map(playbook.topics.map((topic) => [topic.id, topic]));
  const memo = new Map<string, TopicCoverage>();

  const compute = (topicId: string): TopicCoverage => {
    const cached = memo.get(topicId);
    if (cached) return cached;
    const topic = byId.get(topicId)!;
    const base = {
      topicId,
      title: loc(topic.title, language),
      phase: topic.phase,
      decisionClass: topic.decisionClass,
      evidencePaths: [] as string[],
    };
    let result: TopicCoverage;

    const decision = state.decisions[topicId];
    if (decision) {
      const status: TopicStatus =
        decision.kind === "not_needed"
          ? "not_needed"
          : decision.kind === "deferred"
            ? "deferred"
            : decision.decidedBy === "agent_default" && !decision.acknowledged
              ? "defaulted"
              : "decided";
      result = { ...base, status, decision };
    } else {
      const hits = evidencePaths.filter((path) =>
        topic.evidenceHints.some((hint) => path.includes(hint)),
      );
      if (hits.length > 0) {
        result = { ...base, status: "covered", evidencePaths: hits.slice(0, 3) };
      } else if (
        topic.dependsOn.some((dep) => !DEP_SATISFIED.has(compute(dep).status))
      ) {
        result = { ...base, status: "blocked" };
      } else if ((state.ignoreCounts[topicId] ?? 0) >= SNOOZE_AFTER_IGNORES) {
        result = { ...base, status: "snoozed" };
      } else {
        result = { ...base, status: "gap" };
      }
    }
    memo.set(topicId, result);
    return result;
  };

  const topics = playbook.topics.map((topic) => compute(topic.id));
  const total = topics.length;
  const resolved = topics.filter((topic) => RESOLVED.has(topic.status)).length;
  const gap = topics.filter((topic) => topic.status === "gap").length;
  return {
    topics,
    counts: {
      total,
      resolved,
      gap,
      resolvedPercent: total === 0 ? 0 : Math.round((resolved / total) * 100),
    },
  };
}
