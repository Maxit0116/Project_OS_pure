/**
 * DEV-ONLY Agent Flow sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 */
import type {
  AgentActionEvent,
  AgentDelegationEvent,
  AgentFlowStep,
  AgentRunEvent,
  AgentTransientTrace,
  DebugSession,
  DiagramRef,
  LatestAskTrace,
} from '@contracts/index'
import type { FlowCorrection } from '../../../state/handleRunEvent'
import type { ActivityMessageSource } from '../projectAgentActivities'
import type { AgentFlowSubject } from '../../../state/workbenchStore'
import type {
  AgentPoolHistoryEntry,
  AgentPoolOverlayState,
  ComposeSubagentLike,
  ProjectAgentPoolInput,
  WorkingSessionLike,
} from '../AgentPool/projectAgentPool'

export type AgentFlowSampleSubject = 'agent' | 'ask' | 'debug'

const HASH = `sha256:${'ab'.repeat(32)}`
const SAMPLE_RUN_ID = 'sample_run_root'
const SAMPLE_CHILD_A = 'sample_run_child_a'
const SAMPLE_CHILD_B = 'sample_run_child_b'
const SAMPLE_CHAT = 'sample_chat_active'
const SAMPLE_POOL_RUN = 'sample_pool_run'

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function step(
  partial: Pick<AgentFlowStep, 'id' | 'label' | 'kind' | 'status'> &
    Partial<AgentFlowStep>,
): AgentFlowStep {
  return {
    relatedNodeIds: ['feat_auth'],
    relatedFiles: [],
    ...partial,
  }
}

export interface AgentFlowSampleSnapshot {
  subject: AgentFlowSampleSubject
  agentFlowSubject: AgentFlowSubject
  chatMode: 'change' | 'ask' | 'debug'
  status: 'running' | 'complete' | 'awaiting_review' | 'idle'
  activeRunId: string | null
  steps: AgentFlowStep[]
  flowActions: AgentActionEvent[]
  flowTransientTraces: AgentTransientTrace[]
  flowDelegationEvents: AgentDelegationEvent[]
  delegatedRunTraces: Record<
    string,
    {
      taskId: string
      filePath: string
      nodeId?: string
      events: AgentRunEvent[]
      transientTraces: AgentTransientTrace[]
    }
  >
  flowCorrections: FlowCorrection[]
  latestAskTrace: LatestAskTrace | null
  /** Messages the activity projection anchors rows to (agent-attached diagrams hang on a reply). */
  messages: ActivityMessageSource[]
  debugSession: DebugSession | null
  diffReady: boolean
  poolInput: Omit<ProjectAgentPoolInput, 'overlay'>
  poolBaseHistory: Record<string, AgentPoolHistoryEntry[]>
}

function buildAgentRun(nowMs: number): Pick<
  AgentFlowSampleSnapshot,
  | 'steps'
  | 'flowActions'
  | 'flowTransientTraces'
  | 'flowDelegationEvents'
  | 'delegatedRunTraces'
  | 'flowCorrections'
  | 'status'
  | 'diffReady'
> {
  const t0 = nowMs - 48_000
  const t1 = nowMs - 40_000
  const t2 = nowMs - 32_000
  const t3 = nowMs - 24_000
  const t4 = nowMs - 16_000
  const t5 = nowMs - 8_000

  const steps: AgentFlowStep[] = [
    step({
      id: 'sample_locate',
      label: 'Locate plan',
      kind: 'locate_plan',
      status: 'complete',
      outputSummary: 'Found auth feature and login page ownership.',
      relatedFiles: ['app/login/page.tsx', 'lib/auth.ts'],
    }),
    step({
      id: 'sample_generate',
      label: 'Generate proposal',
      kind: 'generate_proposal',
      status: 'complete',
      outputSummary: 'Drafted heading + session cookie edits.',
      relatedFiles: ['app/login/page.tsx'],
    }),
    step({
      id: 'sample_validate',
      label: 'Validate proposal',
      kind: 'validate_proposal',
      status: 'complete',
      outputSummary: 'Acceptance criteria satisfied for login copy.',
      relatedFiles: ['app/login/page.tsx'],
    }),
    step({
      id: 'sample_apply',
      label: 'Apply changes',
      kind: 'apply_change',
      status: 'running',
      outputSummary: 'Writing delegated file edits…',
      relatedFiles: ['app/login/page.tsx', 'lib/session.ts'],
    }),
  ]

  const flowActions: AgentActionEvent[] = [
    {
      eventId: 'sample_ctx',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t0),
      type: 'context_assembled',
      phaseId: 'sample_locate',
      payload: {
        files: [
          { path: 'app/login/page.tsx', disposition: 'exact', byteLength: 2400 },
          { path: 'lib/auth.ts', disposition: 'truncated', byteLength: 8100, includedByteLength: 4000 },
        ],
        synopsisPresent: true,
        bundleHash: HASH,
      },
    },
    {
      eventId: 'sample_read_login',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t1),
      type: 'file_read',
      phaseId: 'sample_locate',
      payload: {
        path: 'app/login/page.tsx',
        byteLength: 2400,
        status: 'ok',
        startLine: 1,
        endLine: 80,
        excerpt: 'export default function LoginPage() { … }',
      },
    },
    {
      eventId: 'sample_model',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t2),
      type: 'model_request',
      phaseId: 'sample_generate',
      payload: {
        stage: 'generate',
        requestId: 'sample_req_gen',
        requestKind: 'change_generation',
        provider: 'sample',
        model: 'Sample Model',
        durationMs: 1800,
        status: 'ok',
        backend: 'fixture',
        usage: 'reported',
        tokenUsage: { input: 2400, output: 680 },
      },
    },
    {
      eventId: 'sample_edit_plan',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t3),
      type: 'edit_plan_created',
      phaseId: 'sample_generate',
      payload: {
        path: 'app/login/page.tsx',
        objective: 'Clarify the login heading and session handoff.',
        anchors: ['LoginPage heading', 'session cookie'],
        acceptanceCriteria: [
          'Heading explains sign-in clearly',
          'Session cookie path stays /',
        ],
        rationale: 'Auth feature owns the login page copy.',
      },
    },
    {
      eventId: 'sample_validate_action',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t4),
      type: 'proposal_validation_result',
      phaseId: 'sample_validate',
      payload: {
        path: 'app/login/page.tsx',
        verdict: 'valid',
        criteria: [
          { criterion: 'Heading explains sign-in clearly', status: 'satisfied' },
          { criterion: 'Session cookie path stays /', status: 'satisfied' },
        ],
        scopeStatus: 'compliant',
        summary: 'Proposal matches the acceptance criteria.',
        rationale: 'Copy and cookie path stay inside auth ownership.',
      },
    },
    {
      eventId: 'sample_decision_summary',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t5 - 400),
      type: 'decision_summary',
      phaseId: 'sample_apply',
      payload: {
        summary: 'Tighten the login heading and keep cookie path /',
      },
    },
    {
      eventId: 'sample_diff',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t5),
      type: 'diff_proposed',
      phaseId: 'sample_apply',
      payload: {
        files: [
          {
            path: 'app/login/page.tsx',
            operation: 'modify',
            additions: 4,
            deletions: 2,
            hunkHeader: '@@ -12,7 +12,9 @@',
          },
          {
            path: 'lib/session.ts',
            operation: 'modify',
            additions: 3,
            deletions: 1,
          },
        ],
      },
    },
  ]

  const flowTransientTraces: AgentTransientTrace[] = [
    {
      traceId: 'sample_trace_locate',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t1),
      type: 'provider_reasoning',
      phaseId: 'sample_locate',
      content:
        'The login page is owned by feat_auth. I will tighten the heading and keep session cookie scope unchanged.',
      source: 'provider_supplied',
      truncated: false,
    },
    {
      traceId: 'sample_trace_apply',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t5),
      type: 'provider_reasoning',
      phaseId: 'sample_apply',
      content: 'Delegating leaf edits for login page and session helper in parallel.',
      source: 'provider_supplied',
      truncated: false,
    },
  ]

  const plan = {
    version: '0.1.0' as const,
    planId: 'sample_plan',
    projectId: 'sample_project',
    parentRunId: SAMPLE_RUN_ID,
    nodeId: 'feat_auth',
    contextBundleHash: HASH,
    objective: 'Clarify login heading and session handoff',
    tasks: [
      {
        taskId: 'sample_task_login',
        filePath: 'app/login/page.tsx',
        objective: 'Update the login heading',
        acceptanceCriteria: ['Heading explains sign-in clearly'],
      },
      {
        taskId: 'sample_task_session',
        filePath: 'lib/session.ts',
        objective: 'Keep session cookie path stable',
        acceptanceCriteria: ['Session cookie path stays /'],
      },
    ],
    rationale: 'Auth feature owns both files.',
  }

  const flowDelegationEvents: AgentDelegationEvent[] = [
    {
      eventId: 'sample_plan_created',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t3),
      type: 'plan_created',
      payload: { plan },
    },
    {
      eventId: 'sample_task_a',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t4),
      type: 'task_delegated',
      payload: {
        planId: plan.planId,
        taskId: 'sample_task_login',
        childRunId: SAMPLE_CHILD_A,
        nodeId: 'feat_auth',
        filePath: 'app/login/page.tsx',
      },
    },
    {
      eventId: 'sample_task_b',
      runId: SAMPLE_RUN_ID,
      timestamp: iso(t4 + 200),
      type: 'task_delegated',
      payload: {
        planId: plan.planId,
        taskId: 'sample_task_session',
        childRunId: SAMPLE_CHILD_B,
        nodeId: 'feat_auth',
        filePath: 'lib/session.ts',
      },
    },
  ]

  const childAEvents: AgentRunEvent[] = [
    {
      eventId: 'sample_child_a_step',
      runId: SAMPLE_CHILD_A,
      timestamp: iso(t5),
      type: 'step_completed',
      step: step({
        id: 'sample_child_a_edit',
        label: 'Edit login page',
        kind: 'generate_proposal',
        status: 'complete',
        relatedFiles: ['app/login/page.tsx'],
      }),
    },
    {
      eventId: 'sample_child_a_read',
      runId: SAMPLE_CHILD_A,
      timestamp: iso(t5 + 400),
      type: 'file_read',
      payload: {
        path: 'app/login/page.tsx',
        byteLength: 2400,
        status: 'ok',
      },
    },
    {
      eventId: 'sample_child_a_plan',
      runId: SAMPLE_CHILD_A,
      timestamp: iso(t5 + 800),
      type: 'edit_plan_created',
      phaseId: 'sample_child_a_edit',
      payload: {
        path: 'app/login/page.tsx',
        objective: 'Update the login heading',
        anchors: ['LoginPage heading'],
        acceptanceCriteria: ['Heading explains sign-in clearly'],
        rationale: 'Copy change stays on the login page.',
      },
    },
    {
      eventId: 'sample_child_a_summary',
      runId: SAMPLE_CHILD_A,
      timestamp: iso(t5 + 1200),
      type: 'decision_summary',
      phaseId: 'sample_child_a_edit',
      payload: { summary: 'Rewrite the heading copy only' },
    },
  ]

  const childBEvents: AgentRunEvent[] = [
    {
      eventId: 'sample_child_b_step',
      runId: SAMPLE_CHILD_B,
      timestamp: iso(t5 + 600),
      type: 'step_started',
      step: step({
        id: 'sample_child_b_edit',
        label: 'Edit session helper',
        kind: 'generate_proposal',
        status: 'running',
        relatedFiles: ['lib/session.ts'],
      }),
    },
    {
      eventId: 'sample_child_b_model',
      runId: SAMPLE_CHILD_B,
      timestamp: iso(t5 + 900),
      type: 'model_request',
      payload: {
        stage: 'edit',
        requestId: 'sample_req_child_b',
        requestKind: 'change_generation',
        provider: 'sample',
        model: 'Sample Model',
        durationMs: 900,
        status: 'ok',
        backend: 'fixture',
        usage: 'reported',
        tokenUsage: { input: 900, output: 220 },
      },
    },
    {
      eventId: 'sample_child_b_plan',
      runId: SAMPLE_CHILD_B,
      timestamp: iso(t5 + 1400),
      type: 'edit_plan_created',
      phaseId: 'sample_child_b_edit',
      payload: {
        path: 'lib/session.ts',
        objective: 'Keep session cookie path stable',
        anchors: ['session cookie'],
        acceptanceCriteria: ['Session cookie path stays /'],
        rationale: 'Cookie scope is already correct.',
      },
    },
  ]

  return {
    status: 'running',
    diffReady: true,
    steps,
    flowActions,
    flowTransientTraces,
    flowDelegationEvents,
    delegatedRunTraces: {
      [SAMPLE_CHILD_A]: {
        taskId: 'sample_task_login',
        filePath: 'app/login/page.tsx',
        nodeId: 'feat_auth',
        events: childAEvents,
        transientTraces: [
          {
            traceId: 'sample_child_a_trace',
            runId: SAMPLE_CHILD_A,
            timestamp: iso(t5),
            type: 'provider_reasoning',
            phaseId: 'sample_child_a_edit',
            content: 'Updating the heading copy only.',
            source: 'provider_supplied',
            truncated: false,
          },
        ],
      },
      [SAMPLE_CHILD_B]: {
        taskId: 'sample_task_session',
        filePath: 'lib/session.ts',
        nodeId: 'feat_auth',
        events: childBEvents,
        transientTraces: [],
      },
    },
    flowCorrections: [
      {
        id: 'sample_corr_1',
        stepId: 'sample_generate',
        message: 'Keep the heading under eight words.',
        timestamp: iso(t3),
      },
    ],
  }
}

export function buildAskTrace(nowMs: number): LatestAskTrace {
  return {
    status: 'complete',
    scope: { kind: 'node', nodeId: 'feat_auth' },
    result: {
      id: 'sample_ask_result',
      projectId: 'sample_project',
      scope: { kind: 'node', nodeId: 'feat_auth' },
      answer:
        'Login is owned by **feat_auth**. The page at `app/login/page.tsx` renders the heading; `lib/auth.ts` validates the session cookie path.',
      backend: 'model',
      modelProfileId: 'sample_model',
      contextBundleHash: HASH,
      contextSummary: {
        files: [
          { path: 'app/login/page.tsx', disposition: 'exact', byteLength: 2400 },
          { path: 'lib/auth.ts', disposition: 'truncated', byteLength: 8100, includedByteLength: 4000 },
        ],
        synopsisPresent: true,
        bundleHash: HASH,
      },
      reasoning: {
        content: 'Matched auth ownership edges, then read the login page and auth helper.',
        source: 'provider_supplied',
        truncated: false,
      },
      explorationTrace: {
        queriedSymbols: ['LoginPage', 'createSession'],
        hits: [
          {
            path: 'app/login/page.tsx',
            line: 12,
            preview: 'export default function LoginPage()',
          },
          {
            path: 'lib/auth.ts',
            line: 44,
            preview: 'export function createSession()',
          },
        ],
        readPaths: ['app/login/page.tsx', 'lib/auth.ts'],
        reads: [
          {
            path: 'app/login/page.tsx',
            startLine: 1,
            endLine: 40,
            excerpt: 'export default function LoginPage() { … }',
            truncated: false,
          },
        ],
        rounds: [
          {
            index: 1,
            symbols: ['LoginPage'],
            hits: [
              {
                path: 'app/login/page.tsx',
                line: 12,
                preview: 'export default function LoginPage()',
              },
            ],
            reads: [
              {
                path: 'app/login/page.tsx',
                startLine: 1,
                endLine: 40,
                excerpt: 'export default function LoginPage() { … }',
                truncated: false,
              },
            ],
          },
        ],
        truncated: false,
        roundsUsed: 1,
        maxRounds: 2,
        matchingFileCount: 3,
        unreadMatchingPaths: ['lib/session.ts'],
      },
      mcpToolCalls: [
        {
          serverId: 'sample-docs',
          toolName: 'search_docs',
          callId: 'sample_mcp_1',
          status: 'completed',
          durationMs: 220,
        },
      ],
      responseLanguage: {
        tag: 'en',
        source: 'detected',
        validation: 'passed',
      },
      createdAt: iso(nowMs - 4_000),
    },
  }
}

function sampleDiagramRef(nowMs: number, partial: Partial<DiagramRef> & Pick<DiagramRef, 'refId' | 'title'>): DiagramRef {
  return {
    status: 'ready',
    kind: 'explain',
    visualType: 'sequence',
    reason: 'Shows who calls whom when the access token is refreshed.',
    prompt: 'Sequence for bearer token refresh when GET /me returns 401.',
    createdAt: iso(nowMs - 3_000),
    ...partial,
  }
}

function buildAskMessages(nowMs: number): ActivityMessageSource[] {
  return [
    {
      id: 'sample_ask_result',
      timestamp: iso(nowMs - 4_000),
      diagramRefs: [
        sampleDiagramRef(nowMs, {
          refId: 'sample_dref_ready',
          title: 'Token refresh sequence',
          diagramId: 'diag_sample_sequence',
        }),
        sampleDiagramRef(nowMs, {
          refId: 'sample_dref_generating',
          title: 'Session cookie lifecycle',
          status: 'generating',
          visualType: 'state',
          kind: 'as-built',
        }),
      ],
    },
  ]
}

export function buildDebugSession(nowMs: number): DebugSession {
  return {
    version: '0.1.0',
    sessionId: 'sample_debug_session',
    projectId: 'sample_project',
    scope: { kind: 'file', nodeId: 'feat_auth', selectedFilePath: 'lib/auth.ts' },
    bugDescription: 'Session cookie is rejected after login redirect.',
    reproSteps: [
      'Sign in with a valid account',
      'Observe redirect to /dashboard',
      'Refresh — session is missing',
    ],
    hypotheses: [
      {
        id: 'hyp_path',
        summary: 'Cookie path is too narrow for /dashboard',
        confidence: 0.72,
        evidence: ['Set-Cookie path=/login', 'Dashboard fetch omits cookie'],
      },
      {
        id: 'hyp_secure',
        summary: 'Secure flag set on http://localhost',
        confidence: 0.41,
        evidence: ['Secure; HttpOnly on local HTTP'],
        rejected: true,
        rejectionReason: 'Repro also fails on HTTPS preview.',
      },
    ],
    chosenRootCauseId: 'hyp_path',
    proposedFix: {
      summary: 'Set cookie path to / and keep SameSite=Lax.',
      touchedFiles: ['lib/auth.ts', 'lib/session.ts'],
      patchKind: 'root_cause',
    },
    instrumentation: [
      {
        id: 'inst_1',
        filePath: 'lib/auth.ts',
        lineRange: '42-48',
        kind: 'console_log',
        status: 'applied',
        hypothesisId: 'hyp_path',
      },
    ],
    logEntries: [
      {
        timestamp: iso(nowMs - 12_000),
        sessionId: 'sample_debug_session',
        hypothesisId: 'hyp_path',
        location: 'lib/auth.ts:44',
        payload: { path: '/login', secure: false },
      },
    ],
    phase: 'analyze',
    linkedRunId: SAMPLE_RUN_ID,
    verification: {
      status: 'not_run',
    },
    explorationTrace: {
      queriedSymbols: ['createSession'],
      hits: [
        {
          path: 'lib/auth.ts',
          line: 44,
          preview: 'export function createSession()',
        },
      ],
      readPaths: ['lib/auth.ts'],
      truncated: false,
      roundsUsed: 1,
      maxRounds: 2,
    },
    diagramRefs: [
      sampleDiagramRef(nowMs, {
        refId: 'sample_dref_debug',
        title: 'Refresh → 401 chain',
        visualType: 'sequence',
        diagramId: 'diag_sample_sequence',
      }),
    ],
    createdAt: iso(nowMs - 120_000),
    updatedAt: iso(nowMs - 5_000),
  }
}

function buildPoolExtras(nowMs: number): {
  workingSessions: WorkingSessionLike[]
  composeSubagents: ComposeSubagentLike[]
  poolBaseHistory: Record<string, AgentPoolHistoryEntry[]>
} {
  const origin = nowMs - 90_000
  return {
    workingSessions: [
      { id: SAMPLE_CHAT, title: 'Sample · Auth heading', status: 'running' },
      {
        id: 'sample_chat_other',
        title: 'Sample · Dashboard polish',
        status: 'running',
        userPrompts: [
          'Dashboard cards feel cramped. Propose a denser layout first.',
          'Looks good. Implement it.',
        ],
        agentDefinitionId: 'sample_agent_ui',
        agentDisplayName: 'UI Polish',
        agentRoleLabel: 'Frontend',
      },
      {
        id: 'sample_chat_review',
        title: 'Sample · Cookie path fix',
        status: 'awaiting_review',
        userPrompts: ['Cookie path is too narrow for /dashboard. Keep path=/.'],
        agentDefinitionId: 'sample_agent_auth',
        agentDisplayName: 'Auth Guard',
        agentRoleLabel: 'Auth',
      },
    ],
    composeSubagents: [
      {
        slotId: 'sample_slot_explorer',
        name: 'Explorer',
        brief: 'Map auth ownership edges',
        link: {
          slotId: 'sample_slot_explorer',
          status: 'running',
          runId: 'sample_compose_run',
        },
      },
    ],
    poolBaseHistory: {
      [`root:${SAMPLE_RUN_ID}`]: [
        {
          id: 'sample_hist_1',
          runId: 'sample_run_prev',
          title: 'Earlier auth pass',
          currentAction: 'Validated login copy',
          completedAt: iso(origin),
          flowSteps: [
            step({
              id: 'hist_locate',
              label: 'Locate plan',
              kind: 'locate_plan',
              status: 'complete',
            }),
            {
              id: 'hist_done',
              label: 'Apply changes',
              status: 'complete',
            },
          ],
          spans: [
            {
              id: 'hist_span_1',
              kind: 'agent',
              label: 'Earlier auth pass',
              startMs: 0,
              endMs: 12_000,
              status: 'complete',
            },
          ],
          originMs: origin,
          majorActions: [],
          traceSpans: [],
        },
      ],
    },
  }
}

export function buildAgentFlowSampleSnapshot(
  subject: AgentFlowSampleSubject,
  nowMs = Date.now(),
): AgentFlowSampleSnapshot {
  const run = buildAgentRun(nowMs)
  const poolExtras = buildPoolExtras(nowMs)
  const agentFlowSubject: AgentFlowSubject =
    subject === 'agent' ? 'run' : subject === 'ask' ? 'ask' : 'debug'

  const basePool: Omit<ProjectAgentPoolInput, 'overlay'> = {
    activeRunId: subject === 'agent' ? SAMPLE_RUN_ID : null,
    flowStatus: subject === 'agent' ? run.status : 'idle',
    steps: subject === 'agent' ? run.steps : [],
    flowActions: subject === 'agent' ? run.flowActions : [],
    flowDelegationEvents: subject === 'agent' ? run.flowDelegationEvents : [],
    delegatedRunTraces: subject === 'agent' ? run.delegatedRunTraces : {},
    modelLabel: 'Sample Model',
    modelId: 'sample_model',
    chatSessionId: SAMPLE_CHAT,
    workingSessions: poolExtras.workingSessions,
    composeSubagents: poolExtras.composeSubagents,
    poolRunId: SAMPLE_POOL_RUN,
    poolOriginMs: nowMs - 48_000,
    generalAgentName: 'General Agent',
    userPrompts: [
      'Login heading is unclear and cookie path should stay /. Give me a plan first.',
      'Plan looks good. Implement it.',
    ],
    followUpLabel: 'Follow the confirmed plan',
    missionEmptyLabel: 'No task brief yet',
  }

  if (subject === 'ask') {
    return {
      subject,
      agentFlowSubject,
      chatMode: 'ask',
      status: 'idle',
      activeRunId: null,
      steps: [],
      flowActions: [],
      flowTransientTraces: [],
      flowDelegationEvents: [],
      delegatedRunTraces: {},
      flowCorrections: [],
      latestAskTrace: buildAskTrace(nowMs),
      messages: buildAskMessages(nowMs),
      debugSession: null,
      diffReady: false,
      poolInput: basePool,
      poolBaseHistory: poolExtras.poolBaseHistory,
    }
  }

  if (subject === 'debug') {
    return {
      subject,
      agentFlowSubject,
      chatMode: 'debug',
      status: 'idle',
      activeRunId: SAMPLE_RUN_ID,
      steps: [],
      flowActions: [],
      flowTransientTraces: [],
      flowDelegationEvents: [],
      delegatedRunTraces: {},
      flowCorrections: [],
      latestAskTrace: null,
      messages: [],
      debugSession: buildDebugSession(nowMs),
      diffReady: false,
      poolInput: {
        ...basePool,
        activeRunId: SAMPLE_RUN_ID,
        flowStatus: 'running',
        steps: run.steps.slice(0, 2).map((item, index) =>
          index === 1 ? { ...item, status: 'running' } : item,
        ),
        flowActions: run.flowActions.slice(0, 3),
        flowDelegationEvents: [],
        delegatedRunTraces: {},
      },
      poolBaseHistory: poolExtras.poolBaseHistory,
    }
  }

  return {
    subject,
    agentFlowSubject,
    chatMode: 'change',
    status: run.status,
    activeRunId: SAMPLE_RUN_ID,
    steps: run.steps,
    flowActions: run.flowActions,
    flowTransientTraces: run.flowTransientTraces,
    flowDelegationEvents: run.flowDelegationEvents,
    delegatedRunTraces: run.delegatedRunTraces,
    flowCorrections: run.flowCorrections,
    latestAskTrace: null,
    messages: [],
    debugSession: null,
    diffReady: run.diffReady,
    poolInput: basePool,
    poolBaseHistory: poolExtras.poolBaseHistory,
  }
}

export function emptySamplePoolOverlay(
  historyByTaskId: Record<string, AgentPoolHistoryEntry[]> = {},
): AgentPoolOverlayState {
  return {
    removedTaskIds: new Set(),
    reviewingTaskIds: new Set(),
    continuingTaskIds: new Set(),
    historyByTaskId,
    acceptanceByTaskId: {},
  }
}

export const AGENT_FLOW_SAMPLE_MARK = 'agent-flow-sample'
