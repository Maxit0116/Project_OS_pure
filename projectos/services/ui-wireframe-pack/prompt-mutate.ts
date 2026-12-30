import type {
  ScreenFlowEdge,
  WireframePack,
  WireframeRegion,
  WireframeScreen,
} from "../../contracts/ui-wireframe-pack.js";
import {
  interpretWireframePrompt,
  slugWireframeId,
  type WireframeRegionPlan,
  type WireframeScreenPlan,
} from "./prompt-intent.js";
import { renderL1WireframeHtml } from "./render-l1-html.js";

export type WireframePackChange = {
  action: "add_screen" | "patch_screen";
  screenTitle: string;
  detail: string;
};

export type WireframePackUpdatePlan =
  | {
      kind: "clarify";
      question: string;
      missing: string[];
    }
  | {
      kind: "update";
      packId: string;
      proposedPack: WireframePack;
      summary: string;
      changes: WireframePackChange[];
    };

function toRegions(
  plans: WireframeRegionPlan[],
  annotated: boolean,
): WireframeRegion[] {
  return plans.map((plan, index) => ({
    id: slugWireframeId(`reg${index}`),
    label: plan.label,
    intentBrief: annotated ? plan.intentBrief : plan.intentBrief.slice(0, 80),
    fields: annotated ? plan.fields ?? [] : plan.fields?.slice(0, 2) ?? [],
    cta: plan.cta,
  }));
}

export function screenFromPlan(
  plan: WireframeScreenPlan,
  packId: string,
  annotated: boolean,
  featureId?: string | null,
): WireframeScreen {
  const screenId = slugWireframeId("scr");
  const regions = toRegions(plan.regions, annotated);
  const html = renderL1WireframeHtml({
    title: plan.title,
    role: plan.role,
    regions,
    annotated,
  });
  return {
    id: screenId,
    title: plan.title,
    role: plan.role,
    htmlRelPath: `.projectos/wireframes/${packId}/draft-screens/${screenId}.html`,
    html,
    regions,
    notes: "",
    featureNodeIds: featureId ? [featureId] : undefined,
  };
}

export function buildFlowFromScreens(screens: WireframeScreen[]): ScreenFlowEdge[] {
  const flow: ScreenFlowEdge[] = [];
  for (let i = 0; i < screens.length - 1; i += 1) {
    const from = screens[i]!;
    const to = screens[i + 1]!;
    if (from.role === "main" && to.role === "main") {
      flow.push({
        id: slugWireframeId("flow"),
        fromScreenId: from.id,
        toScreenId: to.id,
        label: "Open",
      });
    }
  }
  const list = screens.find(
    (screen) => screen.role === "main" && /list|列表/i.test(screen.title),
  ) ?? screens.find((screen) => screen.role === "main");
  const empty = screens.find((screen) => screen.role === "empty");
  const error = screens.find((screen) => screen.role === "error");
  const settings = screens.find((screen) => screen.role === "settings");
  if (list && empty) {
    flow.push({
      id: slugWireframeId("flow"),
      fromScreenId: list.id,
      toScreenId: empty.id,
      label: "No results",
    });
  }
  if (list && error) {
    flow.push({
      id: slugWireframeId("flow"),
      fromScreenId: list.id,
      toScreenId: error.id,
      label: "Load failed",
    });
  }
  if (settings && empty) {
    const already = flow.some(
      (edge) =>
        edge.fromScreenId === settings.id && edge.toScreenId === empty.id,
    );
    if (!already) {
      flow.push({
        id: slugWireframeId("flow"),
        fromScreenId: settings.id,
        toScreenId: empty.id,
        label: "No permission",
      });
    }
  }
  return flow;
}

function matchScreen(
  pack: WireframePack,
  patch: {
    screenId?: string;
    matchPlanRole?: string;
    matchTitle?: string;
  },
  currentScreenId?: string | null | undefined,
): WireframeScreen | undefined {
  if (patch.screenId) {
    return pack.screens.find((screen) => screen.id === patch.screenId);
  }
  if (patch.matchPlanRole === "detail") {
    return pack.screens.find((screen) => /detail|详情/i.test(screen.title));
  }
  if (patch.matchPlanRole === "list") {
    return pack.screens.find((screen) => /list|列表/i.test(screen.title));
  }
  if (patch.matchPlanRole === "settings") {
    return pack.screens.find((screen) => screen.role === "settings");
  }
  if (patch.matchPlanRole === "empty") {
    return pack.screens.find((screen) => screen.role === "empty");
  }
  if (patch.matchPlanRole === "error") {
    return pack.screens.find((screen) => screen.role === "error");
  }
  if (patch.matchTitle) {
    return pack.screens.find((screen) => screen.title.includes(patch.matchTitle!));
  }
  if (currentScreenId) {
    return pack.screens.find((screen) => screen.id === currentScreenId);
  }
  return undefined;
}

function patchScreen(
  screen: WireframeScreen,
  addFields: string[],
  addRegions: WireframeRegionPlan[],
  annotated: boolean,
): { screen: WireframeScreen; detail: string } {
  const details: string[] = [];
  let regions = screen.regions.map((region) => ({ ...region, fields: [...region.fields] }));

  if (addFields.length > 0) {
    const summary =
      regions.find((region) => /summary|摘要|偏好|preferences/i.test(region.label)) ??
      regions[0];
    if (summary) {
      for (const field of addFields) {
        if (!summary.fields.includes(field)) summary.fields.push(field);
      }
      details.push(`fields: ${addFields.join(", ")}`);
    }
  }

  for (const plan of addRegions) {
    const existing = regions.find((region) => region.label === plan.label);
    if (existing) {
      existing.intentBrief = plan.intentBrief;
      if (plan.cta) existing.cta = plan.cta;
      for (const field of plan.fields ?? []) {
        if (!existing.fields.includes(field)) existing.fields.push(field);
      }
    } else {
      regions = [
        ...regions,
        {
          id: slugWireframeId("reg"),
          label: plan.label,
          intentBrief: annotated ? plan.intentBrief : plan.intentBrief.slice(0, 80),
          fields: plan.fields ?? [],
          cta: plan.cta,
        },
      ];
    }
    details.push(`region: ${plan.label}`);
  }

  const next: WireframeScreen = {
    ...screen,
    regions,
    html: renderL1WireframeHtml({
      title: screen.title,
      role: screen.role,
      regions,
      annotated,
    }),
  };
  return { screen: next, detail: details.join("; ") || "updated" };
}

export function planWireframePackUpdate(
  pack: WireframePack,
  prompt: string,
  currentScreenId?: string | null | undefined,
): WireframePackUpdatePlan {
  const intent = interpretWireframePrompt({
    prompt,
    currentPack: pack,
    currentScreenId,
  });
  if (intent.type === "clarify") {
    return { kind: "clarify", question: intent.question, missing: intent.missing };
  }
  if (intent.type !== "update") {
    return {
      kind: "clarify",
      question: "Say “new pack” to create another pack, or describe the change to the current pack.",
      missing: ["intent"],
    };
  }

  const annotated = pack.fidelity === "l1_annotated" || pack.fidelity === "l2";
  const changes: WireframePackChange[] = [];
  let screens = pack.screens.map((screen) => ({
    ...screen,
    regions: screen.regions.map((region) => ({
      ...region,
      fields: [...region.fields],
    })),
  }));

  for (const plan of intent.addScreens) {
    const created = screenFromPlan(plan, pack.id, annotated, pack.featureId);
    screens = [...screens, created];
    changes.push({
      action: "add_screen",
      screenTitle: created.title,
      detail: `Add ${created.role} screen`,
    });
  }

  for (const patch of intent.patches) {
    const target = matchScreen({ ...pack, screens }, patch, currentScreenId);
    if (!target) {
      if (patch.matchPlanRole === "detail" || patch.matchPlanRole === "settings") {
        continue;
      }
      return {
        kind: "clarify",
        question: "Which screen should this change apply to?",
        missing: ["screen"],
      };
    }
    const patched = patchScreen(
      target,
      patch.addFields,
      patch.addRegions,
      annotated,
    );
    screens = screens.map((screen) =>
      screen.id === target.id ? patched.screen : screen,
    );
    changes.push({
      action: "patch_screen",
      screenTitle: patched.screen.title,
      detail: patched.detail,
    });
  }

  if (changes.length === 0) {
    return {
      kind: "clarify",
      question: "Which screen in the current pack should change?",
      missing: ["target"],
    };
  }

  const proposedPack: WireframePack = {
    ...pack,
    prompt,
    screens,
    flow: buildFlowFromScreens(screens),
    updatedAt: new Date().toISOString(),
  };

  const summary = changes
    .map((change) =>
      change.action === "add_screen"
        ? `Add screen “${change.screenTitle}”`
        : `Update “${change.screenTitle}”: ${change.detail}`,
    )
    .join(" · ");

  return {
    kind: "update",
    packId: pack.id,
    proposedPack,
    summary,
    changes,
  };
}
