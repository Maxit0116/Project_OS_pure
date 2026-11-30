import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  deleteGithubGraphFeature,
  loadGithubGraphStore,
  removeGithubGraphRelation,
  upsertGithubGraphFeature,
  upsertGithubGraphRelation,
} from "./github-graph-store.js";

describe("github-graph-store", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "pos-gh-store-"));
    roots.push(root);
    return root;
  }

  it("returns empty document when missing", () => {
    const root = tempRoot();
    const doc = loadGithubGraphStore(root);
    expect(doc.features).toEqual([]);
    expect(doc.relations).toEqual([]);
    expect(doc.version).toBe("0.1.0");
  });

  it("persists features and relations across reload", () => {
    const root = tempRoot();
    upsertGithubGraphFeature(root, {
      id: "feat:auth",
      title: "Auth",
      status: "active",
    });
    upsertGithubGraphRelation(root, {
      id: "rel:1",
      kind: "feature-implemented-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "branch",
      toKey: "alice/auth",
      source: "user",
      stale: false,
    });

    const reloaded = loadGithubGraphStore(root);
    expect(reloaded.features).toHaveLength(1);
    expect(reloaded.features[0]?.title).toBe("Auth");
    expect(reloaded.relations).toHaveLength(1);
    expect(reloaded.updatedAt).toBeTruthy();
  });

  it("overwrites a feature in place on rename / status / re-parent", () => {
    const root = tempRoot();
    upsertGithubGraphFeature(root, {
      id: "feat:auth",
      title: "Auth",
      status: "planned",
    });
    upsertGithubGraphFeature(root, {
      id: "feat:login",
      title: "Login",
      status: "planned",
    });
    // Rename + status + re-parent the same id.
    upsertGithubGraphFeature(root, {
      id: "feat:login",
      title: "Login & SSO",
      status: "active",
      parentFeatureId: "feat:auth",
      updatedAt: "2026-11-30T00:00:00.000Z",
    });

    const reloaded = loadGithubGraphStore(root);
    expect(reloaded.features).toHaveLength(2);
    const login = reloaded.features.find((item) => item.id === "feat:login");
    expect(login?.title).toBe("Login & SSO");
    expect(login?.status).toBe("active");
    expect(login?.parentFeatureId).toBe("feat:auth");
  });

  it("deduplicates same-endpoint relations on upsert", () => {
    const root = tempRoot();
    upsertGithubGraphRelation(root, {
      id: "rel:a",
      kind: "feature-implemented-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "branch",
      toKey: "alice/auth",
      source: "user",
      stale: false,
    });
    // Different id, same endpoints + kind -> replaces the prior edge.
    const next = upsertGithubGraphRelation(root, {
      id: "rel:b",
      kind: "feature-implemented-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "branch",
      toKey: "alice/auth",
      source: "import",
      stale: false,
    });
    expect(next.relations).toHaveLength(1);
    expect(next.relations[0]?.id).toBe("rel:b");
  });

  it("deletes feature and its feature-linked relations", () => {
    const root = tempRoot();
    upsertGithubGraphFeature(root, {
      id: "feat:auth",
      title: "Auth",
      status: "planned",
    });
    upsertGithubGraphRelation(root, {
      id: "rel:1",
      kind: "feature-implemented-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "branch",
      toKey: "alice/auth",
      source: "user",
      stale: false,
    });
    upsertGithubGraphRelation(root, {
      id: "rel:cp",
      kind: "commit-parent",
      fromType: "commit",
      fromKey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      toType: "commit",
      toKey: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      source: "git",
      stale: false,
    });

    const next = deleteGithubGraphFeature(root, "feat:auth");
    expect(next.features).toHaveLength(0);
    expect(next.relations.map((rel) => rel.id)).toEqual(["rel:cp"]);
  });

  it("removes a single relation by id without touching others", () => {
    const root = tempRoot();
    upsertGithubGraphRelation(root, {
      id: "rel:1",
      kind: "feature-implemented-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "branch",
      toKey: "alice/auth",
      source: "user",
      stale: false,
    });
    upsertGithubGraphRelation(root, {
      id: "rel:2",
      kind: "feature-reviewed-by",
      fromType: "feature",
      fromKey: "feat:auth",
      toType: "pr",
      toKey: "12",
      source: "user",
      stale: false,
    });

    const next = removeGithubGraphRelation(root, "rel:1");
    expect(next.relations.map((rel) => rel.id)).toEqual(["rel:2"]);
  });
});
