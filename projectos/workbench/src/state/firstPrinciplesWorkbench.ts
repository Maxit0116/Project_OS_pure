import type {
  AskSubMode,
  FirstPrinciplesAnswerKind,
  FirstPrinciplesHandoffTarget,
  FirstPrinciplesOrigin,
  FirstPrinciplesSession,
  FirstPrinciplesThesis,
} from '@contracts/index'
import {
  answerFirstPrinciplesScopeRound,
  answerFirstPrinciplesTurn,
  buildDiagramPrompt,
  buildHandoffPayload,
  confirmFirstPrinciplesThesis,
  createFirstPrinciplesSession,
  diagramKindFromL4Answer,
} from '../../../services/first-principles/index'
import { getStoreMessage } from '../i18n/storeMessages'
import type { Locale } from '../i18n/types'
import { useChatSessionStore } from './chatSessionStore'
import { useDiagramGraphStore } from './diagramGraphStore'

function msgId() {
  return `msg_${globalThis.crypto.randomUUID()}`
}

export async function persistFirstPrinciplesSession(
  client: {
    upsertThesisSession: (
      projectId: string,
      session: FirstPrinciplesSession,
    ) => Promise<FirstPrinciplesSession>
  } | null,
  projectId: string | undefined,
  session: FirstPrinciplesSession,
): Promise<FirstPrinciplesSession> {
  if (!client || !projectId) return session
  try {
    return await client.upsertThesisSession(projectId, session)
  } catch {
    return session
  }
}

export function startFirstPrinciplesSession(input: {
  projectId: string
  vision: string
  chatSessionId?: string | null
  origin?: FirstPrinciplesOrigin
}): FirstPrinciplesSession {
  return createFirstPrinciplesSession({
    projectId: input.projectId,
    vision: input.vision,
    ...(input.chatSessionId ? { chatSessionId: input.chatSessionId } : {}),
    ...(input.origin ? { origin: input.origin } : {}),
  })
}

export function applyFirstPrinciplesAnswer(
  session: FirstPrinciplesSession,
  input: {
    questionId: string
    kind: FirstPrinciplesAnswerKind
    selectedOptionId?: string
    text?: string
  },
): FirstPrinciplesSession {
  return answerFirstPrinciplesTurn(session, {
    questionId: input.questionId,
    kind: input.kind,
    ...(input.selectedOptionId ? { selectedOptionId: input.selectedOptionId } : {}),
    ...(input.text ? { text: input.text } : {}),
  })
}

export function applyFirstPrinciplesScopeRound(
  session: FirstPrinciplesSession,
  answers: Array<{
    questionId: string
    kind: FirstPrinciplesAnswerKind
    selectedOptionId?: string
    text?: string
  }>,
): FirstPrinciplesSession {
  return answerFirstPrinciplesScopeRound(session, answers)
}

export function confirmThesisOnSession(
  session: FirstPrinciplesSession,
  thesis: FirstPrinciplesThesis,
  acknowledgeLowConfidence: boolean,
): FirstPrinciplesSession {
  return confirmFirstPrinciplesThesis(session, thesis, acknowledgeLowConfidence)
}

export function pivotFirstPrinciplesSession(
  session: FirstPrinciplesSession,
): FirstPrinciplesSession {
  const restarted = createFirstPrinciplesSession({
    projectId: session.projectId,
    vision: session.rawVision,
    ...(session.chatSessionId ? { chatSessionId: session.chatSessionId } : {}),
    ...(session.origin ? { origin: session.origin } : {}),
  })
  return {
    ...restarted,
    atomicClaims: session.atomicClaims,
    killedAlternatives: session.killedAlternatives,
    nonGoals: session.nonGoals,
    acceptanceSignals: session.acceptanceSignals,
    problemStatement: session.problemStatement,
    painOwner: session.painOwner,
  }
}

export async function maybeGenerateFirstPrinciplesDiagram(
  session: FirstPrinciplesSession,
): Promise<FirstPrinciplesSession> {
  if (session.currentLayerId !== 'L4' && session.status !== 'thesis_review') {
    return session
  }
  const kind = diagramKindFromL4Answer(session)
  if (!kind) return session
  const diagramStore = useDiagramGraphStore.getState()
  try {
    await diagramStore.ensureSkill()
    await diagramStore.loadForWorkspace()
    if (!diagramStore.styleChosen) {
      await diagramStore.ensureUnifiedStyle()
    }
    diagramStore.setComposerDraft(buildDiagramPrompt(session, kind))
    const artifact = await diagramStore.generate('chat', { asNew: true })
    if (!artifact) return session
    return {
      ...session,
      diagramIds: [...new Set([...session.diagramIds, artifact.id])],
      updatedAt: new Date().toISOString(),
    }
  } catch {
    return session
  }
}

export function assistantReflectMessage(
  session: FirstPrinciplesSession,
  locale: Locale,
): { id: string; role: 'assistant'; content: string; format: 'markdown'; timestamp: string } {
  if (session.status === 'conflict' && session.pendingConflict) {
    return {
      id: msgId(),
      role: 'assistant',
      content: `**${getStoreMessage(locale, 'firstPrinciples.conflict.title')}**\n\n${session.pendingConflict.summary}`,
      format: 'markdown',
      timestamp: new Date().toISOString(),
    }
  }
  const reflect =
    session.activeQuestion?.reflect ||
    (session.status === 'thesis_review'
      ? getStoreMessage(locale, 'firstPrinciples.thesis.intro')
      : getStoreMessage(locale, 'firstPrinciples.started'))
  const question = session.activeQuestion?.question
  const scopeLead =
    session.status === 'scope_active'
      ? session.activeScopeQuestions?.[0]?.reflect || session.activeScopeQuestions?.[0]?.question
      : undefined
  const body = question
    ? `${reflect}\n\n**${question}**`
    : scopeLead
      ? `${scopeLead}`
      : reflect
  // First turn of an inbox idea: say where it came from and what DeepTalk will do with it.
  const isFirstTurn = session.turnCount === 0 && session.status === 'layer_active'
  const content =
    session.origin?.kind === 'reminder_memo' && isFirstTurn
      ? `${getStoreMessage(locale, 'firstPrinciples.fromMemoIntro')}\n\n${body}`
      : body
  return {
    id: msgId(),
    role: 'assistant',
    content,
    format: 'markdown',
    timestamp: new Date().toISOString(),
  }
}

export type SettledDeepTalk = {
  brief: string
  clarifyingAnswers: Array<{
    questionId: string
    answer: string
    selectedOptionId?: string
  }>
  decidedClauses: string[]
}

export function settledDeepTalkFromPayload(
  payload: ReturnType<typeof buildHandoffPayload>,
): SettledDeepTalk {
  return {
    brief: payload.brief,
    clarifyingAnswers: payload.clarifyingAnswers,
    decidedClauses: payload.decidedClauses ?? [],
  }
}

export function withSettledDeepTalkPrompt(
  prompt: string,
  settled: SettledDeepTalk | null,
): string {
  const trimmed = prompt.trim()
  if (!settled?.brief) return trimmed
  if (trimmed.includes('# Thesis (First Principles)')) return trimmed
  return `${settled.brief}\n\nUser request:\n${trimmed}`.trim()
}

export async function runFirstPrinciplesHandoff(input: {
  session: FirstPrinciplesSession
  target: FirstPrinciplesHandoffTarget
  setAskSubMode: (mode: AskSubMode) => void
  setChatMode: (
    mode: 'ask' | 'plan' | 'change' | 'deeptalk' | 'debug' | 'anchored',
    options?: { isolate?: boolean },
  ) => Promise<void>
  setChatInput: (value: string) => void
  setComposerPin?: (pin: 'auto' | 'answer' | 'plan' | 'build') => void
  sendPrompt?: (text: string) => Promise<void>
}): Promise<ReturnType<typeof buildHandoffPayload>> {
  const payload = buildHandoffPayload(input.session, input.target)
  if (input.target === 'ask_chat') {
    input.setAskSubMode('chat')
    input.setComposerPin?.('answer')
    await input.setChatMode('change', { isolate: false })
    return payload
  }
  if (input.target === 'plan') {
    input.setAskSubMode('chat')
    input.setComposerPin?.('plan')
    await input.setChatMode('change', { isolate: false })
    input.setChatInput(payload.brief)
    return payload
  }
  input.setAskSubMode('chat')
  input.setComposerPin?.('build')
  await input.setChatMode('change', { isolate: false })
  input.setChatInput(payload.brief)
  return payload
}

export function activeChatSessionId(): string | null {
  return useChatSessionStore.getState().activeSessionId
}
