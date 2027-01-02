import type {
  AgentCatalogListing,
  McpCatalogListing,
  RulesCatalogListing,
  SkillCatalogListing,
  StencilCatalogListing,
  WorkflowCatalogListing,
} from '@contracts/index'
import {
  collectAgentDependencyLinks,
  type MarketplaceDependencyLink,
} from './marketplaceDependencies'

export interface MarketplaceFact {
  label: string
  value: string
}

export interface MarketplaceProfileSection {
  title: string
  paragraphs?: string[]
  bullets?: string[]
  chips?: string[]
}

export interface MarketplaceDetailModel {
  facts: MarketplaceFact[]
  overview?: string
  homepage?: string
  riskNote?: string
  setupNotes: string[]
  installConfigTitle: string
  installConfig?: string
  credentials?: MarketplaceFact[]
  envVars?: MarketplaceFact[]
  headers?: MarketplaceFact[]
  tools?: string[]
  companionFiles?: string[]
  frontmatter?: MarketplaceFact[]
  documentationTitle: string
  documentation?: string
  installPath?: string
  /** Missing Skill / MCP / Rules dependencies (informational). */
  dependencyNotes?: string[]
  /** Structured deps for jump-to-tab install (CMP-5.1). */
  dependencyLinks?: MarketplaceDependencyLink[]
  /** Specialist Template Profile sections (Agents tab). */
  profileSections?: MarketplaceProfileSection[]
  /** Agent decision strip: short tagline only. */
  tagline?: string
  /** Agent decision strip: longer description (may fold into About). */
  longDescription?: string
  /** Chips shown above the fold (capabilities + task types). */
  previewChips?: string[]
  /** Compact facts for the hire decision (dept / model / loop role). */
  keyFacts?: MarketplaceFact[]
  /** Install identity facts (ids / path / trust / version). */
  technicalFacts?: MarketplaceFact[]
  /** Profile sections that explain role fit (responsibilities / boundaries / caps). */
  aboutSections?: MarketplaceProfileSection[]
  /** Collaboration contracts (I/O / handoff / validation / knowledge). */
  collaborationSections?: MarketplaceProfileSection[]
  /** Permission hint chips as a dedicated fold. */
  permissionSection?: MarketplaceProfileSection
}

function skillInstallId(listingId: string): string {
  return listingId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
}

function parseSkillMarkdown(raw: string): {
  frontmatter: Record<string, string>
  body: string
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(raw.trim())
  if (!match) return { frontmatter: {}, body: raw.trim() }
  const frontmatter: Record<string, string> = {}
  for (const line of match[1]!.split('\n')) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    if (key) frontmatter[key] = value
  }
  return { frontmatter, body: match[2]!.trim() }
}

function mcpInstallConfig(listing: McpCatalogListing): string {
  if (listing.transport === 'stdio') {
    const args = listing.args?.length ? ` ${listing.args.join(' ')}` : ''
    return `${listing.command ?? ''}${args}`.trim()
  }
  return listing.url ?? ''
}

function mcpConfigSnippet(listing: McpCatalogListing): string {
  if (listing.transport === 'stdio') {
    const payload: Record<string, unknown> = {
      command: listing.command,
      ...(listing.args?.length ? { args: listing.args } : {}),
      ...(listing.env ? { env: listing.env } : {}),
      ...(listing.cwd ? { cwd: listing.cwd } : {}),
    }
    return JSON.stringify(payload, null, 2)
  }
  const payload: Record<string, unknown> = {
    url: listing.url,
    ...(listing.headers ? { headers: listing.headers } : {}),
  }
  return JSON.stringify(payload, null, 2)
}

export function buildMcpDetailModel(
  listing: McpCatalogListing,
  labels: {
    listingId: string
    version: string
    trust: string
    transport: string
    authRequired: string
    yes: string
    no: string
    curated: string
    community: string
    installConfig: string
    documentation: string
    cwd: string
    gettingStartedDisabled: string
    gettingStartedPermissions: string
    gettingStartedAuth: string
    communityRisk: string
    authTokenHint: string
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const facts: MarketplaceFact[] = [
    { label: labels.listingId, value: listing.id },
    { label: labels.version, value: listing.version },
    {
      label: labels.trust,
      value: community ? labels.community : labels.curated,
    },
    { label: labels.transport, value: listing.transport },
    {
      label: labels.authRequired,
      value: listing.requiresAuth ? labels.yes : labels.no,
    },
  ]
  if (listing.cwd) {
    facts.push({ label: labels.cwd, value: listing.cwd })
  }

  const setupNotes = [
    labels.gettingStartedDisabled,
    labels.gettingStartedPermissions,
  ]
  if (listing.requiresAuth) setupNotes.push(labels.gettingStartedAuth)

  const envVars = listing.env
    ? Object.entries(listing.env).map(([label, value]) => ({ label, value }))
    : undefined
  const headers = listing.headers
    ? Object.entries(listing.headers).map(([label, value]) => ({
        label,
        value,
      }))
    : undefined

  const launch = mcpInstallConfig(listing)
  const snippet = mcpConfigSnippet(listing)

  return {
    facts,
    overview: listing.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes,
    installConfigTitle: labels.installConfig,
    installConfig: launch ? `${launch}\n\n${snippet}` : snippet,
    credentials: listing.requiresAuth
      ? [{ label: labels.authRequired, value: labels.authTokenHint }]
      : undefined,
    envVars,
    headers,
    tools: listing.toolAllowlist?.length ? [...listing.toolAllowlist] : undefined,
    documentationTitle: labels.documentation,
    documentation: undefined,
  }
}
export function buildSkillDetailModel(
  listing: SkillCatalogListing,
  labels: {
    listingId: string
    installId: string
    version: string
    trust: string
    curated: string
    community: string
    installPath: string
    installConfig: string
    documentation: string
    gettingStartedPath: string
    gettingStartedInvoke: string
    communityRisk: string
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const installId = skillInstallId(listing.id)
  const installPath = `.projectos/skills/${installId}/`
  const parsed = parseSkillMarkdown(listing.skillMarkdown)
  const frontmatter = Object.entries(parsed.frontmatter).map(([label, value]) => ({
    label,
    value,
  }))
  const companionFiles = listing.files ? Object.keys(listing.files).sort() : undefined

  return {
    facts: [
      { label: labels.listingId, value: listing.id },
      { label: labels.installId, value: installId },
      { label: labels.version, value: listing.version },
      {
        label: labels.trust,
        value: community ? labels.community : labels.curated,
      },
      { label: labels.installPath, value: installPath },
    ],
    overview: listing.description ?? parsed.frontmatter.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes: [labels.gettingStartedPath, labels.gettingStartedInvoke],
    installConfigTitle: labels.installConfig,
    installConfig: installPath,
    companionFiles,
    frontmatter: frontmatter.length > 0 ? frontmatter : undefined,
    documentationTitle: labels.documentation,
    documentation: parsed.body || listing.skillMarkdown.trim(),
    installPath,
  }
}

export function buildRulesDetailModel(
  listing: RulesCatalogListing,
  labels: {
    listingId: string
    installId: string
    version: string
    trust: string
    curated: string
    community: string
    installPath: string
    installConfig: string
    documentation: string
    gettingStartedPath: string
    gettingStartedInvoke: string
    communityRisk: string
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const installId = skillInstallId(listing.id)
  const installPath = `.projectos/rules/${installId}/`
  const fileNames = Object.keys(listing.files).sort()
  const primaryFile = fileNames[0]
  const documentation = primaryFile ? listing.files[primaryFile] : undefined

  return {
    facts: [
      { label: labels.listingId, value: listing.id },
      { label: labels.installId, value: installId },
      { label: labels.version, value: listing.version },
      {
        label: labels.trust,
        value: community ? labels.community : labels.curated,
      },
      { label: labels.installPath, value: installPath },
    ],
    overview: listing.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes: [labels.gettingStartedPath, labels.gettingStartedInvoke],
    installConfigTitle: labels.installConfig,
    installConfig: installPath,
    companionFiles: fileNames,
    documentationTitle: labels.documentation,
    documentation,
    installPath,
  }
}

export function buildAgentDetailModel(
  listing: AgentCatalogListing,
  labels: {
    listingId: string
    installId: string
    version: string
    trust: string
    curated: string
    community: string
    installPath: string
    installConfig: string
    documentation: string
    gettingStartedPath: string
    gettingStartedInvoke: string
    communityRisk: string
    dependsOnSkills: string
    dependsOnMcp: string
    dependsOnRules: string
    dependsOnMissing: string
    none: string
    department?: string
    modelTier?: string
    loopRole?: string
    responsibilities?: string
    boundaries?: string
    capabilities?: string
    taskTypes?: string
    knowledge?: string
    inputContract?: string
    outputContract?: string
    handoff?: string
    validation?: string
    permissionHints?: string
    recommendedOnly?: string
  },
  installed?: {
    skillIds?: Set<string>
    mcpListingIds?: Set<string>
    rulesPackIds?: Set<string>
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const installId = `agent_mkt_${skillInstallId(listing.id)}`
  const installPath = `.projectos/agent-definitions/${installId}.json`
  const skillDeps = [
    ...new Set([...(listing.skillIds ?? []), ...(listing.dependsOn?.skills ?? [])]),
  ]
  const mcpDeps = listing.dependsOn?.mcpListings ?? []
  const rulesDeps = listing.dependsOn?.rules ?? []
  const dependencyLinks = collectAgentDependencyLinks({
    skillIds: skillDeps,
    mcpListingIds: mcpDeps,
    rulesPackIds: rulesDeps,
    installed,
  })
  const missing = dependencyLinks.filter((link) => link.missing)
  const dependencyNotes = [
    `${labels.dependsOnSkills}: ${skillDeps.length ? skillDeps.join(', ') : labels.none}`,
    `${labels.dependsOnMcp}: ${mcpDeps.length ? mcpDeps.join(', ') : labels.none}`,
    `${labels.dependsOnRules}: ${rulesDeps.length ? rulesDeps.join(', ') : labels.none}`,
    ...(missing.length
      ? [
          `${labels.dependsOnMissing}: ${missing
            .map((link) => `${link.kind}:${link.listingId}`)
            .join(', ')}`,
        ]
      : []),
    ...(labels.recommendedOnly ? [labels.recommendedOnly] : []),
  ]

  const technicalFacts: MarketplaceFact[] = [
    { label: labels.listingId, value: listing.id },
    { label: labels.installId, value: installId },
    { label: labels.version, value: listing.version },
    {
      label: labels.trust,
      value: community ? labels.community : labels.curated,
    },
    { label: labels.installPath, value: installPath },
  ]
  const keyFacts: MarketplaceFact[] = []
  if (listing.department && labels.department) {
    keyFacts.push({ label: labels.department, value: listing.department })
  }
  if (listing.modelTierHint && labels.modelTier) {
    keyFacts.push({ label: labels.modelTier, value: listing.modelTierHint })
  }
  if (listing.suggestedLoopAgentRole && labels.loopRole) {
    keyFacts.push({
      label: labels.loopRole,
      value: listing.suggestedLoopAgentRole,
    })
  }
  const facts = [...keyFacts, ...technicalFacts]

  const aboutSections: MarketplaceProfileSection[] = []
  if (listing.responsibilities?.length && labels.responsibilities) {
    aboutSections.push({
      title: labels.responsibilities,
      bullets: listing.responsibilities,
    })
  }
  if (listing.boundaries?.length && labels.boundaries) {
    aboutSections.push({
      title: labels.boundaries,
      bullets: listing.boundaries,
    })
  }
  if (listing.capabilityTags?.length && labels.capabilities) {
    aboutSections.push({
      title: labels.capabilities,
      chips: listing.capabilityTags,
    })
  }
  if (listing.taskTypes?.length && labels.taskTypes) {
    aboutSections.push({
      title: labels.taskTypes,
      chips: listing.taskTypes,
    })
  }

  const collaborationSections: MarketplaceProfileSection[] = []
  if (listing.knowledgeContext?.trim() && labels.knowledge) {
    collaborationSections.push({
      title: labels.knowledge,
      paragraphs: [listing.knowledgeContext.trim()],
    })
  }
  if (listing.inputContract?.trim() && labels.inputContract) {
    collaborationSections.push({
      title: labels.inputContract,
      paragraphs: [listing.inputContract.trim()],
    })
  }
  if (listing.outputContract?.trim() && labels.outputContract) {
    collaborationSections.push({
      title: labels.outputContract,
      paragraphs: [listing.outputContract.trim()],
    })
  }
  if (listing.handoffRules?.trim() && labels.handoff) {
    collaborationSections.push({
      title: labels.handoff,
      paragraphs: [listing.handoffRules.trim()],
    })
  }
  if (listing.validationCriteria?.trim() && labels.validation) {
    collaborationSections.push({
      title: labels.validation,
      paragraphs: [listing.validationCriteria.trim()],
    })
  }

  const permissionSection =
    listing.permissionHints?.length && labels.permissionHints
      ? {
          title: labels.permissionHints,
          chips: listing.permissionHints,
        }
      : undefined

  const profileSections = [
    ...aboutSections,
    ...collaborationSections,
    ...(permissionSection ? [permissionSection] : []),
  ]

  const previewChips = [
    ...(listing.capabilityTags ?? []).slice(0, 4),
    ...(listing.taskTypes ?? []).slice(0, 3),
  ]

  return {
    facts,
    keyFacts,
    technicalFacts,
    tagline: listing.tagline,
    longDescription: listing.description,
    previewChips: previewChips.length ? previewChips : undefined,
    overview: listing.tagline
      ? `${listing.tagline}${listing.description ? `\n\n${listing.description}` : ''}`
      : listing.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes: [labels.gettingStartedPath, labels.gettingStartedInvoke],
    installConfigTitle: labels.installConfig,
    installConfig: installPath,
    documentationTitle: labels.documentation,
    documentation: listing.instructions || undefined,
    installPath,
    dependencyNotes,
    dependencyLinks,
    aboutSections: aboutSections.length ? aboutSections : undefined,
    collaborationSections: collaborationSections.length
      ? collaborationSections
      : undefined,
    permissionSection,
    ...(profileSections.length ? { profileSections } : {}),
  }
}

export function buildWorkflowDetailModel(
  listing: WorkflowCatalogListing,
  labels: {
    listingId: string
    installId: string
    version: string
    trust: string
    curated: string
    community: string
    installPath: string
    installConfig: string
    documentation: string
    gettingStartedPath: string
    gettingStartedInvoke: string
    communityRisk: string
    nodeCount: string
    edgeCount: string
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const installId = skillInstallId(listing.id)
  const installPath = `.projectos/loop-presets/${installId}.json`
  const nodeCount = listing.draft.nodes.length
  const edgeCount = listing.draft.edges.length

  return {
    facts: [
      { label: labels.listingId, value: listing.id },
      { label: labels.installId, value: installId },
      { label: labels.version, value: listing.version },
      {
        label: labels.trust,
        value: community ? labels.community : labels.curated,
      },
      { label: labels.installPath, value: installPath },
      { label: labels.nodeCount, value: String(nodeCount) },
      { label: labels.edgeCount, value: String(edgeCount) },
    ],
    overview: listing.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes: [labels.gettingStartedPath, labels.gettingStartedInvoke],
    installConfigTitle: labels.installConfig,
    installConfig: installPath,
    documentationTitle: labels.documentation,
    documentation: listing.draft.graphPrompt || undefined,
    installPath,
  }
}

export function buildStencilDetailModel(
  listing: StencilCatalogListing,
  labels: {
    listingId: string
    installId: string
    version: string
    trust: string
    curated: string
    community: string
    installPath: string
    installConfig: string
    documentation: string
    gettingStartedPath: string
    gettingStartedInvoke: string
    communityRisk: string
    stencilCount: string
    licenseNotes: string
  },
): MarketplaceDetailModel {
  const community = listing.trustTier === 'community'
  const installId = skillInstallId(listing.id)
  const installPath = `.projectos/stencils/${installId}.json`
  const licenseLines = [
    ...new Set(
      listing.stencils
        .map((stencil) => stencil.licenseNote?.trim())
        .filter((note): note is string => Boolean(note)),
    ),
  ]
  const companionFiles = listing.stencils.map((stencil) => stencil.id).sort()

  return {
    facts: [
      { label: labels.listingId, value: listing.id },
      { label: labels.installId, value: installId },
      { label: labels.version, value: listing.version },
      {
        label: labels.trust,
        value: community ? labels.community : labels.curated,
      },
      { label: labels.installPath, value: installPath },
      { label: labels.stencilCount, value: String(listing.stencils.length) },
      ...(licenseLines.length
        ? [{ label: labels.licenseNotes, value: licenseLines.join(' · ') }]
        : []),
    ],
    overview: listing.description,
    homepage: listing.homepage,
    riskNote: community ? labels.communityRisk : undefined,
    setupNotes: [labels.gettingStartedPath, labels.gettingStartedInvoke],
    installConfigTitle: labels.installConfig,
    installConfig: installPath,
    companionFiles,
    documentationTitle: labels.documentation,
    documentation: listing.stencils
      .map((stencil) => `${stencil.title}: ${stencil.description}`)
      .join('\n\n'),
    installPath,
  }
}
