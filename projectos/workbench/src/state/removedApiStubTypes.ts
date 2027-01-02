/** Local stand-ins for features/MCP types removed from pure contracts.
 * Team cooperation types now live in `@contracts/team-cooperation`.
 */

export type {
  TeamSnapshot,
  TeamMeeting,
  CreateIdeaInput,
  EndWorkInput,
  CreateDecisionInput,
  UpdateDecisionInput,
  UpsertTeamPersonInput,
} from '@contracts/index'

export type FeaturesFile = {
  manifest: { generated_at?: string }
  epics: Array<{ id: string; name: string }>
  features: Array<{
    id: string
    epicId: string
    name: string
    summary?: string
    nodeId?: string
    workUnitId?: string
    steps: Array<{
      name: string
      role: string
      refs?: Array<{ file: string; lines?: [number, number] }>
    }>
  }>
}

export type FeaturesLayout = Record<string, unknown>
export type FeaturesStaleness = Record<string, unknown>

export type ExternalAgentConfig = { id: string; authRef?: string }

export type RelatedKnowledge = Record<string, unknown>
export type DailyBrief = Record<string, unknown>
export type DailyBriefNarrative = {
  id: string
  published?: { prNumber?: number }
}

export type AnchorRef = { kind: 'node'; id: string } | { kind: string; id: string }
export type TeamBrainAnswer = { answer: string; recorded?: boolean }

export type GitSyncStatus = { lastError?: string | null }

export type GitSyncSettingsPatch = Record<string, unknown>
export type GitCommitInput = { message: string }
