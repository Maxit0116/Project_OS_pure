import type { ModelProfile, ProjectOSApi, ProjectOSSettings } from '@contracts/index'

export const DEEPSEEK_DEV_PROFILE_ID = 'deepseek-v4-flash'

const DEEPSEEK_DEV_PROFILE: Omit<ModelProfile, 'apiKeyRef' | 'isDefault'> = {
  id: DEEPSEEK_DEV_PROFILE_ID,
  name: 'DeepSeek V4 Flash',
  provider: 'custom',
  apiFormat: 'openai_chat',
  displayName: 'DeepSeek V4 Flash',
  model: 'deepseek-v4-flash',
  baseUrl: 'https://api.deepseek.com',
}

/**
 * DEV Desktop helper: append/update the DeepSeek profile without dropping
 * existing modelProfiles that agentProfiles still reference (e.g. sample-ui-workbench).
 */
export async function seedDeepSeekDevProfile(
  client: ProjectOSApi,
  projectId: string,
): Promise<ProjectOSSettings | null> {
  const apiKey = import.meta.env.VITE_DEEPSEEK_API_KEY?.trim()
  if (!import.meta.env.DEV || !apiKey) {
    return null
  }

  const current = await client.getSettings(projectId)
  const apiKeyRef = `model_profile:${DEEPSEEK_DEV_PROFILE_ID}`
  await client.setSecret(apiKeyRef, apiKey)

  const deepseekProfile: ModelProfile = {
    ...DEEPSEEK_DEV_PROFILE,
    apiKeyRef,
    isDefault: true,
  }

  const preserved = current.modelProfiles
    .filter((profile) => profile.id !== DEEPSEEK_DEV_PROFILE_ID)
    .map((profile) => ({ ...profile, isDefault: false }))

  const modelProfiles = [deepseekProfile, ...preserved]
  const defaultAgentProfileId =
    current.execution.defaultAgentProfileId ||
    current.agentProfiles[0]?.id ||
    'default-feature'

  return client.updateSettings(projectId, {
    presentationMode: current.presentationMode,
    modelProfiles,
    execution: {
      ...current.execution,
      mode: current.execution.mode === 'auto' ? 'auto' : 'model',
      defaultModelProfileId: DEEPSEEK_DEV_PROFILE_ID,
      defaultAgentProfileId,
      thinkingDepth: current.execution.thinkingDepth ?? 'off',
      changeExecutionPolicy: current.execution.changeExecutionPolicy ?? 'automatic',
    },
  })
}
