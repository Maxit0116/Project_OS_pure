import type { AgentCatalogView } from '@contracts/agent-marketplace'
import type { McpCatalogView } from '@contracts/mcp-catalog'
import type { RulesCatalogView } from '@contracts/rules-marketplace'
import type { SkillCatalogView } from '@contracts/skill-marketplace'
import type { StencilCatalogView } from '@contracts/stencil-marketplace'
import type { WorkflowCatalogView } from '@contracts/workflow-marketplace'
import agentCatalog from '../../../services/agent-marketplace/bundled/catalog.json'
import skillCatalog from '../../../services/skill-marketplace/bundled/catalog.json'
import mcpCatalog from '../../../services/mcp-catalog/bundled/catalog.json'
import rulesCatalog from '../../../services/rules-marketplace/bundled/catalog.json'
import workflowCatalog from '../../../services/workflow-marketplace/bundled/catalog.json'
import stencilCatalog from '../../../services/stencil-marketplace/bundled/catalog.json'

const fetchedAt = '2026-12-15T10:00:00.000Z'

function asView<TDocument, TView>(document: TDocument): TView {
  return {
    document,
    source: 'bundled',
    fetchedAt,
  } as unknown as TView
}

/** Bundled marketplace catalogs for sample-ui-workbench (zero network). */
export const sampleMarketplaceCatalogFixtures = {
  agents: asView<typeof agentCatalog, AgentCatalogView>(agentCatalog),
  skills: asView<typeof skillCatalog, SkillCatalogView>(skillCatalog),
  mcp: asView<typeof mcpCatalog, McpCatalogView>(mcpCatalog),
  rules: asView<typeof rulesCatalog, RulesCatalogView>(rulesCatalog),
  workflows: asView<typeof workflowCatalog, WorkflowCatalogView>(workflowCatalog),
  stencils: asView<typeof stencilCatalog, StencilCatalogView>(stencilCatalog),
}
