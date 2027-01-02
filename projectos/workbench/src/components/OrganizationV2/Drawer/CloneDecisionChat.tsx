import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import type { OrgClone } from '../state/types'
import ConflictGateCard from './ConflictGateCard'
import SteeringBadgeRow from './SteeringBadgeRow'
import styles from './FocusDrawer.module.css'

interface Props {
  clone: OrgClone
}

export default function CloneDecisionChat({ clone }: Props) {
  const { ts } = useI18n()
  const selectClone = useOrganizationV2Store((s) => s.selectClone)
  const resolveConflictAbandonAndSwitch = useOrganizationV2Store(
    (s) => s.resolveConflictAbandonAndSwitch,
  )
  const resolveConflictKeepAndFork = useOrganizationV2Store((s) => s.resolveConflictKeepAndFork)

  return (
    <div className={styles.decisionChat} data-clone-decision-chat="">
      <div className={styles.chatLabel}>{ts('organizationV2.chat.title')}</div>
      <div className={styles.chatStream} data-decision-chat-stream="">
        {clone.messages.map((message) => (
          <div
            key={message.id}
            className={styles.chatMessage}
            data-chat-role={message.role}
            data-message-id={message.id}
          >
            <div className={styles.chatMeta}>
              <span>
                {message.role === 'human'
                  ? ts('organizationV2.chat.human')
                  : message.role === 'coordinator'
                    ? ts('organizationV2.chat.coordinator')
                    : ts('organizationV2.chat.system')}
              </span>
              <span>{message.createdAtLabel}</span>
            </div>
            <div className={styles.chatText}>{message.text}</div>
            {message.role === 'human' ? (
              <SteeringBadgeRow
                steeringClass={message.steeringClass}
                forkedCloneId={message.forkedCloneId}
                onOpenFork={(id) => selectClone(id)}
              />
            ) : null}
            {message.steeringClass === 'conflict_gate' ? (
              <ConflictGateCard
                text={message.text}
                onAbandonSwitch={() => void resolveConflictAbandonAndSwitch(clone.id, message.text)}
                onKeepAndFork={() => void resolveConflictKeepAndFork(clone.id, message.text)}
              />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
