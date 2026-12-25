/**
 * DEV-ONLY Session Graph sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 *
 * Design intent:
 * - Default canvas is a forest of session cards with visible fork branches
 *   (below + aside + nested children). Workspace thumbnails hide those cards,
 *   so grouping lives in the `workspace` scenario.
 * - Live / needs-you / error / quiet / Misc / tidy / sweep all have real records.
 */
import type {
  ChatMessage,
  ChatSessionMode,
  ChatSessionRecord,
  ChatSessionStatus,
  ImplementationPlan,
  SessionContextDigest,
  SessionTidyPlan,
  SessionWorkspaceDoc,
} from '@contracts/index'
import {
  buildSessionSweepPlan,
  buildSessionTidyPlan,
  emptySessionWorkspaceDoc,
  sessionIdsInTidyPlan,
  withSessionGraphHeadProjection,
} from '@contracts/index'
import type { Locale } from '../../../i18n'
import type { SessionSweepPlan } from '@contracts/index'
import type { SessionGraphRailLayout } from '../sessionGraphRailLayout'

export const SESSION_GRAPH_SAMPLE_MARK = 'dev-session-graph-sample'
export const SESSION_GRAPH_SAMPLE_PREFIX = 'sample_session_graph_'
export const SESSION_GRAPH_SAMPLE_LAYOUT_SUFFIX = '__session_graph_sample'

export type SessionGraphSampleScenario =
  | 'overview'
  | 'graph'
  | 'workspace'
  | 'hygiene'
  | 'live'
  | 'empty'

export const SESSION_GRAPH_SAMPLE_SCENARIOS: SessionGraphSampleScenario[] = [
  'overview',
  'graph',
  'workspace',
  'hygiene',
  'live',
  'empty',
]

export const SAMPLE_GRAPH = {
  checkout: 'graph_sample_checkout',
  ops: 'graph_sample_ops',
  docs: 'graph_sample_docs',
} as const

export const SAMPLE_SESSION = {
  checkout: `${SESSION_GRAPH_SAMPLE_PREFIX}checkout`,
  layout: `${SESSION_GRAPH_SAMPLE_PREFIX}layout`,
  emptyCopy: `${SESSION_GRAPH_SAMPLE_PREFIX}empty_copy`,
  palette: `${SESSION_GRAPH_SAMPLE_PREFIX}palette`,
  payCopy: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_copy`,
  payFix: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_fix`,
  pay500: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_500`,
  retry: `${SESSION_GRAPH_SAMPLE_PREFIX}retry`,
  tracking: `${SESSION_GRAPH_SAMPLE_PREFIX}tracking`,
  auth: `${SESSION_GRAPH_SAMPLE_PREFIX}auth`,
  token: `${SESSION_GRAPH_SAMPLE_PREFIX}token`,
  loginFix: `${SESSION_GRAPH_SAMPLE_PREFIX}login_fix`,
  loginRedirect: `${SESSION_GRAPH_SAMPLE_PREFIX}login_redirect`,
  plan: `${SESSION_GRAPH_SAMPLE_PREFIX}plan`,
  planTasks: `${SESSION_GRAPH_SAMPLE_PREFIX}plan_tasks`,
  invoice: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice`,
  invoiceTax: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_tax`,
  invoiceExport: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_export`,
  pr: `${SESSION_GRAPH_SAMPLE_PREFIX}pr`,
  prNotes: `${SESSION_GRAPH_SAMPLE_PREFIX}pr_notes`,
  setup: `${SESSION_GRAPH_SAMPLE_PREFIX}setup`,
  setupStub: `${SESSION_GRAPH_SAMPLE_PREFIX}setup_stub`,
  quiet: `${SESSION_GRAPH_SAMPLE_PREFIX}quiet`,
  opsRoot: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_root`,
  opsAside: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_aside`,
  opsBelow: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_below`,
  opsRetry: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_retry`,
  docsRoot: `${SESSION_GRAPH_SAMPLE_PREFIX}docs_root`,
  docsChild: `${SESSION_GRAPH_SAMPLE_PREFIX}docs_child`,
  docsAlert: `${SESSION_GRAPH_SAMPLE_PREFIX}docs_alert`,
  miscHi: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_hi`,
  miscTest: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_test`,
  miscPing: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_ping`,
  miscThanks: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_thanks`,
  miscShort: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_short`,
  miscQuiet: `${SESSION_GRAPH_SAMPLE_PREFIX}misc_quiet`,
} as const

export const SAMPLE_WORKSPACE = {
  auth: 'ws_sample_auth',
  login: 'ws_sample_login',
  pay: 'ws_sample_pay',
  ops: 'ws_sample_ops',
} as const

type Copy = Record<Locale, string>

export interface SessionGraphSampleSnapshot {
  scenario: SessionGraphSampleScenario
  records: ChatSessionRecord[]
  workspaceDocs: SessionWorkspaceDoc[]
  railLayout: SessionGraphRailLayout
  focusSessionId: string | null
  focusGraphId: string | null
  focusWorkspaceId: string | null
  tidyPlan: SessionTidyPlan | null
  sweepPlan: SessionSweepPlan | null
}

export function isSessionGraphSampleId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(SESSION_GRAPH_SAMPLE_PREFIX))
}

export function sessionGraphSampleLayoutKey(projectId: string): string {
  return `${projectId}${SESSION_GRAPH_SAMPLE_LAYOUT_SUFFIX}`
}

function isoHoursAgo(hours: number, nowMs = Date.now()): string {
  return new Date(nowMs - hours * 60 * 60 * 1000).toISOString()
}

function isoDaysAgo(days: number, nowMs = Date.now()): string {
  return isoHoursAgo(days * 24, nowMs)
}

function digest(
  responsibility: string,
  throughMessageId: string,
  updatedAt: string,
  extras?: Partial<Pick<SessionContextDigest, 'decisions' | 'openQuestions' | 'refs'>>,
): SessionContextDigest {
  return {
    responsibility,
    decisions: extras?.decisions ?? [],
    openQuestions: extras?.openQuestions ?? [],
    refs: extras?.refs ?? [],
    updatedAt,
    throughMessageId,
  }
}

function msg(
  id: string,
  role: ChatMessage['role'],
  content: string,
  timestamp: string,
  chatMode?: ChatSessionMode,
): ChatMessage {
  return {
    id,
    role,
    content,
    timestamp,
    ...(role === 'assistant' ? { format: 'markdown' as const } : {}),
    ...(chatMode ? { chatMode } : {}),
  }
}

interface Turn {
  user: string
  assistant?: string
  mode?: ChatSessionMode
}

function transcript(
  sessionKey: string,
  turns: Turn[],
  startHoursAgo: number,
  nowMs: number,
): ChatMessage[] {
  const messages: ChatMessage[] = []
  turns.forEach((turn, index) => {
    const userTs = isoHoursAgo(startHoursAgo - index * 0.4, nowMs)
    messages.push(
      msg(`${sessionKey}_u${index + 1}`, 'user', turn.user, userTs, turn.mode ?? 'change'),
    )
    if (turn.assistant) {
      messages.push(
        msg(
          `${sessionKey}_a${index + 1}`,
          'assistant',
          turn.assistant,
          isoHoursAgo(startHoursAgo - index * 0.4 - 0.1, nowMs),
        ),
      )
    }
  })
  return messages
}

function topicRecord(input: {
  id: string
  title: string
  graphId: string
  responsibility: string
  messages: ChatMessage[]
  chatMode?: ChatSessionMode
  status?: ChatSessionStatus
  parentSessionId?: string
  forkMessageId?: string
  forkLayout?: 'below' | 'aside'
  forkAnchorOffsetY?: number
  lastUpdatedAt?: string
  createdAt?: string
  inheritedDigest?: SessionContextDigest
  contextDigest?: SessionContextDigest
  snapshot?: ChatSessionRecord['snapshot']
  workspaceId?: string
}): ChatSessionRecord {
  const lastUpdatedAt =
    input.lastUpdatedAt ?? input.messages.at(-1)?.timestamp ?? new Date().toISOString()
  const createdAt = input.createdAt ?? input.messages[0]?.timestamp ?? lastUpdatedAt
  return withSessionGraphHeadProjection({
    version: '0.2.0',
    head: {
      id: input.id,
      title: input.title,
      createdAt,
      lastUpdatedAt,
      chatMode: input.chatMode ?? 'change',
      isArchived: false,
      status: input.status ?? 'idle',
      titleSource: 'manual',
      classification: 'topic',
      classificationSource: 'manual',
      graphId: input.graphId,
      responsibility: input.responsibility,
      ...(input.parentSessionId ? { parentSessionId: input.parentSessionId } : {}),
      ...(input.forkMessageId ? { forkMessageId: input.forkMessageId } : {}),
      ...(input.forkLayout ? { forkLayout: input.forkLayout } : {}),
      ...(typeof input.forkAnchorOffsetY === 'number'
        ? { forkAnchorOffsetY: input.forkAnchorOffsetY }
        : {}),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    },
    messages: input.messages,
    ...(input.contextDigest ? { contextDigest: input.contextDigest } : {}),
    ...(input.inheritedDigest ? { inheritedDigest: input.inheritedDigest } : {}),
    ...(input.snapshot ? { snapshot: input.snapshot } : {}),
  })
}

function miscRecord(input: {
  id: string
  title: string
  content: string
  lastUpdatedAt: string
}): ChatSessionRecord {
  return withSessionGraphHeadProjection({
    version: '0.2.0',
    head: {
      id: input.id,
      title: input.title,
      createdAt: input.lastUpdatedAt,
      lastUpdatedAt: input.lastUpdatedAt,
      chatMode: 'deeptalk',
      isArchived: false,
      status: 'idle',
      titleSource: 'manual',
      classification: 'misc',
      classificationSource: 'auto',
    },
    messages: [
      msg(`${input.id}_u1`, 'user', input.content, input.lastUpdatedAt, 'deeptalk'),
      msg(`${input.id}_a1`, 'assistant', 'OK.', input.lastUpdatedAt),
    ],
  })
}

const TEXT = {
  checkoutTitle: { en: 'Implement the checkout page', zh: '实现结账页' },
  layoutTitle: { en: 'Checkout page UI layout design', zh: '结账页布局间距' },
  emptyCopyTitle: { en: 'Checkout empty-state UI copy', zh: '结账空态文案' },
  paletteTitle: { en: 'Checkout page color design', zh: '结账页配色' },
  payCopyTitle: { en: 'What shoppers see when payment fails', zh: '支付失败时用户看见什么' },
  payFixTitle: { en: 'Fix failing checkout payment', zh: '修好支付失败' },
  pay500Title: { en: 'Debug payment callback 500', zh: '支付回调 500' },
  retryTitle: { en: 'Payment retry plan', zh: '支付重试方案' },
  trackingTitle: { en: 'Add checkout page tracking', zh: '实现结账页埋点' },
  authTitle: { en: 'How does login session work', zh: '登录与会话怎么工作' },
  tokenTitle: { en: 'Refresh token path', zh: '刷新 token' },
  loginFixTitle: { en: 'Fix login redirect failure', zh: '登录跳转失败' },
  loginRedirectTitle: { en: 'Fix the login callback loop', zh: '修好登录回跳' },
  planTitle: { en: 'Plan the checkout redesign', zh: '定结账改版方案' },
  planTasksTitle: { en: 'Break down checkout tasks', zh: '拆结账任务' },
  invoiceTitle: { en: 'Implement invoice PDF', zh: '实现发票 PDF' },
  invoiceTaxTitle: { en: 'Add invoice tax fields', zh: '补发票税额字段' },
  invoiceExportTitle: { en: 'Invoice PDF export', zh: '发票 PDF 导出' },
  prTitle: { en: 'Open a checkout pull request', zh: '开一个 checkout PR' },
  prNotesTitle: { en: 'Write checkout PR notes', zh: '补 checkout PR 说明' },
  setupTitle: { en: 'Set up checkout .env locally', zh: '本地把结账服务跑起来' },
  setupStubTitle: { en: 'Wire the local payment stub', zh: '接本地支付桩' },
  quietTitle: { en: 'Explain how old checkout works', zh: '解释一下旧结账怎么工作' },
  opsRootTitle: { en: 'Implement ops refund queue', zh: '实现运营退款队列' },
  opsAsideTitle: { en: 'Refund queue empty state', zh: '退款队列空态' },
  opsBelowTitle: { en: 'Fix refund queue crash', zh: '修好退款队列崩溃' },
  opsRetryTitle: { en: 'Fix refund retry', zh: '修好退款重试' },
  docsRootTitle: { en: 'Write checkout runbook', zh: '实现结账值班手册' },
  docsChildTitle: { en: 'Checkout rollback steps', zh: '结账回滚步骤' },
  docsAlertTitle: { en: 'Write on-call alert steps', zh: '补值班告警步骤' },
} as const

function t(copy: Copy, locale: Locale): string {
  return copy[locale]
}

function pendingCheckoutPlan(projectId: string, locale: Locale, now: string): ImplementationPlan {
  return {
    version: '0.1.0',
    id: 'plan_sample_checkout_redesign',
    projectId,
    scope: { kind: 'global' },
    objective: locale === 'zh' ? '改版结账页并保留现有支付回调' : 'Redesign checkout and keep the current payment callback',
    steps: [
      {
        id: 'step_layout',
        description: locale === 'zh' ? '先收紧结账页间距与空态' : 'Tighten checkout spacing and empty state first',
        affectedFiles: ['src/checkout/CheckoutPage.tsx'],
        acceptanceCriteria: [locale === 'zh' ? '空态有明确下一步' : 'Empty state has a clear next step'],
      },
      {
        id: 'step_pay',
        description: locale === 'zh' ? '支付失败时给出可重试提示' : 'Show a retryable error when payment fails',
        affectedFiles: ['src/checkout/payment.ts'],
        acceptanceCriteria: [locale === 'zh' ? '失败不会丢购物车' : 'Failure keeps the cart'],
      },
    ],
    todos: [
      { id: 'todo_copy', content: locale === 'zh' ? '确认失败文案' : 'Confirm failure copy', status: 'pending' },
    ],
    ambiguities: [],
    rationale:
      locale === 'zh'
        ? '先定改版边界，再动支付回调，避免把进行中的结账主线搅乱。'
        : 'Lock the redesign boundary before touching the payment callback.',
    status: 'ready',
    createdAt: now,
    updatedAt: now,
  }
}

function checkoutTurns(locale: Locale): Turn[] {
  const zh = locale === 'zh'
  return [
    {
      user: zh ? '先看一下现在结账页卡在哪。' : 'Where does the checkout page stall today?',
      assistant: zh ? '卡在地址校验和支付按钮之间，错误没有落到可见区域。' : 'It stalls between address validation and the pay button; errors never reach a visible region.',
      mode: 'deeptalk',
    },
    {
      user: zh ? '实现结账页的主路径，先保证能下单。' : 'Implement the checkout page main path so an order can be placed.',
      assistant: zh ? '主路径已接到 `CheckoutPage.tsx`，支付仍走现有 callback。' : 'The main path now lands in `CheckoutPage.tsx`; payment still uses the current callback.',
      mode: 'change',
    },
    {
      user: zh ? '优惠券入口先放在摘要下方。' : 'Put the coupon field under the summary.',
      assistant: zh ? '已放到摘要下方，避免挡住支付按钮。' : 'Moved under the summary so it no longer covers Pay.',
    },
    {
      user: zh ? '移动端把支付按钮钉在底部。' : 'Pin the pay button to the bottom on mobile.',
      assistant: zh ? '底部钉住后，摘要仍可滚动。' : 'The button is pinned; the summary still scrolls.',
    },
    {
      user: zh ? '地址不完整时不要让支付按钮可点。' : 'Keep Pay disabled until the address is complete.',
      assistant: zh ? '校验失败会禁用支付，并指出缺的字段。' : 'Pay stays disabled and names the missing field.',
    },
    {
      user: zh ? '把运费算进右侧摘要。' : 'Include shipping in the right-hand summary.',
      assistant: zh ? '运费已并入合计，货币格式跟商品行一致。' : 'Shipping is in the total, using the same currency format as line items.',
    },
    {
      user: zh ? '支付进行中显示进行中状态。' : 'Show a working state while payment is in flight.',
      assistant: zh ? '按钮改为进行中，避免重复提交。' : 'The button switches to a working state to prevent double submit.',
    },
    {
      user: zh ? '下单成功后跳到回执页。' : 'After a successful order, go to the receipt page.',
      assistant: zh ? '成功后进入回执，购物车清空。' : 'Success opens the receipt and clears the cart.',
    },
    {
      user: zh ? '回执页要能回到订单列表。' : 'The receipt should link back to orders.',
      assistant: zh ? '已加上返回订单列表。' : 'Added a back link to orders.',
    },
    {
      user: zh ? '把结账页的加载骨架补上。' : 'Add a loading skeleton for the checkout page.',
      assistant: zh ? '骨架覆盖摘要和支付区。' : 'The skeleton covers summary and payment.',
    },
    {
      user: zh ? '检查一下库存不足时的提示。' : 'Check the out-of-stock message.',
      assistant: zh ? '库存不足会停在结账页，并标出对应商品。' : 'Out of stock stays on checkout and marks the line.',
    },
    {
      user: zh ? '继续把支付失败的分支收干净。' : 'Keep cleaning up the payment-failure branch.',
      mode: 'change',
    },
  ]
}

function buildForest(locale: Locale, projectId: string, nowMs: number): ChatSessionRecord[] {
  const checkoutMessages = transcript('checkout', checkoutTurns(locale), 8, nowMs)
  const checkoutDigest = digest(
    t(TEXT.checkoutTitle, locale),
    checkoutMessages[1]?.id ?? 'checkout_u1',
    checkoutMessages.at(-1)?.timestamp ?? isoHoursAgo(1, nowMs),
    {
      decisions: [locale === 'zh' ? '支付仍走现有 callback' : 'Keep the current payment callback'],
      refs: ['src/checkout/CheckoutPage.tsx', 'src/checkout/payment.ts'],
    },
  )

  const layoutMessages = transcript(
    'layout',
    [
      {
        user: locale === 'zh' ? '结账页布局间距再收一档。' : 'Tighten checkout page layout spacing one step.',
        assistant: locale === 'zh' ? '区块间距收到 16，摘要不再和支付挤在一起。' : 'Section gap is 16; summary and payment no longer collide.',
        mode: 'change',
      },
      {
        user: locale === 'zh' ? '标题和步骤条之间留出呼吸。' : 'Give the title and stepper more air.',
        assistant: locale === 'zh' ? '步骤条上边距加大，标题不再贴边。' : 'Stepper top margin increased so the title is no longer flush.',
      },
    ],
    6,
    nowMs,
  )

  const records: ChatSessionRecord[] = [
    topicRecord({
      id: SAMPLE_SESSION.checkout,
      title: t(TEXT.checkoutTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '实现 Harbor 结账页主路径' : 'Implement the Harbor checkout main path',
      messages: checkoutMessages,
      status: 'running',
      contextDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.layout,
      title: t(TEXT.layoutTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '收紧结账页布局间距' : 'Tighten checkout UI layout design',
      messages: layoutMessages,
      parentSessionId: SAMPLE_SESSION.checkout,
      forkMessageId: 'checkout_u3',
      forkLayout: 'aside',
      forkAnchorOffsetY: 72,
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.emptyCopy,
      title: t(TEXT.emptyCopyTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '补齐结账空态文案' : 'Fill checkout empty-state copy',
      messages: transcript(
        'empty_copy',
        [
          {
            user: locale === 'zh' ? '结账空态文案改成下一步动作。' : 'Rewrite checkout empty-state copy as a next action.',
            assistant: locale === 'zh' ? '空态现在会引导回商品列表。' : 'The empty state now points back to the catalog.',
            mode: 'change',
          },
        ],
        5,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.layout,
      forkMessageId: 'layout_u1',
      forkLayout: 'below',
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.palette,
      title: t(TEXT.paletteTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '调整结账页配色' : 'Adjust checkout page color design',
      messages: transcript(
        'palette',
        [
          {
            user: locale === 'zh' ? '结账页配色跟主站对齐，界面不要另起一套。' : 'Align checkout page color design with the rest of the UI.',
            assistant: locale === 'zh' ? '主按钮和错误色已跟主站 token 对齐。' : 'Primary and error colors now use the main tokens.',
            mode: 'change',
          },
        ],
        4.6,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.layout,
      forkMessageId: 'layout_u2',
      forkLayout: 'aside',
      forkAnchorOffsetY: 96,
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.payCopy,
      title: t(TEXT.payCopyTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '说清支付失败时用户看见什么' : 'Clarify what shoppers see when payment fails',
      messages: transcript(
        'pay_copy',
        [
          {
            user: locale === 'zh' ? '支付失败时用户看见什么？购物车还在吗？' : 'What does the shopper see when payment fails? Is the cart still there?',
            assistant: locale === 'zh' ? '应留在结账页，购物车不动，并给出可重试原因。' : 'Stay on checkout, keep the cart, and give a retryable reason.',
            mode: 'deeptalk',
          },
        ],
        4.2,
        nowMs,
      ),
      chatMode: 'deeptalk',
      parentSessionId: SAMPLE_SESSION.checkout,
      forkMessageId: 'checkout_u5',
      forkLayout: 'aside',
      forkAnchorOffsetY: 118,
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.payFix,
      title: t(TEXT.payFixTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '修好结账支付失败' : 'Fix failing checkout payment',
      messages: transcript(
        'pay_fix',
        [
          {
            user: locale === 'zh' ? '支付失败后按钮没恢复，这是 bug。' : 'After a payment failure the button never recovers. This is a bug.',
            assistant: locale === 'zh' ? '失败分支没有清掉 in-flight 标记。' : 'The failure path never cleared the in-flight flag.',
            mode: 'debug',
          },
        ],
        3.8,
        nowMs,
      ),
      chatMode: 'debug',
      status: 'error',
      parentSessionId: SAMPLE_SESSION.checkout,
      forkMessageId: 'checkout_u12',
      forkLayout: 'below',
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.pay500,
      title: t(TEXT.pay500Title, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '排查支付回调 500' : 'Debug payment callback 500',
      messages: transcript(
        'pay_500',
        [
          {
            user: locale === 'zh' ? '支付回调 500，先看 `src/checkout/payment.ts`。' : 'Payment callback 500 — start with `src/checkout/payment.ts`.',
            assistant: locale === 'zh' ? '回调在缺少签名时抛了未捕获异常。' : 'The callback throws when the signature is missing.',
            mode: 'debug',
          },
        ],
        3.2,
        nowMs,
      ),
      chatMode: 'debug',
      parentSessionId: SAMPLE_SESSION.payFix,
      forkMessageId: 'pay_fix_u1',
      forkLayout: 'below',
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.retry,
      title: t(TEXT.retryTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '定支付重试方案' : 'Plan payment retry',
      messages: transcript(
        'retry',
        [
          {
            user: locale === 'zh' ? '支付重试方案怎么做，失败几次后停？' : 'What is the payment retry plan, and when should it stop?',
            assistant: locale === 'zh' ? '建议最多两次，第三次改为人工处理。' : 'Two automatic retries, then hand off to support.',
            mode: 'plan',
          },
        ],
        3,
        nowMs,
      ),
      chatMode: 'plan',
      parentSessionId: SAMPLE_SESSION.payFix,
      forkMessageId: 'pay_fix_u1',
      forkLayout: 'aside',
      forkAnchorOffsetY: 64,
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.tracking,
      title: t(TEXT.trackingTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '实现结账页埋点' : 'Add checkout page tracking',
      messages: transcript(
        'tracking',
        [
          {
            user: locale === 'zh' ? '实现结账页埋点，至少覆盖开始支付和失败。' : 'Add checkout tracking for pay start and failure.',
            assistant: locale === 'zh' ? '两个事件已接到现有 analytics。' : 'Both events now go through the existing analytics pipe.',
          },
        ],
        2.6,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.checkout,
      forkMessageId: 'checkout_u8',
      forkLayout: 'below',
      inheritedDigest: checkoutDigest,
    }),
    topicRecord({
      id: SAMPLE_SESSION.auth,
      title: t(TEXT.authTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '解释登录与会话怎么工作' : 'Explain how login session work',
      messages: transcript(
        'auth',
        [
          {
            user: locale === 'zh' ? '登录与会话怎么工作？过期后会怎样？' : 'How does login session work after expiry?',
            assistant: locale === 'zh' ? '访问令牌过期后会走一次刷新，失败才回登录页。' : 'Expiry triggers one refresh; only a failed refresh returns to login.',
            mode: 'deeptalk',
          },
          {
            user: locale === 'zh' ? '刷新失败时不要丢掉结账草稿。' : 'Do not drop the checkout draft if refresh fails.',
            assistant: locale === 'zh' ? '草稿留在本地，重新登录后恢复。' : 'The draft stays local and restores after login.',
          },
        ],
        7,
        nowMs,
      ),
      chatMode: 'deeptalk',
    }),
    topicRecord({
      id: SAMPLE_SESSION.token,
      title: t(TEXT.tokenTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '核对刷新 token 路径' : 'Trace the refresh token path',
      messages: transcript(
        'token',
        [
          {
            user: locale === 'zh' ? '刷新 token 失败时结账页怎么表现？' : 'How should checkout behave when refresh token fails?',
            assistant: locale === 'zh' ? '先停支付，再引导重新登录。' : 'Pause payment, then send the shopper to login.',
            mode: 'deeptalk',
          },
        ],
        6.2,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.auth,
      forkMessageId: 'auth_u1',
      forkLayout: 'aside',
      forkAnchorOffsetY: 70,
    }),
    topicRecord({
      id: SAMPLE_SESSION.loginFix,
      title: t(TEXT.loginFixTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '修好登录跳转失败' : 'Fix login redirect failure',
      messages: transcript(
        'login_fix',
        [
          {
            user: locale === 'zh' ? '登录跳转失败，回来后结账页是空白。' : 'Login redirect failure leaves checkout blank.',
            assistant: locale === 'zh' ? '回跳丢了 returnTo，页面没有重新拉草稿。' : 'The return lost `returnTo`, so the draft never reloaded.',
            mode: 'debug',
          },
        ],
        5.5,
        nowMs,
      ),
      chatMode: 'debug',
      parentSessionId: SAMPLE_SESSION.auth,
      forkMessageId: 'auth_u2',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.loginRedirect,
      title: t(TEXT.loginRedirectTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '修好登录回跳循环' : 'Fix the login callback loop',
      messages: transcript(
        'login_redirect',
        [
          {
            user: locale === 'zh' ? '修好登录回跳，不要在登录页和结账页之间循环。' : 'Fix the login callback so it does not loop between login and checkout.',
            assistant: locale === 'zh' ? '回跳只消费一次 returnTo。' : 'The callback consumes `returnTo` once.',
          },
        ],
        5.1,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.loginFix,
      forkMessageId: 'login_fix_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.plan,
      title: t(TEXT.planTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '定结账改版方案' : 'Plan the checkout redesign',
      messages: transcript(
        'plan',
        [
          {
            user: locale === 'zh' ? '定结账改版方案，先不要改支付回调。' : 'Plan the checkout redesign without changing the payment callback yet.',
            assistant: locale === 'zh' ? '方案已写好，等你确认后再拆任务。' : 'The plan is ready for your review before tasks are split.',
            mode: 'plan',
          },
        ],
        2.2,
        nowMs,
      ),
      chatMode: 'plan',
      status: 'awaiting_review',
      snapshot: {
        pendingPlan: pendingCheckoutPlan(projectId, locale, isoHoursAgo(2.1, nowMs)),
        planConfirmed: false,
        hasPendingPlan: true,
        flowStatus: 'awaiting_review',
      },
    }),
    topicRecord({
      id: SAMPLE_SESSION.planTasks,
      title: t(TEXT.planTasksTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '拆结账任务' : 'Break down checkout tasks',
      messages: transcript(
        'plan_tasks',
        [
          {
            user: locale === 'zh' ? '按方案拆结账任务，布局和支付分开。' : 'Break down checkout tasks so layout and payment stay separate.',
            assistant: locale === 'zh' ? '已拆成布局、失败提示、埋点三组。' : 'Split into layout, failure copy, and tracking.',
            mode: 'plan',
          },
        ],
        2,
        nowMs,
      ),
      chatMode: 'plan',
      parentSessionId: SAMPLE_SESSION.plan,
      forkMessageId: 'plan_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.invoice,
      title: t(TEXT.invoiceTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '实现发票 PDF 下载' : 'Implement invoice PDF download',
      messages: transcript(
        'invoice',
        [
          {
            user: locale === 'zh' ? '实现发票 PDF，结账完成后可下载。' : 'Implement invoice PDF download after checkout.',
            assistant: locale === 'zh' ? '回执页已能生成 `invoice.pdf`。' : 'The receipt can now generate `invoice.pdf`.',
          },
          {
            user: locale === 'zh' ? '发票要带订单号和税额。' : 'The invoice needs the order id and tax.',
            assistant: locale === 'zh' ? '订单号和税额已写入页眉。' : 'Order id and tax are in the header.',
          },
        ],
        9,
        nowMs,
      ),
      contextDigest: digest(
        locale === 'zh' ? '实现发票 PDF 下载' : 'Implement invoice PDF download',
        'invoice_u2',
        isoHoursAgo(8.2, nowMs),
        { refs: ['src/checkout/invoice.ts'] },
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.invoiceTax,
      title: t(TEXT.invoiceTaxTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '补齐发票税额字段' : 'Add invoice tax fields',
      messages: transcript(
        'invoice_tax',
        [
          {
            user: locale === 'zh' ? '发票税额字段单独列出来，不要和运费混在一起。' : 'List invoice tax fields separately from shipping.',
            assistant: locale === 'zh' ? '税额已独立成行，并保留原币种。' : 'Tax now has its own line and keeps the original currency.',
          },
        ],
        8.6,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.invoice,
      forkMessageId: 'invoice_u2',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.invoiceExport,
      title: t(TEXT.invoiceExportTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '实现发票 PDF 导出' : 'Implement invoice PDF export',
      messages: transcript(
        'invoice_export',
        [
          {
            user: locale === 'zh' ? '发票 PDF 导出也做一下，字段跟下载一致。' : 'Also implement invoice PDF export with the same fields as download.',
            assistant: locale === 'zh' ? '导出复用同一份发票模板。' : 'Export reuses the same invoice template.',
          },
        ],
        8.4,
        nowMs,
      ),
      contextDigest: digest(
        locale === 'zh' ? '实现发票 PDF 导出' : 'Implement invoice PDF export',
        'invoice_export_u1',
        isoHoursAgo(8.3, nowMs),
        { refs: ['src/checkout/invoice.ts'] },
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.pr,
      title: t(TEXT.prTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '开一个 checkout PR' : 'Open a checkout pull request',
      messages: transcript(
        'pr',
        [
          {
            user: locale === 'zh' ? '开一个 checkout PR，先不要合并。' : 'Open a checkout PR and do not merge yet.',
            assistant: locale === 'zh' ? 'PR 说明里写了支付回调仍保持原样。' : 'The PR notes that the payment callback stays unchanged.',
            mode: 'change',
          },
        ],
        1.6,
        nowMs,
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.prNotes,
      title: t(TEXT.prNotesTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '补齐 checkout PR 说明' : 'Write checkout pull request notes',
      messages: transcript(
        'pr_notes',
        [
          {
            user: locale === 'zh' ? '补 checkout PR 说明，写清这次不改支付回调。' : 'Write checkout PR notes that this change leaves the payment callback alone.',
            assistant: locale === 'zh' ? '说明已加上回调不变和回滚步骤。' : 'The notes now say the callback stays and how to roll back.',
            mode: 'change',
          },
        ],
        1.4,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.pr,
      forkMessageId: 'pr_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.setup,
      title: t(TEXT.setupTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '本地把结账服务跑起来' : 'Set up checkout .env locally',
      messages: transcript(
        'setup',
        [
          {
            user: locale === 'zh' ? '本地把结账服务跑起来，缺哪些环境变量？' : 'Set up checkout .env locally — which values are missing?',
            assistant: locale === 'zh' ? '需要 `CHECKOUT_CALLBACK_SECRET` 和本地支付桩。' : 'You need `CHECKOUT_CALLBACK_SECRET` and the local payment stub.',
            mode: 'deeptalk',
          },
        ],
        1.3,
        nowMs,
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.setupStub,
      title: t(TEXT.setupStubTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '接上本地支付桩' : 'Wire the local payment stub',
      messages: transcript(
        'setup_stub',
        [
          {
            user: locale === 'zh' ? '接本地支付桩，失败回调也要能打到本机。' : 'Wire the local payment stub so failure callbacks can hit this machine.',
            assistant: locale === 'zh' ? '本地桩已回放到 `/checkout/callback`。' : 'The local stub now posts to `/checkout/callback`.',
          },
        ],
        1.1,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.setup,
      forkMessageId: 'setup_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.quiet,
      title: t(TEXT.quietTitle, locale),
      graphId: SAMPLE_GRAPH.checkout,
      responsibility: locale === 'zh' ? '解释旧结账怎么工作' : 'Explain how old checkout works',
      messages: transcript(
        'quiet',
        [
          {
            user: locale === 'zh' ? '解释一下旧结账怎么工作。' : 'Explain how old checkout works.',
            assistant: locale === 'zh' ? '旧流程把地址、优惠券和支付放在同一页，失败会整页刷新。' : 'The old flow kept address, coupon, and payment on one page and refreshed on failure.',
            mode: 'deeptalk',
          },
        ],
        24 * 5,
        nowMs,
      ),
      lastUpdatedAt: isoDaysAgo(5, nowMs),
    }),
    topicRecord({
      id: SAMPLE_SESSION.opsRoot,
      title: t(TEXT.opsRootTitle, locale),
      graphId: SAMPLE_GRAPH.ops,
      responsibility: locale === 'zh' ? '实现运营退款队列' : 'Implement the ops refund queue',
      messages: transcript(
        'ops_root',
        [
          {
            user: locale === 'zh' ? '实现运营退款队列，失败单要能重试。' : 'Implement the ops refund queue so failed refunds can retry.',
            assistant: locale === 'zh' ? '队列已能列出失败退款。' : 'The queue now lists failed refunds.',
          },
          {
            user: locale === 'zh' ? '队列按失败时间排序。' : 'Sort the queue by failure time.',
            assistant: locale === 'zh' ? '默认最新失败在前。' : 'Newest failures come first.',
          },
        ],
        10,
        nowMs,
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.opsAside,
      title: t(TEXT.opsAsideTitle, locale),
      graphId: SAMPLE_GRAPH.ops,
      responsibility: locale === 'zh' ? '补退款队列空态' : 'Fill the refund queue empty state',
      messages: transcript(
        'ops_aside',
        [
          {
            user: locale === 'zh' ? '退款队列空态不要只写没有数据。' : 'The refund queue empty state should not just say no data.',
            assistant: locale === 'zh' ? '空态会说明何时会出现退款单。' : 'The empty state now explains when refunds appear.',
          },
        ],
        9.2,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.opsRoot,
      forkMessageId: 'ops_root_u1',
      forkLayout: 'aside',
      forkAnchorOffsetY: 70,
    }),
    topicRecord({
      id: SAMPLE_SESSION.opsBelow,
      title: t(TEXT.opsBelowTitle, locale),
      graphId: SAMPLE_GRAPH.ops,
      responsibility: locale === 'zh' ? '修好退款队列崩溃' : 'Fix the refund queue crash',
      messages: transcript(
        'ops_below',
        [
          {
            user: locale === 'zh' ? '退款队列崩溃，打开就报错。' : 'The refund queue crash happens as soon as it opens.',
            assistant: locale === 'zh' ? '空列表时读了不存在的金额字段。' : 'An empty list still read a missing amount field.',
            mode: 'debug',
          },
        ],
        8.8,
        nowMs,
      ),
      chatMode: 'debug',
      parentSessionId: SAMPLE_SESSION.opsRoot,
      forkMessageId: 'ops_root_u2',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.opsRetry,
      title: t(TEXT.opsRetryTitle, locale),
      graphId: SAMPLE_GRAPH.ops,
      responsibility: locale === 'zh' ? '修好退款重试' : 'Fix refund retry',
      messages: transcript(
        'ops_retry',
        [
          {
            user: locale === 'zh' ? '修好退款重试，失败单不要卡在进行中。' : 'Fix refund retry so a failed refund does not stay in progress.',
            assistant: locale === 'zh' ? '重试会先清掉进行中标记再入队。' : 'Retry now clears the in-progress flag before requeueing.',
            mode: 'debug',
          },
        ],
        8.2,
        nowMs,
      ),
      chatMode: 'debug',
      parentSessionId: SAMPLE_SESSION.opsBelow,
      forkMessageId: 'ops_below_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.docsRoot,
      title: t(TEXT.docsRootTitle, locale),
      graphId: SAMPLE_GRAPH.docs,
      responsibility: locale === 'zh' ? '实现结账值班手册' : 'Write the checkout runbook',
      messages: transcript(
        'docs_root',
        [
          {
            user: locale === 'zh' ? '实现结账值班手册，先写支付失败怎么处理。' : 'Write the checkout runbook, starting with payment failure.',
            assistant: locale === 'zh' ? '手册先覆盖失败、重试和回滚。' : 'The runbook covers failure, retry, and rollback.',
          },
        ],
        12,
        nowMs,
      ),
    }),
    topicRecord({
      id: SAMPLE_SESSION.docsChild,
      title: t(TEXT.docsChildTitle, locale),
      graphId: SAMPLE_GRAPH.docs,
      responsibility: locale === 'zh' ? '补结账回滚步骤' : 'Add checkout rollback steps',
      messages: transcript(
        'docs_child',
        [
          {
            user: locale === 'zh' ? '结账回滚步骤写成可执行清单。' : 'Turn checkout rollback steps into an executable checklist.',
            assistant: locale === 'zh' ? '清单按停支付、保留购物车、通知值班排列。' : 'The checklist stops payment, keeps the cart, then pages on-call.',
          },
        ],
        11.2,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.docsRoot,
      forkMessageId: 'docs_root_u1',
      forkLayout: 'below',
    }),
    topicRecord({
      id: SAMPLE_SESSION.docsAlert,
      title: t(TEXT.docsAlertTitle, locale),
      graphId: SAMPLE_GRAPH.docs,
      responsibility: locale === 'zh' ? '补值班告警步骤' : 'Write on-call alert steps',
      messages: transcript(
        'docs_alert',
        [
          {
            user: locale === 'zh' ? '补值班告警步骤，支付连续失败要立刻通知。' : 'Write on-call alert steps so repeated payment failures page immediately.',
            assistant: locale === 'zh' ? '连续两次失败会先停支付再通知值班。' : 'Two failures in a row now stop payment, then page on-call.',
          },
        ],
        10.8,
        nowMs,
      ),
      parentSessionId: SAMPLE_SESSION.docsRoot,
      forkMessageId: 'docs_root_u1',
      forkLayout: 'below',
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscHi,
      title: locale === 'zh' ? '你好' : 'Hello',
      content: locale === 'zh' ? '你好' : 'hello',
      lastUpdatedAt: isoHoursAgo(0.4, nowMs),
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscTest,
      title: locale === 'zh' ? '测试' : 'Test',
      content: locale === 'zh' ? '测试' : 'test',
      lastUpdatedAt: isoHoursAgo(0.6, nowMs),
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscPing,
      title: 'ping',
      content: 'ping',
      lastUpdatedAt: isoHoursAgo(0.8, nowMs),
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscThanks,
      title: locale === 'zh' ? '谢谢' : 'Thanks',
      content: locale === 'zh' ? '谢谢' : 'thanks',
      lastUpdatedAt: isoHoursAgo(1.1, nowMs),
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscShort,
      title: locale === 'zh' ? '在吗' : 'You there',
      content: locale === 'zh' ? '在吗' : 'hey',
      lastUpdatedAt: isoHoursAgo(2.4, nowMs),
    }),
    miscRecord({
      id: SAMPLE_SESSION.miscQuiet,
      title: locale === 'zh' ? '早上好' : 'Good morning',
      content: locale === 'zh' ? '早上好' : 'ok',
      lastUpdatedAt: isoDaysAgo(6, nowMs),
    }),
  ]

  return records
}

function overviewRail(locale: Locale): SessionGraphRailLayout {
  return {
    version: 3,
    entries: [
      {
        kind: 'folder',
        id: 'folder_sample_checkout',
        title: locale === 'zh' ? '结账' : 'Checkout',
        children: [{ kind: 'graph', graphId: SAMPLE_GRAPH.checkout }],
      },
      { kind: 'graph', graphId: SAMPLE_GRAPH.ops },
      {
        kind: 'folder',
        id: 'folder_sample_archive',
        title: locale === 'zh' ? '值班手册' : 'Runbooks',
        children: [{ kind: 'graph', graphId: SAMPLE_GRAPH.docs }],
      },
    ],
  }
}

function workspaceDocs(locale: Locale, now: string): SessionWorkspaceDoc[] {
  const checkout: SessionWorkspaceDoc = {
    version: '0.1.0',
    graphId: SAMPLE_GRAPH.checkout,
    workspaceSeq: 3,
    workspaces: [
      {
        id: SAMPLE_WORKSPACE.auth,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '登录与会话' : 'Login and session',
        colorKey: 'sky',
        memberSessionIds: [SAMPLE_SESSION.auth, SAMPLE_SESSION.token],
        source: 'manual',
        locked: false,
        responsibility: locale === 'zh' ? '登录、刷新与回跳' : 'Login, refresh, and return',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SAMPLE_WORKSPACE.login,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '登录体验' : 'Login experience',
        colorKey: 'lilac',
        parentWorkspaceId: SAMPLE_WORKSPACE.auth,
        memberSessionIds: [SAMPLE_SESSION.loginFix, SAMPLE_SESSION.loginRedirect],
        source: 'manual',
        locked: false,
        responsibility: locale === 'zh' ? '登录失败与回跳' : 'Login failure and callback',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SAMPLE_WORKSPACE.pay,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '支付' : 'Payment',
        colorKey: 'sand',
        memberSessionIds: [
          SAMPLE_SESSION.payCopy,
          SAMPLE_SESSION.payFix,
          SAMPLE_SESSION.pay500,
          SAMPLE_SESSION.retry,
          SAMPLE_SESSION.invoice,
          SAMPLE_SESSION.invoiceTax,
          SAMPLE_SESSION.invoiceExport,
        ],
        source: 'manual',
        locked: false,
        responsibility: locale === 'zh' ? '支付失败、重试与发票' : 'Payment failure, retry, and invoices',
        createdAt: now,
        updatedAt: now,
      },
    ],
    links: [
      {
        id: 'wsl_sample_auth_pay',
        fromWorkspaceId: SAMPLE_WORKSPACE.auth,
        toWorkspaceId: SAMPLE_WORKSPACE.pay,
        kind: 'depends_on',
        source: 'manual',
      },
      {
        id: 'wsl_sample_pay_ops',
        fromWorkspaceId: SAMPLE_WORKSPACE.pay,
        toWorkspaceId: SAMPLE_WORKSPACE.ops,
        kind: 'hands_off_to',
        source: 'manual',
      },
    ],
  }

  const ops: SessionWorkspaceDoc = {
    ...emptySessionWorkspaceDoc(SAMPLE_GRAPH.ops),
    workspaceSeq: 1,
    workspaces: [
      {
        id: SAMPLE_WORKSPACE.ops,
        graphId: SAMPLE_GRAPH.ops,
        title: locale === 'zh' ? '运营后台' : 'Ops console',
        colorKey: 'sage',
        memberSessionIds: [
          SAMPLE_SESSION.opsRoot,
          SAMPLE_SESSION.opsAside,
          SAMPLE_SESSION.opsBelow,
          SAMPLE_SESSION.opsRetry,
        ],
        source: 'manual',
        locked: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
  }

  return [checkout, ops, emptySessionWorkspaceDoc(SAMPLE_GRAPH.docs)]
}

function stampWorkspaceIds(records: ChatSessionRecord[], docs: SessionWorkspaceDoc[]): ChatSessionRecord[] {
  const membership = new Map<string, string>()
  for (const doc of docs) {
    for (const workspace of doc.workspaces) {
      for (const sessionId of workspace.memberSessionIds) {
        membership.set(sessionId, workspace.id)
      }
    }
  }
  return records.map((record) => {
    const workspaceId = membership.get(record.head.id)
    if (!workspaceId) {
      if (!record.head.workspaceId) return record
      const head = { ...record.head }
      delete head.workspaceId
      return { ...record, head }
    }
    return { ...record, head: { ...record.head, workspaceId } }
  })
}

function hygienePlans(records: ChatSessionRecord[]): {
  tidyPlan: SessionTidyPlan | null
  sweepPlan: SessionSweepPlan | null
} {
  const tidy = buildSessionTidyPlan(records, [], { restrictToSameWorkspace: true })
  const tidyPlan = tidy.clusters.length > 0 ? tidy : null
  const sweep = buildSessionSweepPlan(records, [], {
    excludeSessionIds: sessionIdsInTidyPlan(tidyPlan),
  })
  return {
    tidyPlan,
    sweepPlan: sweep.candidates.length > 0 ? sweep : null,
  }
}

export function buildSessionGraphSampleSnapshot(
  scenario: SessionGraphSampleScenario,
  locale: Locale,
  projectId: string,
  nowMs = Date.now(),
): SessionGraphSampleSnapshot {
  if (scenario === 'empty') {
    return {
      scenario,
      records: [],
      workspaceDocs: [],
      railLayout: { version: 3, entries: [] },
      focusSessionId: null,
      focusGraphId: null,
      focusWorkspaceId: null,
      tidyPlan: null,
      sweepPlan: null,
    }
  }

  const forest = buildForest(locale, projectId, nowMs)
  const graphOnly =
    scenario === 'graph'
      ? forest.filter(
          (record) =>
            record.head.classification === 'misc' || record.head.graphId === SAMPLE_GRAPH.checkout,
        )
      : forest

  const docs = scenario === 'workspace' ? workspaceDocs(locale, isoHoursAgo(1, nowMs)) : []
  const records = docs.length > 0 ? stampWorkspaceIds(graphOnly, docs) : graphOnly
  const hygiene = hygienePlans(records)

  const focusSessionId =
    scenario === 'live' ? SAMPLE_SESSION.plan : SAMPLE_SESSION.checkout
  const focusWorkspaceId = scenario === 'workspace' ? SAMPLE_WORKSPACE.login : null

  return {
    scenario,
    records,
    workspaceDocs: docs,
    railLayout:
      scenario === 'graph'
        ? { version: 3, entries: [{ kind: 'graph', graphId: SAMPLE_GRAPH.checkout }] }
        : overviewRail(locale),
    focusSessionId,
    focusGraphId: SAMPLE_GRAPH.checkout,
    focusWorkspaceId,
    tidyPlan: hygiene.tidyPlan,
    sweepPlan: hygiene.sweepPlan,
  }
}
