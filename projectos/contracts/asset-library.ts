import { z } from "zod";

/**
 * Asset Library unified contracts (docs/features/Asset-Library-Dev-Plan.md).
 * Shared by Workbench UI, Local Services, IPC, Agent Harness, and Cloud CI.
 */

/** Well-known provider & pack IDs for the repository-scoped asset library. */
export const LOCAL_WORKSPACE_PROVIDER_ID = "local-workspace" as const;
export const REPO_ASSET_PACK_ID = "pack:repo-local" as const;
export const PERSONAL_GLOBAL_PROVIDER_ID = "personal-global" as const;
export const PERSONAL_ASSET_PACK_ID = "pack:personal-global" as const;

export const AssetCategorySchema = z.enum([
  "visual",
  "motion_media",
  "ui_system",
  "code_logic",
]);
export type AssetCategory = z.infer<typeof AssetCategorySchema>;

export const AssetKindSchema = z.enum([
  // visual (9)
  "icon",
  "brand_icon",
  "font",
  "illustration",
  "photo",
  "avatar",
  "emoji",
  "pattern_texture",
  "map_geo",
  // motion_media (6)
  "gif",
  "lottie_rive",
  "motion_preset",
  "audio_sfx",
  "model_3d",
  "stock_video",
  // ui_system (7)
  "headless_component",
  "ui_component",
  "marketing_block",
  "chart_viz",
  "design_tokens",
  "page_template",
  "email_template",
  // code_logic (8)
  "form_schema",
  "data_table",
  "hook_util",
  "regex_validator",
  "state_machine",
  "mock_data",
  "backend_template",
  "private_snippet",
]);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const AssetLicenseTierSchema = z.enum([
  /** MIT / Apache-2.0 / ISC / BSD / CC0 / OFL / Public Domain. Safe to mirror & ship. */
  "oss_permissive",
  /** CC-BY etc. Safe to mirror; must record attribution in project. */
  "oss_attribution",
  /** GPL / LGPL / AGPL. Strong caution; not auto-mirrored by default. */
  "oss_copyleft_caution",
  /** E.g. React Bits (MIT + Commons Clause). Index-only by default; warn user. */
  "source_available_restricted",
  /** E.g. Unsplash / Pexels / Pixabay / GIPHY / Tenor. Proxy-only; NEVER mirror payloads. */
  "free_api_no_redistribute",
  /** User or team private workspace/global asset. */
  "private",
]);
export type AssetLicenseTier = z.infer<typeof AssetLicenseTierSchema>;

export const AssetProviderModeSchema = z.enum([
  "bundled",
  "upstream-api",
  "cloud-cdn",
  "local-workspace",
  "personal-global",
  "git-registry",
]);
export type AssetProviderMode = z.infer<typeof AssetProviderModeSchema>;

export const AssetRegistryRuntimeModeSchema = z.enum([
  "dev",
  "prod",
  "offline",
]);
export type AssetRegistryRuntimeMode = z.infer<
  typeof AssetRegistryRuntimeModeSchema
>;

export const AssetTrustTierSchema = z.enum(["curated", "community", "private"]);
export type AssetTrustTier = z.infer<typeof AssetTrustTierSchema>;

export const AssetOriginSchema = z.enum([
  "self_authored",
  "external_installed",
  "external_adapted",
]);
export type AssetOrigin = z.infer<typeof AssetOriginSchema>;

export const AssetHealthStatusSchema = z.enum(["live", "modified", "missing"]);
export type AssetHealthStatus = z.infer<typeof AssetHealthStatusSchema>;

export const AssetSearchScopeSchema = z.enum([
  "all",
  "repo",
  "personal",
  "external",
]);
export type AssetSearchScope = z.infer<typeof AssetSearchScopeSchema>;

export const AssetLicenseSchema = z
  .object({
    spdx: z.string().min(1).max(80),
    tier: AssetLicenseTierSchema,
    attributionText: z.string().max(1024).optional(),
    licenseUrl: z.string().url().max(2048).optional(),
    trademarkNotice: z.string().max(512).optional(),
    notes: z.string().max(1024).optional(),
  })
  .strict();
export type AssetLicense = z.infer<typeof AssetLicenseSchema>;

export const AssetPreviewSchema = z
  .object({
    type: z.enum([
      "image",
      "svg_inline",
      "font_specimen",
      "color_swatches",
      "code_excerpt",
      "audio",
      "video",
      "model_3d",
    ]),
    url: z.string().max(2048).optional(),
    inline: z.string().max(65_536).optional(),
    swatches: z.array(z.string().max(64)).max(16).optional(),
    width: z.number().int().positive().max(16_384).optional(),
    height: z.number().int().positive().max(16_384).optional(),
  })
  .strict();
export type AssetPreview = z.infer<typeof AssetPreviewSchema>;

export const AssetRecipeFileSchema = z
  .object({
    path: z.string().min(1).max(512),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
    payloadUrl: z.string().url().max(2048).optional(),
    inlineContent: z.string().max(512_000).optional(),
    encoding: z.enum(["utf8", "base64"]).default("utf8"),
  })
  .strict();
export type AssetRecipeFile = z.infer<typeof AssetRecipeFileSchema>;

export const InstallRecipeSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("npm_install"),
      packages: z.array(z.string().min(1).max(160)).min(1).max(32),
      dev: z.boolean().optional(),
      importHint: z.string().max(2048).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("shadcn_registry"),
      registryUrl: z.string().url().max(2048),
      itemName: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      type: z.literal("file_copy"),
      targetHint: z.string().min(1).max(512),
      files: z.array(AssetRecipeFileSchema).min(1).max(64),
    })
    .strict(),
  z
    .object({
      type: z.literal("inline_snippet"),
      language: z.string().min(1).max(40),
      code: z.string().min(1).max(512_000),
      targetHint: z.string().max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("css_token"),
      format: z.enum(["css_vars", "tailwind_v4", "json"]),
      payloadUrl: z.string().url().max(2048).optional(),
      inlineContent: z.string().max(512_000).optional(),
      targetHint: z.string().max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("font_import"),
      family: z.string().min(1).max(120),
      weights: z.array(z.string().min(1).max(20)).max(24).default(["400"]),
      fontsourcePkg: z.string().max(160).optional(),
      googleFontsCssUrl: z.string().url().max(2048).optional(),
      fallbackStack: z.string().max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("remote_url_ref"),
      url: z.string().url().max(2048),
      downloadTrackingUrl: z.string().url().max(2048).optional(),
      targetHint: z.string().max(512).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mcp_fetch"),
      serverId: z.string().min(1).max(120),
      toolName: z.string().min(1).max(120),
      argsTemplate: z.record(z.unknown()).default({}),
    })
    .strict(),
  /** Live reference to files already inside the repository (no duplicated copy). */
  z
    .object({
      type: z.literal("workspace_ref"),
      paths: z.array(z.string().min(1).max(512)).min(1).max(64),
      importHint: z.string().max(2048).optional(),
      exports: z.array(z.string().min(1).max(160)).max(64).default([]),
      fileHashes: z.record(z.string().regex(/^[a-f0-9]{64}$/i)).default({}),
      mediaType: z.enum(["code", "style", "binary", "mixed"]).default("code"),
      pendingCommands: z.array(z.string().min(1).max(512)).max(16).default([]),
    })
    .strict(),
]);
export type InstallRecipe = z.infer<typeof InstallRecipeSchema>;

export const AssetProvenanceSchema = z
  .object({
    upstreamUrl: z.string().url().max(2048).optional(),
    adaptedByProjectOs: z.boolean().default(false),
    trustTier: AssetTrustTierSchema.default("curated"),
    origin: AssetOriginSchema.optional(),
    upstreamId: z.string().min(1).max(200).optional(),
    installedVersion: z.string().min(1).max(64).optional(),
    health: AssetHealthStatusSchema.optional(),
    sourceRepoName: z.string().max(160).optional(),
  })
  .strict();
export type AssetProvenance = z.infer<typeof AssetProvenanceSchema>;

/** Lightweight catalog index entry (~300–500 bytes). Never embeds heavy payloads. */
export const AssetIndexEntrySchema = z
  .object({
    id: z.string().min(1).max(200),
    providerId: z.string().min(1).max(80),
    category: AssetCategorySchema,
    kind: AssetKindSchema,
    name: z.string().min(1).max(160),
    nameZh: z.string().max(160).optional(),
    summary: z.string().max(512),
    summaryZh: z.string().max(512).optional(),
    tags: z.array(z.string().min(1).max(60)).max(32).default([]),
    styleTags: z.array(z.string().min(1).max(60)).max(16).default([]),
    targetStacks: z.array(z.string().min(1).max(60)).max(16).default([]),
    license: AssetLicenseSchema,
    preview: AssetPreviewSchema.optional(),
    version: z.string().min(1).max(64).default("1.0.0"),
    updatedAt: z.string().max(64).optional(),
    sizeBytes: z.number().int().nonnegative().optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
    recipeSummary: z
      .object({
        type: z.string().min(1).max(40),
        primaryPackage: z.string().max(160).optional(),
        importHint: z.string().max(512).optional(),
        primaryPath: z.string().max(512).optional(),
      })
      .strict(),
    provenance: AssetProvenanceSchema.default({
      adaptedByProjectOs: false,
      trustTier: "curated",
    }),
  })
  .strict();
export type AssetIndexEntry = z.infer<typeof AssetIndexEntrySchema>;

/** Full single-item detail fetched lazily on preview or install. */
export const AssetItemDetailSchema = AssetIndexEntrySchema.extend({
  description: z.string().max(8192).optional(),
  adaptationBrief: z.string().max(4096).optional(),
  recipe: InstallRecipeSchema,
  peerDependencies: z.array(z.string().min(1).max(160)).max(32).default([]),
  payloadUrl: z.string().url().max(2048).optional(),
}).strict();
export type AssetItemDetail = z.infer<typeof AssetItemDetailSchema>;

/** Curated Kit manifest bound to specialist agents or Composer sessions. */
export const AssetPackManifestSchema = z
  .object({
    id: z.string().min(1).max(120),
    name: z.string().min(1).max(160),
    nameZh: z.string().max(160).optional(),
    description: z.string().max(2048),
    descriptionZh: z.string().max(2048).optional(),
    version: z.string().min(1).max(64).default("1.0.0"),
    coverUrl: z.string().max(2048).optional(),
    recommendedRoles: z.array(z.string().min(1).max(80)).max(16).default([]),
    targetStacks: z.array(z.string().min(1).max(60)).max(16).default([]),
    styleBrief: z.string().max(2048).default(""),
    providers: z.array(z.string().min(1).max(80)).max(32).default([]),
    pinnedItemIds: z.array(z.string().min(1).max(200)).max(128).default([]),
    dependsOn: z
      .object({
        skills: z.array(z.string().min(1).max(120)).max(32).optional(),
        mcpListings: z.array(z.string().min(1).max(120)).max(32).optional(),
        rules: z.array(z.string().min(1).max(120)).max(32).optional(),
      })
      .strict()
      .optional(),
    trustTier: AssetTrustTierSchema.default("curated"),
  })
  .strict();
export type AssetPackManifest = z.infer<typeof AssetPackManifestSchema>;

/** Metadata descriptor for every supported asset provider in the matrix. */
export const AssetProviderDescriptorSchema = z
  .object({
    id: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    category: AssetCategorySchema,
    kinds: z.array(AssetKindSchema).min(1),
    licenseTier: AssetLicenseTierSchema,
    mirrorAllowed: z.boolean(),
    requiresApiKeyInDev: z.boolean().default(false),
    mode: AssetProviderModeSchema,
    milestone: z.enum(["M0", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]),
    homepage: z.string().url().max(2048).optional(),
    allowedHosts: z.array(z.string().min(1).max(255)).default([]),
    enabled: z.boolean().default(true),
    status: z
      .enum(["active", "needs_api_key", "proxy_only", "index_only", "disabled"])
      .default("active"),
    notes: z.string().max(512).optional(),
  })
  .strict();
export type AssetProviderDescriptor = z.infer<
  typeof AssetProviderDescriptorSchema
>;

/** Signed catalog envelope (reuses Ed25519 pattern from skill-marketplace). */
export const AssetCatalogDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    catalogVersion: z.string().min(1).max(64),
    generatedAt: z.string().min(1).max(64),
    providers: z.array(AssetProviderDescriptorSchema).default([]),
    packs: z.array(AssetPackManifestSchema).default([]),
    items: z.array(AssetIndexEntrySchema).default([]),
  })
  .strict();
export type AssetCatalogDocument = z.infer<typeof AssetCatalogDocumentSchema>;

export const AssetCatalogEnvelopeSchema = z
  .object({
    document: AssetCatalogDocumentSchema,
    source: AssetProviderModeSchema,
    verified: z.boolean(),
    fetchedAt: z.string().min(1).max(64),
    etag: z.string().max(256).optional(),
  })
  .strict();
export type AssetCatalogEnvelope = z.infer<typeof AssetCatalogEnvelopeSchema>;

/** Project-local lockfile: <repo>/.projectos/asset-lock.json */
export const AssetLockEntrySchema = z
  .object({
    id: z.string().min(1).max(200),
    providerId: z.string().min(1).max(80),
    version: z.string().min(1).max(64),
    sha256: z.string().max(64).optional(),
    installedAt: z.string().min(1).max(64),
    writtenFiles: z.array(z.string().min(1).max(512)).default([]),
    pendingCommands: z.array(z.string().min(1).max(512)).default([]),
  })
  .strict();
export type AssetLockEntry = z.infer<typeof AssetLockEntrySchema>;

export const AssetLockFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.record(AssetLockEntrySchema).default({}),
  })
  .strict();
export type AssetLockFile = z.infer<typeof AssetLockFileSchema>;

/** Project-local attribution log: <repo>/.projectos/asset-attributions.json */
export const AssetAttributionEntrySchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(160),
    providerId: z.string().min(1).max(80),
    spdx: z.string().min(1).max(80),
    tier: AssetLicenseTierSchema,
    attributionText: z.string().max(1024),
    upstreamUrl: z.string().max(2048).optional(),
    addedAt: z.string().min(1).max(64),
  })
  .strict();
export type AssetAttributionEntry = z.infer<typeof AssetAttributionEntrySchema>;

export const AssetAttributionFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    entries: z.record(AssetAttributionEntrySchema).default({}),
  })
  .strict();
export type AssetAttributionFile = z.infer<typeof AssetAttributionFileSchema>;

/** Search / Install / Capture request & response contracts */
export const AssetSearchQuerySchema = z
  .object({
    query: z.string().max(256).default(""),
    category: AssetCategorySchema.optional(),
    kind: AssetKindSchema.optional(),
    scope: AssetSearchScopeSchema.optional(),
    origin: AssetOriginSchema.optional(),
    packIds: z.array(z.string().min(1).max(120)).max(20).optional(),
    providerIds: z.array(z.string().min(1).max(80)).max(32).optional(),
    stack: z.string().max(60).optional(),
    limit: z.number().int().min(1).max(100).default(16),
    offset: z.number().int().min(0).default(0),
    includeRemote: z.boolean().default(true),
  })
  .strict();
export type AssetSearchQuery = z.infer<typeof AssetSearchQuerySchema>;

export const AssetSearchResultSchema = z
  .object({
    items: z.array(AssetIndexEntrySchema),
    total: z.number().int().nonnegative(),
    mode: AssetRegistryRuntimeModeSchema,
    sourcesQueried: z.array(z.string()),
    warnings: z.array(z.string()).default([]),
  })
  .strict();
export type AssetSearchResult = z.infer<typeof AssetSearchResultSchema>;

export const InstallAssetRequestSchema = z
  .object({
    id: z.string().min(1).max(200),
    targetPath: z.string().max(512).optional(),
    dryRun: z.boolean().default(false),
    overwrite: z.boolean().default(false),
  })
  .strict();
export type InstallAssetRequest = z.infer<typeof InstallAssetRequestSchema>;

export const InstallAssetResultSchema = z
  .object({
    ok: z.boolean(),
    id: z.string(),
    dryRun: z.boolean(),
    writtenFiles: z.array(z.string()).default([]),
    /** Commands that require existing user/Harness command approval (never auto-run). */
    pendingCommands: z.array(z.string()).default([]),
    adaptationBrief: z.string().optional(),
    attributionRecorded: z.boolean().default(false),
    warnings: z.array(z.string()).default([]),
  })
  .strict();
export type InstallAssetResult = z.infer<typeof InstallAssetResultSchema>;

export const CapturePrivateAssetRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    nameZh: z.string().trim().max(160).optional(),
    summary: z.string().trim().min(1).max(512),
    category: AssetCategorySchema,
    kind: AssetKindSchema,
    relativePaths: z.array(z.string().min(1).max(512)).min(1).max(32),
    tags: z.array(z.string().min(1).max(60)).max(24).default([]),
    targetStacks: z.array(z.string().min(1).max(60)).max(12).default([]),
    adaptationBrief: z.string().max(2048).optional(),
    mode: z.enum(["workspace_ref", "snapshot"]).optional(),
    importHint: z.string().max(2048).optional(),
    exports: z.array(z.string().min(1).max(160)).max(64).optional(),
    origin: AssetOriginSchema.optional(),
    upstreamId: z.string().min(1).max(200).optional(),
  })
  .strict();
export type CapturePrivateAssetRequest = z.infer<
  typeof CapturePrivateAssetRequestSchema
>;
export type CapturePrivateAssetInput = z.input<
  typeof CapturePrivateAssetRequestSchema
>;

export const UpdatePrivateAssetRequestSchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(160).optional(),
    nameZh: z.string().trim().max(160).optional(),
    summary: z.string().trim().min(1).max(512).optional(),
    category: AssetCategorySchema.optional(),
    kind: AssetKindSchema.optional(),
    tags: z.array(z.string().min(1).max(60)).max(24).optional(),
    relativePaths: z.array(z.string().min(1).max(512)).min(1).max(32).optional(),
    importHint: z.string().max(2048).optional(),
    adaptationBrief: z.string().max(2048).optional(),
    refreshHashes: z.boolean().optional(),
  })
  .strict();
export type UpdatePrivateAssetRequest = z.infer<
  typeof UpdatePrivateAssetRequestSchema
>;

export const PromoteAssetRequestSchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(160).optional(),
    summary: z.string().trim().min(1).max(512).optional(),
    tags: z.array(z.string().min(1).max(60)).max(24).optional(),
    sourceRepoName: z.string().trim().max(160).optional(),
  })
  .strict();
export type PromoteAssetRequest = z.infer<typeof PromoteAssetRequestSchema>;

export const RepoAssetScanCandidateSchema = z
  .object({
    relativePath: z.string().min(1).max(512),
    suggestedName: z.string().min(1).max(160),
    category: AssetCategorySchema,
    kind: AssetKindSchema,
    summary: z.string().max(512),
    tags: z.array(z.string().min(1).max(60)).default([]),
    mediaType: z.enum(["code", "style", "binary"]),
    importHint: z.string().max(2048).optional(),
    alreadyTracked: z.boolean().default(false),
  })
  .strict();
export type RepoAssetScanCandidate = z.infer<
  typeof RepoAssetScanCandidateSchema
>;

const VISUAL_KINDS: ReadonlySet<AssetKind> = new Set([
  "icon",
  "brand_icon",
  "font",
  "illustration",
  "photo",
  "avatar",
  "emoji",
  "pattern_texture",
  "map_geo",
]);

const MOTION_MEDIA_KINDS: ReadonlySet<AssetKind> = new Set([
  "gif",
  "lottie_rive",
  "motion_preset",
  "audio_sfx",
  "model_3d",
  "stock_video",
]);

const UI_SYSTEM_KINDS: ReadonlySet<AssetKind> = new Set([
  "headless_component",
  "ui_component",
  "marketing_block",
  "chart_viz",
  "design_tokens",
  "page_template",
  "email_template",
]);

/** Derives the canonical AssetCategory for any AssetKind. */
export function categoryForAssetKind(kind: AssetKind): AssetCategory {
  if (VISUAL_KINDS.has(kind)) return "visual";
  if (MOTION_MEDIA_KINDS.has(kind)) return "motion_media";
  if (UI_SYSTEM_KINDS.has(kind)) return "ui_system";
  return "code_logic";
}

export const AssetCacheStatsSchema = z
  .object({
    entryCount: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative(),
    maxBytes: z.number().int().positive(),
    cacheDir: z.string(),
  })
  .strict();
export type AssetCacheStats = z.infer<typeof AssetCacheStatsSchema>;

/** True only for license tiers legally eligible to be mirrored into Project OS CDN. */
export function canMirrorLicenseTier(tier: AssetLicenseTier): boolean {
  return tier === "oss_permissive" || tier === "oss_attribution";
}

/** True when installing the asset must record an attribution entry. */
export function requiresAttribution(tier: AssetLicenseTier): boolean {
  return tier === "oss_attribution" || tier === "free_api_no_redistribute";
}

/** Browser-safe lightweight starter kit list for immediate UI/mock rendering. */
export const STARTER_ASSET_PACK_SUMMARIES: ReadonlyArray<{
  id: string;
  name: string;
  nameZh: string;
  description: string;
  descriptionZh: string;
  recommendedRoles: string[];
}> = [
  {
    id: "kit-saas-clean",
    name: "Modern SaaS Clean",
    nameZh: "现代 SaaS 极简包",
    description: "Lucide icons, Inter font, shadcn/ui, neutral tokens, Zod forms, TanStack Table.",
    descriptionZh: "Lucide 图标 + Inter 字体 + shadcn/ui + 中性色板 + Zod 表单 + TanStack Table。",
    recommendedRoles: ["frontend", "fullstack", "ui-designer"],
  },
  {
    id: "kit-tech-dark",
    name: "Tech Dark DevTool",
    nameZh: "科技感暗黑工具包",
    description: "Solid dark tokens, JetBrains Mono, Lucide, ECharts dark templates, Motion presets.",
    descriptionZh: "纯色暗黑科技 Token + JetBrains Mono + Lucide + ECharts 暗黑图表 + 克制微动效。",
    recommendedRoles: ["frontend", "dashboard", "devtool"],
  },
  {
    id: "kit-landing-modern",
    name: "Modern Landing Page",
    nameZh: "营销官网 / 展示页包",
    description: "Phosphor icons, display typography, Magic/Origin UI blocks, Open Peeps, Pexels.",
    descriptionZh: "Phosphor 图标 + 标题字体 + Magic/Origin UI 精选区块 + Open Peeps + 摄影图库。",
    recommendedRoles: ["landing", "growth", "frontend"],
  },
  {
    id: "kit-forms-zod",
    name: "Verified Forms & Validation",
    nameZh: "表单与校验工程包",
    description: "React Hook Form + Zod templates, any-rule validators, Faker.js / MSW mocks.",
    descriptionZh: "React Hook Form + Zod 表单模板 + any-rule 中文校验 + Faker.js / MSW 联调。",
    recommendedRoles: ["fullstack", "frontend", "form-engineer"],
  },
  {
    id: "kit-cn-editorial",
    name: "Chinese Editorial & Docs",
    nameZh: "中文内容与阅读包",
    description: "LXGW WenKai + Noto Sans SC fonts, readable typography scale, clean editorial tokens.",
    descriptionZh: "落霞孤鹜文楷 + 思源黑体 + 舒适中文排版 Token + 简洁阅读卡片模板。",
    recommendedRoles: ["content", "docs", "frontend"],
  },
  {
    id: "kit-game-2d-starter",
    name: "2D / Interactive Starter",
    nameZh: "轻量互动 / 小游戏包",
    description: "Kenney CC0 audio & 3D assets, Lottie micro-animations, XState workflow recipes.",
    descriptionZh: "Kenney CC0 音效与 3D 模型 + Lottie 微动效 + 状态机交互模板。",
    recommendedRoles: ["creative", "game", "frontend"],
  },
];
