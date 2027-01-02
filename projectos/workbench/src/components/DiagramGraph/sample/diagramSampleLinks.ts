/**
 * DEV-ONLY: the link table between the Diagram Graph samples and sample chat sessions.
 * Delete with `sample/` before shipping.
 *
 * One table drives both directions, so the demo can never drift out of sync:
 *   - chat card / Agent Flow row  →  diagram   (`DiagramRef.diagramId` = sample artifact id)
 *   - diagram                     →  chat      (`artifact.origin` + `sourceSessionId`)
 *
 * The sample sessions are in-memory only (see `sampleSessionRegistry`); nothing here is persisted.
 */
import type {
  ChatMessage,
  ChatSessionRecord,
  DebugSession,
  DiagramOrigin,
  DiagramRef,
  ImplementationPlan,
} from '@contracts/index'
import type { Locale } from '../../../i18n'
import { buildAskTrace, buildDebugSession } from '../../AgentFlow/sample/agentFlowSampleData'

export const DIAGRAM_SAMPLE_SESSION_PREFIX = 'sample_diagram_chat_'
export const DIAGRAM_SAMPLE_ARTIFACT_PREFIX = 'diag_sample_'

export type DiagramSampleSessionKind = 'ask' | 'plan' | 'debug'

export const DIAGRAM_SAMPLE_SESSION_KINDS: DiagramSampleSessionKind[] = ['ask', 'plan', 'debug']

export function diagramSampleSessionId(kind: DiagramSampleSessionKind): string {
  return `${DIAGRAM_SAMPLE_SESSION_PREFIX}${kind}`
}

export function isDiagramSampleSessionId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(DIAGRAM_SAMPLE_SESSION_PREFIX))
}

export function isDiagramSampleArtifactId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(DIAGRAM_SAMPLE_ARTIFACT_PREFIX))
}

/** Which sample session (and message) first produced each sample diagram. */
interface SourceLink {
  kind: DiagramSampleSessionKind
  messageId: string
  refId: string
}

const SOURCE_BY_ARTIFACT: Record<string, SourceLink | undefined> = {
  diag_sample_architecture: { kind: 'ask', messageId: 'msg_dsample_ask_a1', refId: 'dsample_ref_architecture' },
  diag_sample_sequence: { kind: 'ask', messageId: 'msg_dsample_ask_a1', refId: 'dsample_ref_sequence' },
  diag_sample_data_flow: { kind: 'ask', messageId: 'msg_dsample_ask_a2', refId: 'dsample_ref_data_flow' },
  diag_sample_flowchart: { kind: 'plan', messageId: 'msg_dsample_plan_a', refId: 'dsample_ref_flowchart' },
  // `diag_sample_state` is intentionally standalone: it shows a diagram the person drew by hand
  // (no source chip), next to the agent-drawn ones.
}

type Copy = Record<Locale, string>

const REASON: Record<string, Copy> = {
  diag_sample_architecture: {
    en: 'The refresh path crosses four components; a picture shows who owns what.',
    zh: '刷新链路横跨四个组件，一张图能看清谁负责什么。',
  },
  diag_sample_sequence: {
    en: 'Order matters here: the 401 triggers exactly one refresh, then a replay.',
    zh: '这里顺序很关键：401 只触发一次刷新，然后重放原请求。',
  },
  diag_sample_data_flow: {
    en: 'Shows where the style guide is injected before the model call.',
    zh: '能看出风格指南是在调用模型之前注入的。',
  },
  diag_sample_flowchart: {
    en: 'The plan hinges on one decision (stash or commit); the flow makes the branches explicit.',
    zh: '这份计划的关键是“暂存还是提交”这一个决策，流程图把分支画清楚。',
  },
}

/** `sourceSessionId` + `origin` to stamp on a sample artifact so Diagram Graph can link back to chat. */
export function diagramSampleSource(
  artifactId: string,
  locale: Locale = 'en',
): { sourceSessionId: string | null; origin: DiagramOrigin } {
  const link = SOURCE_BY_ARTIFACT[artifactId]
  if (!link) return { sourceSessionId: null, origin: { trigger: 'user' } }
  return {
    sourceSessionId: diagramSampleSessionId(link.kind),
    origin: {
      trigger: 'agent',
      messageId: link.messageId,
      refId: link.refId,
      reason: REASON[artifactId]?.[locale] ?? '',
    },
  }
}

const T0 = Date.parse('2026-11-08T12:00:00.000Z')

function iso(offsetMinutes: number): string {
  return new Date(T0 + offsetMinutes * 60_000).toISOString()
}

function ref(
  artifactId: string,
  partial: Pick<DiagramRef, 'refId' | 'title' | 'visualType' | 'prompt'> & Partial<DiagramRef>,
  locale: Locale,
  minute: number,
): DiagramRef {
  return {
    status: 'ready',
    kind: 'explain',
    reason: REASON[artifactId]?.[locale] ?? '',
    diagramId: artifactId,
    createdAt: iso(minute),
    ...partial,
  }
}

function message(
  id: string,
  role: ChatMessage['role'],
  content: string,
  minute: number,
  diagramRefs?: DiagramRef[],
): ChatMessage {
  return {
    id,
    role,
    content,
    timestamp: iso(minute),
    ...(role === 'assistant' ? { format: 'markdown' as const } : {}),
    ...(diagramRefs ? { diagramRefs } : {}),
  }
}

const TEXT = {
  askTitle: { en: 'Sample · How token refresh works', zh: '示例 · 令牌刷新是怎么工作的' },
  askQ1: {
    en: 'When the access token expires, how does the web app keep the session alive?',
    zh: '访问令牌过期后，Web 应用是怎么保持登录态的？',
  },
  askA1: {
    en: 'When `GET /me` returns **401**, the client calls the refresh endpoint **once**, stores the new bearer token and replays the original request. The Local API owns the session — GitHub and Postgres are not involved in a refresh.\n\nI drew two diagrams: the system context and the refresh sequence.',
    zh: '当 `GET /me` 返回 **401** 时，客户端会**只调用一次**刷新接口，保存新的 bearer token，然后重放原请求。会话由 Local API 负责，刷新过程不会涉及 GitHub 和 Postgres。\n\n我画了两张图：系统上下文，以及刷新时序。',
  },
  askQ2: {
    en: 'And how does a prompt become a diagram artifact?',
    zh: '那一条提示词又是怎么变成画图产物的？',
  },
  askA2: {
    en: 'The prompt and type hint pass through the skill and style guide into the model gateway; the HTML is verified and written as an artifact. The data-flow diagram shows where the style guide is injected.',
    zh: '提示词和类型提示会经过 skill 与风格指南进入模型网关，生成的 HTML 经过校验后写成产物。数据流图标出了风格指南是在哪一步注入的。',
  },
  planTitle: { en: 'Sample · Safer dirty-tree repair', zh: '示例 · 更安全的脏工作区修复' },
  planQ: {
    en: 'Plan a safer dirty-tree repair in GitHub Graph.',
    zh: '规划一下：让 GitHub Graph 的脏工作区修复更安全。',
  },
  planA: {
    en: 'The plan is ready for your review below. The one real decision — stash or commit — is drawn in the attached flowchart.',
    zh: '计划已经生成，请在下方确认。其中唯一真正的决策点（暂存还是提交）画在附带的流程图里。',
  },
  planObjective: {
    en: 'Make dirty-tree repair confirm-first, stash by default, with a retry.',
    zh: '让脏工作区修复先确认、默认暂存，并支持重试。',
  },
  planStep: {
    en: 'Show a confirm sheet listing the dirty files before any repair.',
    zh: '修复前先弹出确认面板，列出所有未提交文件。',
  },
  planRationale: {
    en: 'Repair must never discard work silently.',
    zh: '修复过程绝不能悄悄丢掉用户的改动。',
  },
  debugTitle: { en: 'Sample · 401 loop after refresh', zh: '示例 · 刷新后仍然 401' },
  debugQ: {
    en: 'After a token refresh, `GET /me` keeps returning 401.',
    zh: '令牌刷新之后，`GET /me` 仍然一直返回 401。',
  },
  debugA: {
    en: 'Debug session opened. The root-cause analysis attached the refresh chain so you can see where the stale token is replayed.',
    zh: '调试会话已开启。根因分析附上了刷新链路图，可以看到旧令牌是在哪一步被重放的。',
  },
} satisfies Record<string, Copy>

function t(copy: Copy, locale: Locale): string {
  return copy[locale]
}

function head(
  kind: DiagramSampleSessionKind,
  title: string,
  chatMode: ChatSessionRecord['head']['chatMode'],
  minute: number,
): ChatSessionRecord['head'] {
  return {
    id: diagramSampleSessionId(kind),
    title,
    // `manual` keeps the auto-titler from renaming (and thereby trying to persist) a sample.
    titleSource: 'manual',
    createdAt: iso(minute),
    lastUpdatedAt: new Date().toISOString(),
    chatMode,
    isArchived: false,
    status: 'idle',
  }
}

function buildAskSession(locale: Locale): ChatSessionRecord {
  const now = Date.now()
  return {
    version: '0.2.0',
    head: head('ask', t(TEXT.askTitle, locale), 'ask', 0),
    messages: [
      message('msg_dsample_ask_q1', 'user', t(TEXT.askQ1, locale), 0),
      message('msg_dsample_ask_a1', 'assistant', t(TEXT.askA1, locale), 1, [
        ref(
          'diag_sample_architecture',
          {
            refId: 'dsample_ref_architecture',
            title: locale === 'zh' ? 'Pulse 系统上下文' : 'Pulse system context',
            visualType: 'architecture',
            prompt: 'Draw the Pulse system context: Web App, Local API, Agents, GitHub, Postgres.',
          },
          locale,
          1,
        ),
        ref(
          'diag_sample_sequence',
          {
            refId: 'dsample_ref_sequence',
            title: locale === 'zh' ? '令牌刷新时序' : 'Token refresh sequence',
            visualType: 'sequence',
            prompt: 'Sequence for bearer token refresh when GET /me returns 401.',
          },
          locale,
          1,
        ),
      ]),
      message('msg_dsample_ask_q2', 'user', t(TEXT.askQ2, locale), 3),
      message('msg_dsample_ask_a2', 'assistant', t(TEXT.askA2, locale), 4, [
        ref(
          'diag_sample_data_flow',
          {
            refId: 'dsample_ref_data_flow',
            title: locale === 'zh' ? '生成流水线数据流' : 'Generate pipeline data flow',
            visualType: 'data-flow',
            kind: 'as-built',
            prompt: 'Data flow from prompt and type hint through skill and style into the model gateway.',
          },
          locale,
          4,
        ),
      ]),
    ],
    snapshot: {
      agentFlowSubject: 'ask',
      latestAskTrace: buildAskTrace(now),
    },
  }
}

function buildSamplePlan(locale: Locale): ImplementationPlan {
  return {
    version: '0.1.0',
    id: 'dsample_plan',
    projectId: 'sample_project',
    scope: { kind: 'global' },
    objective: t(TEXT.planObjective, locale),
    steps: [
      {
        id: 'step_confirm',
        description: t(TEXT.planStep, locale),
        affectedFiles: [],
        acceptanceCriteria: ['No file is touched before the person confirms.'],
      },
    ],
    todos: [],
    ambiguities: [],
    rationale: t(TEXT.planRationale, locale),
    diagramRefs: [
      ref(
        'diag_sample_flowchart',
        {
          refId: 'dsample_ref_flowchart',
          title: locale === 'zh' ? '脏工作区修复流程' : 'Dirty-tree repair flow',
          visualType: 'flowchart',
          kind: 'plan',
          prompt: 'Flowchart for dirty-tree repair confirm, stash or commit, retry.',
        },
        locale,
        6,
      ),
    ],
    status: 'ready',
    createdAt: iso(6),
    updatedAt: iso(6),
  }
}

function buildPlanSession(locale: Locale): ChatSessionRecord {
  const plan = buildSamplePlan(locale)
  return {
    version: '0.2.0',
    head: head('plan', t(TEXT.planTitle, locale), 'plan', 5),
    messages: [
      message('msg_dsample_plan_q', 'user', t(TEXT.planQ, locale), 5),
      message('msg_dsample_plan_a', 'assistant', t(TEXT.planA, locale), 6),
    ],
    snapshot: {
      agentFlowSubject: 'plan',
      hasPendingPlan: true,
      pendingPlan: plan,
      planConfirmed: false,
      latestPlanTrace: { status: 'complete', scope: plan.scope, result: plan },
    },
  }
}

function buildSampleDebug(locale: Locale): DebugSession {
  const base = buildDebugSession(Date.now())
  return {
    ...base,
    sessionId: 'dsample_debug_session',
    bugDescription: t(TEXT.debugQ, locale),
    diagramRefs: [
      ref(
        'diag_sample_sequence',
        {
          refId: 'dsample_ref_debug_sequence',
          title: locale === 'zh' ? '刷新 → 401 链路' : 'Refresh → 401 chain',
          visualType: 'sequence',
          prompt: 'Sequence for bearer token refresh when GET /me returns 401.',
        },
        locale,
        9,
      ),
    ],
  }
}

function buildDebugSessionRecord(locale: Locale): ChatSessionRecord {
  return {
    version: '0.2.0',
    head: head('debug', t(TEXT.debugTitle, locale), 'debug', 8),
    messages: [
      message('msg_dsample_debug_q', 'user', t(TEXT.debugQ, locale), 8),
      message('msg_dsample_debug_a', 'assistant', t(TEXT.debugA, locale), 9),
    ],
    snapshot: {
      agentFlowSubject: 'debug',
      debugSession: buildSampleDebug(locale),
    },
  }
}

/** Fresh in-memory records: Ask (two turns, three diagrams), Plan (plan card) and Debug (session card). */
export function buildDiagramSampleSessions(locale: Locale): ChatSessionRecord[] {
  return [buildAskSession(locale), buildPlanSession(locale), buildDebugSessionRecord(locale)]
}
