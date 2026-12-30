export function settingsViewForPrompt(text: string): string | null {
  const value = text.toLowerCase()
  if (/(api key|模型|model|密钥)/i.test(value)) return 'models'
  if (/(语音|voice|麦克风|microphone)/i.test(value)) return 'voice'
  if (/(主题|theme|外观)/i.test(value)) return 'theme'
  if (/(语言|language|locale)/i.test(value)) return 'language'
  if (/(通知|notification)/i.test(value)) return 'notifications'
  if (/(github|团队)/i.test(value)) return 'teamGithub'
  if (/(mcp)/i.test(value)) return 'mcp'
  if (/(agent|智能体)/i.test(value)) return 'agents'
  if (/(spatial pin|截图钉)/i.test(value)) return 'spatialPin'
  if (/(快捷键|shortcut|主输入框|main prompt)/i.test(value)) return 'general'
  return null
}
