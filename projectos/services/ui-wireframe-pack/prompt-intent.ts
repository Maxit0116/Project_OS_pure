import type {
  WireframePack,
  WireframeScreenRole,
} from "../../contracts/ui-wireframe-pack.js";

export type WireframePlanRole =
  | "list"
  | "detail"
  | "settings"
  | "empty"
  | "error"
  | "loading"
  | "named";

export type WireframeRegionPlan = {
  label: string;
  intentBrief: string;
  fields?: string[];
  cta?: string;
};

export type WireframeScreenPlan = {
  key: string;
  title: string;
  role: WireframeScreenRole;
  planRole: WireframePlanRole;
  regions: WireframeRegionPlan[];
};

export type WireframeScreenPatch = {
  screenId?: string;
  matchPlanRole?: WireframePlanRole;
  matchTitle?: string;
  addFields: string[];
  addRegions: WireframeRegionPlan[];
};

export type WireframePromptIntent =
  | {
      type: "clarify";
      question: string;
      missing: string[];
    }
  | {
      type: "create";
      title: string;
      screens: WireframeScreenPlan[];
      explicitNewPack: boolean;
    }
  | {
      type: "update";
      addScreens: WireframeScreenPlan[];
      patches: WireframeScreenPatch[];
    };

export type InterpretWireframePromptInput = {
  prompt: string;
  currentPack?: WireframePack | null | undefined;
  currentScreenId?: string | null | undefined;
  screenHints?: string[] | undefined;
};

const NEW_PACK_RE =
  /(新建套装|新的套装|从头新建套装|再做一套新|new pack|from scratch new pack|create a new pack|generate a new pack)/i;

const UPDATE_VERB_RE =
  /(加上|加一个|加一[个個]|补一个|补上|改成|改为|更新|添加|add |include |update )/i;

type RoleSpec = {
  planRole: WireframePlanRole;
  role: WireframeScreenRole;
  re: RegExp;
  titleZh: string;
  titleEn: string;
};

const ROLE_SPECS: RoleSpec[] = [
  {
    planRole: "list",
    role: "main",
    re: /(列表页|列表|清单|\blist(?:\s*screen)?\b)/i,
    titleZh: "列表",
    titleEn: "List",
  },
  {
    planRole: "detail",
    role: "main",
    re: /(详情页|详情|明細|\bdetail(?:\s*screen)?\b)/i,
    titleZh: "详情",
    titleEn: "Detail",
  },
  {
    planRole: "settings",
    role: "settings",
    re: /(设置页|设置|設定|\bsettings(?:\s*(?:page|screen))?\b)/i,
    titleZh: "设置",
    titleEn: "Settings",
  },
  {
    planRole: "empty",
    role: "empty",
    re: /(无权限空态|没有权限|无权限|空态|空状态|\bempty(?:\s*state)?\b|no[- ]permission|unauthorized)/i,
    titleZh: "空态",
    titleEn: "Empty",
  },
  {
    planRole: "error",
    role: "error",
    re: /(错误态|错误页|失败态|\berror(?:\s*state)?\b)/i,
    titleZh: "错误",
    titleEn: "Error",
  },
  {
    planRole: "loading",
    role: "loading",
    re: /(加载态|加载中|\bloading(?:\s*state)?\b)/i,
    titleZh: "加载",
    titleEn: "Loading",
  },
];

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function clarifyQuestion(prompt: string): string {
  return hasCjk(prompt)
    ? "请说明需要哪些屏幕，例如列表、详情、设置、空态或错误态。"
    : "Which screens should this pack include? For example list, detail, settings, empty, or error.";
}

export function isExplicitNewWireframePackRequest(prompt: string): boolean {
  return NEW_PACK_RE.test(prompt.trim());
}

function inferTopic(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (/^(给|把|为|在)/.test(cleaned) || /^(add |update |patch )/i.test(cleaned)) {
    return "";
  }
  const fromScratch = cleaned.match(
    /(?:从\s*0\s*做|从零做|从0做|from scratch[:\s]+)(.+?)(?:，|,|需要|with|including|$)/i,
  );
  if (fromScratch?.[1]?.trim()) {
    return fromScratch[1].replace(/[，,].*$/, "").trim().slice(0, 48);
  }
  const need = cleaned.match(/^(.+?)(?:需要|需要有|with |including )/i);
  if (need?.[1]?.trim() && need[1].trim().length >= 2) {
    return need[1].replace(/^(生成一套|做一套|做)/, "").trim().slice(0, 48);
  }
  return cleaned.slice(0, 48) || (hasCjk(prompt) ? "功能" : "Feature");
}

function wantsNoPermission(prompt: string): boolean {
  return /(无权限|没有权限|no[- ]permission|unauthorized|forbidden)/i.test(prompt);
}

function extractMentionedFields(prompt: string): string[] {
  const fields: string[] = [];
  const fieldMatch = prompt.matchAll(
    /(?:加上|加|补|添加|add)\s*([^\s，,。.]{1,16}?)(?:字段|field)/gi,
  );
  for (const match of fieldMatch) {
    const name = match[1]?.trim();
    if (name && !fields.includes(name)) fields.push(name);
  }
  if (/(负责人|owner)/i.test(prompt) && !fields.includes(hasCjk(prompt) ? "负责人" : "owner")) {
    fields.push(hasCjk(prompt) ? "负责人" : "owner");
  }
  return fields;
}

function extractMentionedRegions(prompt: string): WireframeRegionPlan[] {
  const regions: WireframeRegionPlan[] = [];
  if (/(角色选择|角色挑选|role picker|role select)/i.test(prompt)) {
    regions.push({
      label: hasCjk(prompt) ? "角色选择" : "Role picker",
      intentBrief: hasCjk(prompt)
        ? "选择成员角色并保存"
        : "Pick a member role and save",
      fields: [hasCjk(prompt) ? "角色" : "role"],
      cta: hasCjk(prompt) ? "保存" : "Save",
    });
  }
  return regions;
}

function defaultRegionsFor(
  planRole: WireframePlanRole,
  prompt: string,
  extras: { fields: string[]; regions: WireframeRegionPlan[] },
): WireframeRegionPlan[] {
  const zh = hasCjk(prompt);
  const extraFields = extras.fields;
  const extraRegions = extras.regions;

  if (planRole === "list") {
    return [
      {
        label: zh ? "顶栏" : "Top bar",
        intentBrief: zh ? "标题与主操作" : "Feature title + global actions",
        cta: zh ? "新建" : "Create",
      },
      {
        label: zh ? "筛选" : "Filters",
        intentBrief: zh ? "缩小列表范围" : "Narrow the list",
        fields: zh ? ["搜索", "状态"] : ["search", "status filter"],
      },
      {
        label: zh ? "条目列表" : "Item list",
        intentBrief: zh ? "主集合" : "Scrollable primary collection",
        fields: ["title", "status", ...(extraFields.length ? extraFields : ["owner"])],
        cta: zh ? "打开" : "Open item",
      },
    ];
  }
  if (planRole === "detail") {
    return [
      {
        label: zh ? "页头" : "Header",
        intentBrief: zh ? "实体标题与返回" : "Entity title + back",
        cta: zh ? "编辑" : "Edit",
      },
      {
        label: zh ? "摘要" : "Summary",
        intentBrief: zh ? "关键字段与状态" : "Key fields and status",
        fields: ["name", "status", ...extraFields],
      },
      {
        label: zh ? "正文" : "Body",
        intentBrief: zh ? "详情内容" : "Main detail content",
      },
      ...extraRegions,
    ];
  }
  if (planRole === "settings") {
    return [
      {
        label: zh ? "页头" : "Header",
        intentBrief: zh ? "设置标题" : "Settings title",
      },
      ...(extraRegions.length > 0
        ? extraRegions
        : [
            {
              label: zh ? "偏好" : "Preferences",
              intentBrief: zh ? "可改设置项" : "Editable preferences",
              fields: extraFields.length ? extraFields : [zh ? "选项" : "option"],
              cta: zh ? "保存" : "Save",
            },
          ]),
    ];
  }
  if (planRole === "empty") {
    const noPermission = wantsNoPermission(prompt);
    return [
      {
        label: noPermission
          ? zh
            ? "无权限空态"
            : "No permission"
          : zh
            ? "空态"
            : "Empty state",
        intentBrief: noPermission
          ? zh
            ? "说明没有权限以及下一步"
            : "Explain missing permission and next step"
          : zh
            ? "说明为何为空以及下一步"
            : "Explain why empty and next step",
        cta: noPermission
          ? zh
            ? "申请权限"
            : "Request access"
          : zh
            ? "新建第一条"
            : "Create first item",
      },
    ];
  }
  if (planRole === "error") {
    return [
      {
        label: zh ? "错误面板" : "Error panel",
        intentBrief: zh ? "可恢复的失败说明" : "Recoverable failure message",
        cta: zh ? "重试" : "Retry",
      },
    ];
  }
  if (planRole === "loading") {
    return [
      {
        label: zh ? "加载中" : "Loading",
        intentBrief: zh ? "占位与进度" : "Placeholder and progress",
      },
    ];
  }
  return [
    {
      label: zh ? "页头" : "Header",
      intentBrief: zh ? "标题与导航" : "Title + primary navigation",
      cta: zh ? "主操作" : "Primary action",
    },
    {
      label: zh ? "主内容" : "Main content",
      intentBrief: zh ? "屏幕核心内容" : "Core content for this screen",
      fields: extraFields.length ? extraFields : [zh ? "主数据" : "primary data"],
    },
    ...extraRegions,
  ];
}

function screenTitle(
  topic: string,
  spec: { titleZh: string; titleEn: string },
  prompt: string,
  emptyOverride?: string,
): string {
  const roleTitle = emptyOverride ?? (hasCjk(prompt) ? spec.titleZh : spec.titleEn);
  if (!topic || topic === roleTitle) return roleTitle;
  return `${topic} · ${roleTitle}`;
}

function extractNamedScreens(prompt: string): string[] {
  const names: string[] = [];
  const quoted = prompt.matchAll(/[「"']([^」"']{1,40})[」"']/g);
  for (const match of quoted) {
    const name = match[1]?.trim();
    if (name && !names.includes(name)) names.push(name);
  }
  const pageMatches = prompt.matchAll(
    /([\u4e00-\u9fffA-Za-z0-9]{1,16})(?:页|页面|屏)/g,
  );
  for (const match of pageMatches) {
    const raw = match[1]?.trim() ?? "";
    if (!raw) continue;
    if (ROLE_SPECS.some((spec) => spec.re.test(raw) || spec.re.test(`${raw}页`))) {
      continue;
    }
    if (/^(这个|当前|该|本|新|一)$/.test(raw)) continue;
    const title = `${raw}页`;
    if (!names.includes(title) && !names.includes(raw)) names.push(title);
  }
  return names;
}

function collectRolePlans(
  prompt: string,
  topic: string,
): WireframeScreenPlan[] {
  const extras = {
    fields: extractMentionedFields(prompt),
    regions: extractMentionedRegions(prompt),
  };
  const plans: WireframeScreenPlan[] = [];
  for (const spec of ROLE_SPECS) {
    if (!spec.re.test(prompt)) continue;
    const emptyOverride =
      spec.planRole === "empty" && wantsNoPermission(prompt)
        ? hasCjk(prompt)
          ? "无权限"
          : "No permission"
        : undefined;
    const extrasForRole =
      spec.planRole === "settings" || spec.planRole === "detail"
        ? extras
        : { fields: spec.planRole === "list" ? extras.fields : [], regions: [] };
    plans.push({
      key: spec.planRole,
      title: screenTitle(topic, spec, prompt, emptyOverride),
      role: spec.role,
      planRole: spec.planRole,
      regions: defaultRegionsFor(spec.planRole, prompt, extrasForRole),
    });
  }
  return plans;
}

function plansFromHints(
  hints: string[],
  prompt: string,
): WireframeScreenPlan[] {
  return hints.map((hint, index) => {
    const matched = ROLE_SPECS.find((spec) => spec.re.test(hint));
    const planRole = matched?.planRole ?? "named";
    const role = matched?.role ?? (index === 0 ? "main" : "other");
    return {
      key: `hint_${index}`,
      title: hint,
      role,
      planRole,
      regions: defaultRegionsFor(planRole, prompt, {
        fields: extractMentionedFields(prompt),
        regions: extractMentionedRegions(prompt),
      }),
    };
  });
}

function findScreenForPatch(
  pack: WireframePack,
  currentScreenId: string | null | undefined,
  prompt: string,
): { screenId?: string; matchPlanRole?: WireframePlanRole; matchTitle?: string } {
  if (/(这个|当前屏|当前页|this screen|current screen)/i.test(prompt) && currentScreenId) {
    return { screenId: currentScreenId };
  }
  for (const spec of ROLE_SPECS) {
    if (!spec.re.test(prompt)) continue;
    const found = pack.screens.find((screen) => {
      if (spec.planRole === "list") {
        return /list|列表/i.test(screen.title);
      }
      if (spec.planRole === "detail") {
        return /detail|详情/i.test(screen.title);
      }
      if (spec.role === screen.role) return true;
      return spec.re.test(screen.title);
    });
    if (found) return { screenId: found.id, matchPlanRole: spec.planRole };
    return { matchPlanRole: spec.planRole, matchTitle: spec.titleZh };
  }
  if (currentScreenId) return { screenId: currentScreenId };
  return {};
}

export function interpretWireframePrompt(
  input: InterpretWireframePromptInput,
): WireframePromptIntent {
  const prompt = input.prompt.replace(/\s+/g, " ").trim();
  if (!prompt) {
    return {
      type: "clarify",
      question: clarifyQuestion(prompt),
      missing: ["screens"],
    };
  }

  const explicitNewPack = isExplicitNewWireframePackRequest(prompt);
  const topic = inferTopic(prompt);
  const rolePlans = collectRolePlans(prompt, topic);
  const named = extractNamedScreens(prompt);
  const namedPlans: WireframeScreenPlan[] = named
    .filter(
      (name) =>
        !rolePlans.some(
          (plan) => plan.title.includes(name) || name.includes(plan.planRole),
        ),
    )
    .map((name, index) => ({
      key: `named_${index}`,
      title: name,
      role: "main" as const,
      planRole: "named" as const,
      regions: defaultRegionsFor("named", prompt, {
        fields: extractMentionedFields(prompt),
        regions: extractMentionedRegions(prompt),
      }),
    }));

  const hinted =
    input.screenHints && input.screenHints.length > 0
      ? plansFromHints(input.screenHints, prompt)
      : [];

  const createScreens =
    rolePlans.length + namedPlans.length > 0
      ? [...rolePlans, ...namedPlans]
      : hinted;

  const currentPack = input.currentPack ?? null;
  const updating = Boolean(currentPack) && !explicitNewPack;

  if (updating && currentPack) {
    const fields = extractMentionedFields(prompt);
    const regions = extractMentionedRegions(prompt);
    const addScreens: WireframeScreenPlan[] = [];
    for (const plan of [...rolePlans, ...namedPlans]) {
      const exists = currentPack.screens.some((screen) => {
        if (plan.planRole === "list") return /list|列表/i.test(screen.title);
        if (plan.planRole === "detail") return /detail|详情/i.test(screen.title);
        if (plan.planRole === "empty" && wantsNoPermission(prompt)) {
          return (
            screen.role === "empty" && /无权限|permission|unauthorized/i.test(screen.title)
          );
        }
        if (plan.role !== "main" && plan.role !== "other") {
          return screen.role === plan.role;
        }
        return screen.title === plan.title || screen.title.includes(plan.title);
      });
      if (!exists) addScreens.push(plan);
    }

    const patches: WireframeScreenPatch[] = [];
    if (fields.length > 0 || regions.length > 0 || UPDATE_VERB_RE.test(prompt)) {
      const target = findScreenForPatch(
        currentPack,
        input.currentScreenId,
        prompt,
      );
      if (target.screenId || target.matchPlanRole) {
        patches.push({
          ...target,
          addFields: fields,
          addRegions: regions,
        });
      }
    }

    if (addScreens.length === 0 && patches.length === 0) {
      return {
        type: "clarify",
        question: hasCjk(prompt)
          ? "要改当前套装的哪一屏，或新增哪些屏幕？"
          : "Which screen in the current pack should change, or which screens should be added?",
        missing: ["target"],
      };
    }
    return { type: "update", addScreens, patches };
  }

  if (createScreens.length === 0) {
    return {
      type: "clarify",
      question: clarifyQuestion(prompt),
      missing: ["screens"],
    };
  }

  return {
    type: "create",
    title: topic.slice(0, 240),
    screens: createScreens,
    explicitNewPack,
  };
}

export function slugWireframeId(prefix: string): string {
  const cryptoObj = globalThis.crypto;
  const rand =
    cryptoObj && typeof cryptoObj.randomUUID === "function"
      ? cryptoObj.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}
