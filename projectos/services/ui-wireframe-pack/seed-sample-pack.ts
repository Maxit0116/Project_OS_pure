/**
 * DEV ONLY wireframe sample — auto-seeded into every opened project while the
 * desktop app is unpackaged (`seedDevWireframeSample`).
 *
 * Before shipping a production build:
 * 1. Stop passing `seedDevWireframeSample: true` from projectOsService.
 * 2. Delete this module (and the seed script / docs note).
 * 3. Optionally wipe `wfp_sample_team_board` from local `.projectos/wireframes/`.
 */
import type {
  WireframePack,
  WireframeRegion,
  WireframeScreen,
} from "../../contracts/ui-wireframe-pack.js";
import { WIREFRAME_PACK_VISUAL_FAMILY } from "../../contracts/ui-wireframe-pack.js";
import {
  getWireframePack,
  persistWireframePackDraft,
  upsertWireframeGap,
} from "./pack-store.js";
import { renderL1WireframeHtml } from "./render-l1-html.js";

/** Stable id so re-seeding is idempotent and easy to spot in the rail. */
export const SAMPLE_WIREFRAME_PACK_ID = "wfp_sample_team_board";

function region(
  id: string,
  label: string,
  intentBrief: string,
  opts?: { fields?: string[]; cta?: string },
): WireframeRegion {
  return {
    id,
    label,
    intentBrief,
    fields: opts?.fields ?? [],
    ...(opts?.cta ? { cta: opts.cta } : {}),
  };
}

function screen(input: {
  id: string;
  title: string;
  role: WireframeScreen["role"];
  regions: WireframeRegion[];
  notes?: string;
}): WireframeScreen {
  return {
    id: input.id,
    title: input.title,
    role: input.role,
    htmlRelPath: `.projectos/wireframes/${SAMPLE_WIREFRAME_PACK_ID}/draft-screens/${input.id}.html`,
    html: renderL1WireframeHtml({
      title: input.title,
      role: input.role,
      regions: input.regions,
      annotated: true,
    }),
    regions: input.regions,
    notes: input.notes ?? "",
  };
}

/**
 * Rich demo pack: Team Board with List / Detail / Empty / Error.
 * Built for local UX walkthrough of rail, stage, notebook, freeze, and gaps.
 */
function buildSampleCoverHtml(title: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${title}</title>
<style>
  html,body{margin:0;height:100%;font-family:ui-sans-serif,system-ui,sans-serif;background:#f4f4f5;color:#18181b}
  .cover{min-height:100%;display:flex;flex-direction:column;justify-content:center;padding:48px 40px;box-sizing:border-box;background:linear-gradient(165deg,#fafafa 0%,#e4e4e7 100%)}
  .eyebrow{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#71717a;margin:0 0 12px}
  h1{margin:0 0 12px;font-size:28px;font-weight:650;letter-spacing:-.02em}
  p{margin:0;max-width:36rem;font-size:14px;line-height:1.55;color:#3f3f46}
  .meta{margin-top:28px;display:flex;flex-wrap:wrap;gap:8px}
  .chip{padding:4px 10px;border:1px solid #d4d4d8;border-radius:999px;font-size:11px;color:#52525b;background:#fff}
</style>
</head>
<body>
  <div class="cover">
    <p class="eyebrow">UI Wireframe Pack · Cover</p>
    <h1>${title}</h1>
    <p>Browse boards, open a detail, and cover empty / error states. Expand screens in the left rail to inspect each L1 wireframe.</p>
    <div class="meta">
      <span class="chip">4 screens</span>
      <span class="chip">List → Detail flow</span>
      <span class="chip">DEV sample</span>
    </div>
  </div>
</body>
</html>`;
}

export function buildSampleTeamBoardPack(now = new Date().toISOString()): WireframePack {
  const list = screen({
    id: "scr_list",
    title: "Team Board · List",
    role: "main",
    notes: "Primary landing screen — browse and create boards.",
    regions: [
      region("reg_top", "Top bar", "Product title + account / workspace switcher", {
        cta: "New board",
        fields: ["workspace name", "avatar menu"],
      }),
      region("reg_filters", "Filters", "Narrow the board list", {
        fields: ["search", "status filter", "owner filter"],
      }),
      region("reg_list", "Board list", "Scrollable primary collection of boards", {
        fields: ["board card", "last updated", "member count"],
        cta: "Open board",
      }),
      region("reg_footer", "Footer / secondary", "Secondary nav or status", {
        fields: ["help link"],
      }),
    ],
  });

  const detail = screen({
    id: "scr_detail",
    title: "Team Board · Detail",
    role: "main",
    notes: "Single board canvas with columns and cards.",
    regions: [
      region("reg_detail_header", "Board header", "Board title + share / settings", {
        cta: "Share",
        fields: ["board title", "members"],
      }),
      region("reg_columns", "Columns", "Kanban columns for workflow states", {
        fields: ["To do", "Doing", "Done"],
        cta: "Add column",
      }),
      region("reg_card", "Card detail peek", "Inline card summary when selected", {
        fields: ["card title", "assignee", "due date"],
        cta: "Open card",
      }),
    ],
  });

  const empty = screen({
    id: "scr_empty",
    title: "Team Board · Empty",
    role: "empty",
    notes: "Empty state when the workspace has no boards yet.",
    regions: [
      region("reg_empty", "Empty state", "Encourage creating the first board", {
        cta: "Create first board",
        fields: ["illustration stub", "short explanation"],
      }),
    ],
  });

  const error = screen({
    id: "scr_error",
    title: "Team Board · Error",
    role: "error",
    notes: "Load failure for the board list.",
    regions: [
      region("reg_error", "Error panel", "Explain failure and offer retry", {
        cta: "Retry",
        fields: ["error message", "support hint"],
      }),
    ],
  });

  const title = "[DEV] Sample · Team Board (UI Wireframe)";
  return {
    id: SAMPLE_WIREFRAME_PACK_ID,
    title,
    prompt:
      "[DEV ONLY — remove before ship] From-scratch team collaboration board with list, detail, empty, and error screens. Explore Diagram Graph · ui-wireframe rail, notebook, freeze, gaps, and Agent handoff.",
    featureId: null,
    fidelity: "l1_annotated",
    status: "draft",
    version: 0,
    scope: "ui_only",
    coverHtml: buildSampleCoverHtml(title),
    nonGoals: [
      "High-fidelity visual polish",
      "Pixel-perfect spacing",
      "Real-time multiplayer cursors",
      "Mobile-native layouts (desktop web first)",
    ],
    flow: [
      {
        id: "flow_list_detail",
        fromScreenId: list.id,
        toScreenId: detail.id,
        label: "Open board",
      },
      {
        id: "flow_list_empty",
        fromScreenId: list.id,
        toScreenId: empty.id,
        label: "No boards yet",
      },
      {
        id: "flow_list_error",
        fromScreenId: list.id,
        toScreenId: error.id,
        label: "Load failed",
      },
      {
        id: "flow_empty_list",
        fromScreenId: empty.id,
        toScreenId: list.id,
        label: "After create",
      },
      {
        id: "flow_error_list",
        fromScreenId: error.id,
        toScreenId: list.id,
        label: "Retry",
      },
    ],
    screens: [list, detail, empty, error],
    createdAt: now,
    updatedAt: now,
    sourceSessionId: null,
    visualFamily: WIREFRAME_PACK_VISUAL_FAMILY,
  };
}

export type SeedSampleWireframeResult = {
  pack: WireframePack;
  created: boolean;
  gapsSeeded: boolean;
  skipped: boolean;
  reason?: string;
};

/**
 * Idempotent seed into `.projectos/wireframes/`.
 * Overwrites the sample while it remains a draft; leaves frozen/realized alone.
 */
export function seedSampleWireframePack(
  workspaceRoot: string,
): SeedSampleWireframeResult {
  const existing = getWireframePack(workspaceRoot, SAMPLE_WIREFRAME_PACK_ID);
  if (existing && existing.status !== "draft") {
    return {
      pack: existing,
      created: false,
      gapsSeeded: false,
      skipped: true,
      reason: `Sample pack is ${existing.status}; leave freeze/realized intact`,
    };
  }

  // Skip rewrite when a valid draft sample already exists on disk — open path
  // was rewriting HTML on every workspace open.
  if (existing?.status === "draft" && isValidSampleDraft(existing)) {
    return {
      pack: existing,
      created: false,
      gapsSeeded: false,
      skipped: true,
      reason: "Sample draft already present",
    };
  }

  const sample = buildSampleTeamBoardPack(
    existing?.createdAt ?? new Date().toISOString(),
  );
  const pack = persistWireframePackDraft(workspaceRoot, sample);
  const gapsSeeded = seedSampleGaps(workspaceRoot, pack);
  return {
    pack,
    created: !existing,
    gapsSeeded,
    skipped: false,
  };
}

function isValidSampleDraft(pack: WireframePack): boolean {
  if (pack.id !== SAMPLE_WIREFRAME_PACK_ID) return false;
  if (!Array.isArray(pack.screens) || pack.screens.length === 0) return false;
  const requiredScreenIds = ["scr_list", "scr_detail", "scr_empty", "scr_error"];
  const ids = new Set(pack.screens.map((screen) => screen.id));
  return requiredScreenIds.every((id) => ids.has(id));
}

function seedSampleGaps(workspaceRoot: string, pack: WireframePack): boolean {
  const listScreen = pack.screens.find((item) => item.id === "scr_list");
  if (!listScreen) return false;
  upsertWireframeGap(workspaceRoot, pack.id, {
    id: "gap_sample_filters",
    screenId: listScreen.id,
    regionId: "reg_filters",
    layer: "layout",
    severity: "major",
    summary: "Sample gap: filters row missing owner chip (for Gaps notebook demo)",
    evidence: "Seeded by seedSampleWireframePack for local UX walkthrough",
    status: "open",
  });
  return true;
}
