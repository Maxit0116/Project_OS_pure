import type { CSSProperties } from 'react'
import { hashHue, type AgentPoolAgentIdentity } from './agentIdentity'
import styles from './AgentPoolRow.module.css'

interface Props {
  agent: AgentPoolAgentIdentity
  modelLabel: string
}

export default function AgentPoolAgentAvatar({ agent, modelLabel }: Props) {
  const hue = hashHue(agent.seed)
  const title = [agent.displayName, agent.roleLabel, modelLabel].filter(Boolean).join(' · ')
  return (
    <span
      className={styles.agentAvatar}
      data-kind={agent.kind}
      style={{ '--pool-agent-hue': `${hue}` } as CSSProperties}
      title={title}
      aria-label={title}
    >
      {agent.mark}
    </span>
  )
}
