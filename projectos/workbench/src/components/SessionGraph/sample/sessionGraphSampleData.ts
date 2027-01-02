/**
 * DEV-ONLY Session Graph sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 *
 * Design intent:
 * - A deep main tree connects session cards and summary nodes through core
 *   stages (below) and refinements (aside). Workspace thumbnails hide those cards,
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
  palette: `${SESSION_GRAPH_SAMPLE_PREFIX}palette`,
  accessibility: `${SESSION_GRAPH_SAMPLE_PREFIX}accessibility`,
  contrast: `${SESSION_GRAPH_SAMPLE_PREFIX}contrast`,
  emptyCopy: `${SESSION_GRAPH_SAMPLE_PREFIX}empty_copy`,
  mobile: `${SESSION_GRAPH_SAMPLE_PREFIX}mobile`,
  mobilePay: `${SESSION_GRAPH_SAMPLE_PREFIX}mobile_pay`,
  touch: `${SESSION_GRAPH_SAMPLE_PREFIX}touch`,
  performance: `${SESSION_GRAPH_SAMPLE_PREFIX}performance`,
  firstLoad: `${SESSION_GRAPH_SAMPLE_PREFIX}first_load`,
  bundle: `${SESSION_GRAPH_SAMPLE_PREFIX}bundle`,
  skeleton: `${SESSION_GRAPH_SAMPLE_PREFIX}skeleton`,
  tracking: `${SESSION_GRAPH_SAMPLE_PREFIX}tracking`,
  setup: `${SESSION_GRAPH_SAMPLE_PREFIX}setup`,
  setupStub: `${SESSION_GRAPH_SAMPLE_PREFIX}setup_stub`,
  payment: `${SESSION_GRAPH_SAMPLE_PREFIX}payment`,
  orders: `${SESSION_GRAPH_SAMPLE_PREFIX}orders`,
  inventory: `${SESSION_GRAPH_SAMPLE_PREFIX}inventory`,
  inventoryRelease: `${SESSION_GRAPH_SAMPLE_PREFIX}inventory_release`,
  orderSync: `${SESSION_GRAPH_SAMPLE_PREFIX}order_sync`,
  pay500: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_500`,
  idempotency: `${SESSION_GRAPH_SAMPLE_PREFIX}idempotency`,
  signature: `${SESSION_GRAPH_SAMPLE_PREFIX}signature`,
  signatureRotation: `${SESSION_GRAPH_SAMPLE_PREFIX}signature_rotation`,
  callbackLogs: `${SESSION_GRAPH_SAMPLE_PREFIX}callback_logs`,
  timeout: `${SESSION_GRAPH_SAMPLE_PREFIX}timeout`,
  duplicateNotice: `${SESSION_GRAPH_SAMPLE_PREFIX}duplicate_notice`,
  amountCheck: `${SESSION_GRAPH_SAMPLE_PREFIX}amount_check`,
  gateway: `${SESSION_GRAPH_SAMPLE_PREFIX}gateway`,
  callbackAlert: `${SESSION_GRAPH_SAMPLE_PREFIX}callback_alert`,
  payFix: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_fix`,
  idemStorage: `${SESSION_GRAPH_SAMPLE_PREFIX}idem_storage`,
  deadLetter: `${SESSION_GRAPH_SAMPLE_PREFIX}dead_letter`,
  regression: `${SESSION_GRAPH_SAMPLE_PREFIX}regression`,
  audit: `${SESSION_GRAPH_SAMPLE_PREFIX}audit`,
  releaseCheck: `${SESSION_GRAPH_SAMPLE_PREFIX}release_check`,
  testData: `${SESSION_GRAPH_SAMPLE_PREFIX}test_data`,
  retry: `${SESSION_GRAPH_SAMPLE_PREFIX}retry`,
  manualSupport: `${SESSION_GRAPH_SAMPLE_PREFIX}manual_support`,
  payCopy: `${SESSION_GRAPH_SAMPLE_PREFIX}pay_copy`,
  plan: `${SESSION_GRAPH_SAMPLE_PREFIX}plan`,
  planTasks: `${SESSION_GRAPH_SAMPLE_PREFIX}plan_tasks`,
  wallet: `${SESSION_GRAPH_SAMPLE_PREFIX}wallet`,
  invoice: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice`,
  invoiceDownload: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_download`,
  invoiceTax: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_tax`,
  invoiceTemplate: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_template`,
  invoiceLocale: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_locale`,
  invoiceArchive: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_archive`,
  invoiceEmail: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_email`,
  receipt: `${SESSION_GRAPH_SAMPLE_PREFIX}receipt`,
  receiptStyle: `${SESSION_GRAPH_SAMPLE_PREFIX}receipt_style`,
  draftBranch: `${SESSION_GRAPH_SAMPLE_PREFIX}draft_branch`,
  pr: `${SESSION_GRAPH_SAMPLE_PREFIX}pr`,
  prNotes: `${SESSION_GRAPH_SAMPLE_PREFIX}pr_notes`,
  auth: `${SESSION_GRAPH_SAMPLE_PREFIX}auth`,
  token: `${SESSION_GRAPH_SAMPLE_PREFIX}token`,
  loginFix: `${SESSION_GRAPH_SAMPLE_PREFIX}login_fix`,
  loginRedirect: `${SESSION_GRAPH_SAMPLE_PREFIX}login_redirect`,
  loginDraft: `${SESSION_GRAPH_SAMPLE_PREFIX}login_draft`,
  invoiceExport: `${SESSION_GRAPH_SAMPLE_PREFIX}invoice_export`,
  quiet: `${SESSION_GRAPH_SAMPLE_PREFIX}quiet`,
  opsRoot: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_root`,
  opsAside: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_aside`,
  opsBelow: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_below`,
  opsRetry: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_retry`,
  opsAudit: `${SESSION_GRAPH_SAMPLE_PREFIX}ops_audit`,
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
  ui: 'ws_sample_ui',
  login: 'ws_sample_login',
  pay: 'ws_sample_pay',
  ops: 'ws_sample_ops',
} as const

export interface SessionGraphSampleSnapshot {
  scenario: SessionGraphSampleScenario
  records: ChatSessionRecord[]
  workspaceDocs: SessionWorkspaceDoc[]
  railLayout: SessionGraphRailLayout
  focusSessionId: string | null
  /** Initial layered-canvas view; null shows all root sessions. */
  initialNestedFocusId: string | null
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

type B = readonly [zh: string, en: string]
type SessionKey = keyof typeof SAMPLE_SESSION

interface Seed {
  key: SessionKey
  title: B
  result: B
  parent?: SessionKey
  dir?: 'below' | 'aside'
  at?: number
  mode?: ChatSessionMode
  status?: ChatSessionStatus
  file?: string
  graph?: keyof typeof SAMPLE_GRAPH
  empty?: boolean
  quiet?: boolean
}

function seed(
  key: SessionKey,
  title: B,
  result: B,
  parent?: SessionKey,
  dir: 'below' | 'aside' = 'below',
  at = 2,
  extra: Partial<Pick<Seed, 'mode' | 'status' | 'file' | 'graph' | 'empty' | 'quiet'>> = {},
): Seed {
  return { key, title, result, ...(parent ? { parent, dir, at } : {}), ...extra }
}

const SEEDS: Seed[] = [
  seed('checkout', ['重构结账流程', 'Redesign the checkout flow'],
    ['保留现有支付回调，分阶段完成结账改版', 'Keep the current payment callback and redesign checkout in stages'],
    undefined, 'below', 2, { status: 'running', file: 'src/checkout/CheckoutPage.tsx' }),

  seed('layout', ['结账页布局间距', 'Checkout page UI layout design'],
    ['区块间距统一为 16，摘要与支付区分开', 'Use a 16px section gap to separate summary and payment'],
    'checkout', 'aside', 3, { file: 'src/checkout/CheckoutPage.tsx' }),
  seed('palette', ['结账页配色', 'Checkout page color design'],
    ['主按钮和错误提示沿用主站配色', 'Use the main theme colors for primary actions and errors'],
    'layout', 'aside', 2, { file: 'src/checkout/theme.ts' }),
  seed('accessibility', ['优化键盘与无障碍', 'Improve keyboard accessibility'],
    ['键盘焦点按地址、配送、支付的顺序移动', 'Move keyboard focus through address, shipping, and payment'],
    'palette', 'aside', 1, { mode: 'debug', file: 'src/checkout/CheckoutPage.tsx' }),
  seed('contrast', ['检查深色主题对比度', 'Check dark theme contrast'],
    ['辅助文字和边框已通过对比度检查', 'Secondary text and borders now pass contrast checks'],
    'palette', 'below', 3, { file: 'src/checkout/theme.ts' }),
  seed('emptyCopy', ['结账空态文案', 'Checkout empty-state UI copy'],
    ['空购物车提示用户返回商品列表', 'The empty cart now guides shoppers back to the catalog'],
    'layout', 'aside', 2, { mode: 'deeptalk', file: 'src/checkout/EmptyCart.tsx' }),
  seed('mobile', ['实现移动端结账适配', 'Implement mobile checkout'],
    ['小屏幕改为单列，支付栏固定在底部', 'Use one column on small screens with a fixed payment bar'],
    'layout', 'below', 3, { file: 'src/checkout/MobileCheckout.tsx' }),
  seed('mobilePay', ['实现移动端支付栏', 'Implement mobile payment bar'],
    ['支付栏避开安全区域，键盘弹出时自动隐藏', 'The payment bar respects safe areas and hides for the keyboard'],
    'mobile', 'below', 2, { file: 'src/checkout/MobileCheckout.tsx' }),
  seed('touch', ['调整触控区域界面', 'Adjust touch target UI'],
    ['所有主要操作的触控区域至少为 44px', 'All primary actions have touch targets of at least 44px'],
    'mobile', 'aside', 1, { file: 'src/checkout/MobileCheckout.tsx' }),

  seed('performance', ['分析结账加载性能', 'Analyze checkout loading performance'],
    ['首屏主要耗时来自支付组件和地址查询', 'Payment components and address lookup dominate initial loading'],
    'checkout', 'aside', 6, { mode: 'deeptalk', file: 'src/checkout/performance.ts' }),
  seed('firstLoad', ['优化首屏加载', 'Optimize first-page loading'],
    ['支付组件在进入支付步骤时再加载', 'Load payment components when the payment step opens'],
    'performance', 'aside', 1, { file: 'src/checkout/performance.ts' }),
  seed('bundle', ['实现结账代码拆分', 'Implement checkout code splitting'],
    ['发票和回执模块已拆成独立代码包', 'Invoice and receipt modules are now separate bundles'],
    'firstLoad', 'below', 2, { file: 'src/checkout/routes.ts' }),
  seed('skeleton', ['加载骨架界面', 'Loading skeleton UI design'],
    ['骨架尺寸与实际内容一致，加载时页面不再跳动', 'Skeleton dimensions match the content and prevent layout shifts'],
    'firstLoad', 'aside', 1, { file: 'src/checkout/CheckoutSkeleton.tsx' }),
  seed('tracking', ['实现结账页埋点', 'Add checkout page tracking'],
    ['开始支付和支付失败都会记录事件', 'Track both payment starts and payment failures'],
    'performance', 'aside', 2, { file: 'src/checkout/analytics.ts' }),
  seed('setup', ['本地把结账服务跑起来', 'Set up checkout .env locally'],
    ['本地服务已启动，埋点事件输出到控制台', 'The local service runs and prints analytics events to the console'],
    'tracking', 'below', 2, { file: 'src/checkout/dev.ts' }),
  seed('setupStub', ['接本地支付桩', 'Wire the local payment stub'],
    ['本地支付桩可以回放成功和失败回调', 'The local payment stub replays successful and failed callbacks'],
    'setup', 'below', 2, { file: 'src/checkout/paymentStub.ts' }),

  seed('payment', ['实现支付与订单', 'Implement payments and orders'],
    ['订单确认后创建支付请求，支付成功再更新订单', 'Create a payment request after order confirmation and update the order on success'],
    'checkout', 'below', 8, { file: 'src/checkout/payment.ts' }),
  seed('orders', ['实现订单确认', 'Implement order confirmation'],
    ['提交订单前再次核对价格和库存', 'Recheck prices and inventory before submitting an order'],
    'payment', 'below', 3, { file: 'src/checkout/orders.ts' }),
  seed('inventory', ['实现订单库存锁定', 'Implement order inventory locking'],
    ['库存锁定 15 分钟，超时自动释放', 'Lock inventory for 15 minutes and release it on timeout'],
    'orders', 'below', 2, { file: 'src/checkout/inventory.ts' }),
  seed('inventoryRelease', ['实现库存超时释放', 'Implement inventory timeout release'],
    ['定时任务每分钟释放过期的库存锁定', 'A scheduled job releases expired inventory locks every minute'],
    'inventory', 'below', 2, { file: 'src/checkout/inventory.ts' }),
  seed('orderSync', ['同步订单状态', 'Synchronize order status'],
    ['订单状态变化通过现有事件通道同步', 'Sync order changes through the existing event channel'],
    'orders', 'aside', 1, { mode: 'debug', status: 'running', file: 'src/checkout/orders.ts' }),

  seed('pay500', ['支付回调 500 排查', 'Debug payment callback 500'],
    ['回调缺少签名时会抛出未捕获异常', 'The callback throws an uncaught exception when the signature is missing'],
    'payment', 'below', 3, { mode: 'debug', file: 'src/checkout/payment.ts' }),
  seed('idempotency', ['实现回调幂等', 'Implement callback idempotency'],
    ['以支付事件 ID 去重，同一事件只处理一次', 'Deduplicate by payment event ID and process each event once'],
    'pay500', 'below', 3, { file: 'src/checkout/idempotency.ts' }),
  seed('signature', ['校验回调签名', 'Verify callback signatures'],
    ['缺少签名的回调返回 400，并保留原始请求', 'Return 400 for unsigned callbacks and retain the original request'],
    'pay500', 'aside', 1, { mode: 'debug', file: 'src/checkout/signature.ts' }),
  seed('signatureRotation', ['轮换回调签名密钥', 'Rotate callback signing keys'],
    ['轮换期间同时接受新旧两个签名', 'Accept both old and new signatures during rotation'],
    'signature', 'aside', 1, { mode: 'plan', file: 'src/checkout/signature.ts' }),
  seed('callbackLogs', ['补齐回调日志', 'Add callback logs'],
    ['日志记录事件 ID 和处理耗时，隐藏敏感字段', 'Log event IDs and duration while hiding sensitive fields'],
    'pay500', 'aside', 1, { file: 'src/checkout/callbackLog.ts' }),
  seed('timeout', ['处理回调超时', 'Handle callback timeouts'],
    ['回调超过 5 秒后转入后台队列', 'Move callbacks to a background queue after 5 seconds'],
    'pay500', 'aside', 2, { mode: 'debug', file: 'src/checkout/payment.ts' }),
  seed('duplicateNotice', ['处理重复回调通知', 'Handle duplicate callback notices'],
    ['重复通知直接返回成功，避免网关继续重发', 'Acknowledge duplicate notices so the gateway stops resending'],
    'pay500', 'aside', 2, { mode: 'debug', file: 'src/checkout/idempotency.ts' }),
  seed('amountCheck', ['核对回调金额', 'Verify callback amounts'],
    ['金额和币种都一致时才标记订单已支付', 'Mark an order paid only when amount and currency match'],
    'pay500', 'aside', 2, { mode: 'debug', file: 'src/checkout/payment.ts' }),
  seed('gateway', ['切换支付网关并保留现有订单与退款记录', 'Switch payment gateways while preserving orders and refunds'],
    ['新订单使用新网关，历史订单继续走原网关', 'Use the new gateway for new orders and keep historical orders on the old one'],
    'pay500', 'aside', 3, { mode: 'plan', file: 'src/checkout/gateway.ts' }),
  seed('callbackAlert', ['配置回调异常告警', 'Configure callback alerts'],
    ['五分钟内连续三次异常时通知值班人员', 'Alert the on-call engineer after three errors within five minutes'],
    'pay500', 'aside', 3, { file: 'src/checkout/alerts.ts' }),

  seed('payFix', ['修好重复扣款', 'Fix failing duplicate payment'],
    ['并发回调仍可能绕过检查，需要增加数据库唯一约束', 'Concurrent callbacks can still bypass the check; add a unique database constraint'],
    'idempotency', 'below', 3, { mode: 'debug', status: 'error', file: 'src/checkout/payment.ts' }),
  seed('idemStorage', ['存储幂等键', 'Store idempotency keys'],
    ['幂等键保存七天，覆盖网关的重发周期', 'Keep idempotency keys for seven days to cover gateway retries'],
    'idempotency', 'aside', 1, { file: 'src/checkout/idempotency.ts' }),
  seed('deadLetter', ['实现失败回调队列', 'Implement failed callback queue'],
    ['无法处理的回调进入独立队列，等待人工重放', 'Send unprocessable callbacks to a separate queue for manual replay'],
    'idempotency', 'below', 2, { file: 'src/checkout/callbackQueue.ts' }),
  seed('regression', ['实现支付回归测试', 'Implement payment regression tests'],
    ['已覆盖重复回调、并发回调和金额不一致', 'Cover duplicate callbacks, concurrent callbacks, and mismatched amounts'],
    'payFix', 'below', 3, { file: 'src/checkout/payment.test.ts' }),
  seed('audit', ['核对扣款审计记录', 'Review charge audit records'],
    ['审计记录关联订单、支付事件和退款编号', 'Link audit records to orders, payment events, and refunds'],
    'payFix', 'aside', 1, { mode: 'deeptalk', file: 'src/checkout/audit.ts' }),
  seed('releaseCheck', ['实现发布前检查', 'Implement pre-release checks'],
    ['发布前自动运行支付回归测试', 'Run payment regression tests automatically before release'],
    'regression', 'below', 2, { file: 'src/checkout/release.ts' }),
  seed('testData', ['准备回归测试数据', 'Prepare regression test data'],
    ['测试数据包含成功、失败和重复支付三种订单', 'Test data includes successful, failed, and duplicate payments'],
    'regression', 'aside', 1, { file: 'src/checkout/payment.test.ts' }),

  seed('retry', ['支付重试方案', 'Payment retry plan'],
    ['最多自动重试两次，第三次转为人工处理', 'Retry automatically twice, then hand off to support'],
    'payment', 'aside', 2, { mode: 'plan', file: 'src/checkout/retry.ts' }),
  seed('manualSupport', ['实现人工处理流程', 'Implement manual support flow'],
    ['重试耗尽后创建客服工单并附上订单信息', 'Create a support ticket with order details after retries are exhausted'],
    'retry', 'below', 2, { file: 'src/checkout/support.ts' }),
  seed('payCopy', ['支付失败时用户看见什么', 'What shoppers see when payment fails'],
    ['支付失败后留在结账页，购物车保持不变', 'Stay on checkout after a failed payment and keep the cart'],
    'retry', 'aside', 1, { mode: 'deeptalk', file: 'src/checkout/PaymentError.tsx' }),
  seed('plan', ['定结账改版方案', 'Plan the checkout redesign'],
    ['方案已写好，等待确认后再拆分任务', 'The plan is ready and awaits review before tasks are split'],
    'payment', 'aside', 2, { mode: 'plan', status: 'awaiting_review', file: 'src/checkout/CheckoutPage.tsx' }),
  seed('planTasks', ['拆结账任务', 'Break down checkout tasks'],
    ['已拆成布局、失败提示和埋点三组任务', 'Split the work into layout, failure messages, and tracking'],
    'plan', 'below', 2, { mode: 'plan', file: 'src/checkout/CheckoutPage.tsx' }),
  seed('wallet', ['钱包支付方案', 'Plan wallet payments'],
    ['钱包支付复用现有订单确认流程', 'Wallet payments reuse the existing order confirmation flow'],
    'plan', 'aside', 1, { mode: 'plan', file: 'src/checkout/wallet.ts' }),

  seed('invoice', ['实现发票 PDF', 'Implement invoice PDF'],
    ['支付成功后可在回执页下载发票', 'Invoices can be downloaded from the receipt after payment'],
    'checkout', 'below', 10, { file: 'src/checkout/invoice.ts' }),
  seed('invoiceDownload', ['实现发票下载', 'Implement invoice downloads'],
    ['下载链接仅对订单所属用户开放', 'Download links are available only to the order owner'],
    'invoice', 'below', 3, { file: 'src/checkout/invoiceDownload.ts' }),
  seed('invoiceTax', ['补发票税额字段', 'Add invoice tax fields'],
    ['税额单独列示，并保留原始币种', 'Show tax separately and preserve the original currency'],
    'invoiceDownload', 'below', 2, { file: 'src/checkout/invoiceTax.ts' }),
  seed('invoiceTemplate', ['实现发票模板', 'Implement invoice templates'],
    ['所有发票共用同一套页眉和明细模板', 'All invoices share one header and line-item template'],
    'invoiceDownload', 'below', 2, { file: 'src/checkout/invoiceTemplate.ts' }),
  seed('invoiceLocale', ['实现多语言发票', 'Implement localized invoices'],
    ['发票语言跟随下单时的用户设置', 'Invoice language follows the shopper setting at checkout'],
    'invoiceDownload', 'below', 3, { file: 'src/checkout/invoiceLocale.ts' }),
  seed('invoiceArchive', ['实现发票归档', 'Implement invoice archiving'],
    ['生成后的发票保存到订单归档目录', 'Save generated invoices to the order archive'],
    'invoiceDownload', 'below', 3, { file: 'src/checkout/invoiceArchive.ts' }),
  seed('invoiceEmail', ['实现发票邮件', 'Implement invoice emails'],
    ['用户可以在下载页选择发送发票邮件', 'Shoppers can choose to email the invoice from the download page'],
    'invoiceDownload', 'below', 3, { file: 'src/checkout/invoiceEmail.ts' }),
  seed('receipt', ['回执通知', 'Receipt notifications'],
    ['回执包含订单号、支付金额和订单列表入口', 'Receipts include the order number, amount, and a link to orders'],
    'invoice', 'aside', 2, { file: 'src/checkout/Receipt.tsx' }),
  seed('receiptStyle', ['邮件回执样式', 'Email receipt design'],
    ['邮件回执使用简洁的单列布局', 'Email receipts use a simple single-column layout'],
    'receipt', 'aside', 1, { file: 'src/checkout/ReceiptEmail.tsx' }),
  seed('draftBranch', ['继续完善回执页', 'Continue improving the receipt page'],
    ['等待开始新的讨论', 'Waiting for a new discussion'],
    'receipt', 'below', 3, { empty: true, file: 'src/checkout/Receipt.tsx' }),
  seed('pr', ['开一个 checkout PR', 'Open a checkout pull request'],
    ['PR 已创建，等待评审后再合并', 'The pull request is open and waiting for review before merging'],
    'invoice', 'below', 3, { file: 'src/checkout/release.ts' }),
  seed('prNotes', ['补 checkout PR 说明', 'Write checkout pull request notes'],
    ['PR 说明补充了变更范围和回滚步骤', 'Added the change scope and rollback steps to the pull request'],
    'pr', 'aside', 1, { file: 'src/checkout/release.ts' }),

  seed('auth', ['登录与会话怎么工作', 'How does login session work'],
    ['访问令牌过期后先刷新，刷新失败才返回登录页', 'Refresh expired access tokens and return to login only if refresh fails'],
    undefined, 'below', 2, { mode: 'deeptalk', file: 'src/auth/session.ts' }),
  seed('token', ['刷新 token 路径', 'Refresh token path'],
    ['刷新令牌期间暂停提交支付', 'Pause payment submission while refreshing the token'],
    'auth', 'aside', 1, { mode: 'deeptalk', file: 'src/auth/token.ts' }),
  seed('loginFix', ['登录跳转失败', 'Fix login redirect failure'],
    ['登录后恢复原来的返回地址和结账草稿', 'Restore the return address and checkout draft after login'],
    'auth', 'below', 3, { mode: 'debug', file: 'src/auth/redirect.ts' }),
  seed('loginRedirect', ['修好登录回跳', 'Fix the login callback loop'],
    ['返回地址只消费一次，避免循环跳转', 'Consume the return address once to prevent redirect loops'],
    'loginFix', 'below', 2, { file: 'src/auth/redirect.ts' }),
  seed('loginDraft', ['恢复登录前的结账草稿', 'Restore checkout drafts after login'],
    ['草稿保存在当前浏览器会话中', 'Keep drafts in the current browser session'],
    'loginFix', 'aside', 1, { file: 'src/auth/draft.ts' }),

  seed('invoiceExport', ['实现发票 PDF 导出', 'Implement invoice PDF export'],
    ['导出复用同一份发票模板', 'Export reuses the same invoice template'],
    undefined, 'below', 2, { file: 'src/checkout/invoice.ts' }),
  seed('quiet', ['解释一下旧结账怎么工作', 'Explain how old checkout works'],
    ['旧流程把地址、优惠券和支付放在同一页', 'The old flow put address, coupons, and payment on one page'],
    undefined, 'below', 2, { mode: 'deeptalk', quiet: true, file: 'src/checkout/legacy.ts' }),

  seed('opsRoot', ['实现运营退款队列', 'Implement the ops refund queue'],
    ['退款队列按失败时间排序，最新失败在前', 'Sort the refund queue with the newest failures first'],
    undefined, 'below', 2, { graph: 'ops', file: 'src/ops/refunds.ts' }),
  seed('opsAside', ['退款队列空态', 'Refund queue empty state'],
    ['空态说明退款单会在什么时候出现', 'The empty state explains when refunds will appear'],
    'opsRoot', 'aside', 1, { graph: 'ops', file: 'src/ops/RefundEmpty.tsx' }),
  seed('opsBelow', ['修好退款队列崩溃', 'Fix the refund queue crash'],
    ['空列表不再读取不存在的金额字段', 'Empty lists no longer read a missing amount field'],
    'opsRoot', 'below', 2, { graph: 'ops', mode: 'debug', file: 'src/ops/refunds.ts' }),
  seed('opsRetry', ['修好退款重试', 'Fix the refund retry'],
    ['重试前先清除进行中标记，再重新入队', 'Clear the in-progress flag before requeuing a retry'],
    'opsBelow', 'below', 2, { graph: 'ops', mode: 'debug', file: 'src/ops/refundRetry.ts' }),
  seed('opsAudit', ['记录退款操作', 'Record refund operations'],
    ['每次退款操作都记录操作人和原因', 'Record the operator and reason for every refund action'],
    'opsBelow', 'aside', 1, { graph: 'ops', file: 'src/ops/refundAudit.ts' }),

  seed('docsRoot', ['编写结账值班手册', 'Write the checkout runbook'],
    ['手册覆盖支付失败、重试和回滚', 'The runbook covers payment failures, retries, and rollback'],
    undefined, 'below', 2, { graph: 'docs', file: 'docs/checkout.md' }),
  seed('docsChild', ['结账回滚步骤', 'Checkout rollback steps'],
    ['回滚步骤依次为暂停支付、保留购物车、通知值班', 'Rollback pauses payments, keeps carts, and notifies the on-call engineer'],
    'docsRoot', 'below', 2, { graph: 'docs', file: 'docs/rollback.md' }),
  seed('docsAlert', ['补值班告警步骤', 'Write on-call alert steps'],
    ['连续两次支付失败时立即通知值班人员', 'Notify the on-call engineer after two consecutive payment failures'],
    'docsRoot', 'aside', 1, { graph: 'docs', file: 'docs/alerts.md' }),
]

function rootTurns(locale: Locale): Turn[] {
  const rows: Array<[B, B, ChatSessionMode]> = [
    [['先看一下现在结账页卡在哪。', 'Where does the checkout page stall today?'],
      ['卡在地址校验和支付按钮之间。', 'It stalls between address validation and the pay button.'], 'deeptalk'],
    [['实现结账页主路径，先保证能下单。', 'Implement the main checkout path so orders can be placed.'],
      ['主路径已接通，支付仍走现有回调。', 'The main path works and payment still uses the current callback.'], 'change'],
    [['重新整理结账页的布局和间距。', 'Rework the checkout layout and spacing.'],
      ['可以单独调整布局，保留现有提交流程。', 'The layout can change independently while keeping the submission flow.'], 'change'],
    [['优惠券入口放在摘要下方。', 'Put the coupon field under the summary.'],
      ['已移到摘要下方，不再挡住支付按钮。', 'Moved under the summary so it no longer covers Pay.'], 'change'],
    [['地址不完整时禁用支付按钮。', 'Disable Pay until the address is complete.'],
      ['校验失败会指出缺少的字段。', 'Validation now names the missing fields.'], 'change'],
    [['检查一下结账页的加载速度。', 'Check how quickly the checkout page loads.'],
      ['支付组件和地址查询占用了大部分加载时间。', 'Payment components and address lookup take most of the loading time.'], 'deeptalk'],
    [['把运费算进右侧摘要。', 'Include shipping in the right-hand summary.'],
      ['运费已并入合计。', 'Shipping is now included in the total.'], 'change'],
    [['接下来实现支付与订单。', 'Next, implement payments and orders.'],
      ['支付与订单将作为独立的核心阶段。', 'Payments and orders will be a separate core stage.'], 'change'],
    [['下单成功后跳到回执页。', 'Open the receipt after a successful order.'],
      ['成功后进入回执页并清空购物车。', 'Success opens the receipt and clears the cart.'], 'change'],
    [['结账完成后提供发票下载。', 'Provide invoice downloads after checkout.'],
      ['发票和回执可以在下一个核心阶段完成。', 'Invoices and receipts can be completed in the next core stage.'], 'change'],
    [['检查库存不足时的提示。', 'Check the out-of-stock message.'],
      ['库存不足会停留在结账页并标出商品。', 'Out-of-stock items remain on checkout and are marked.'], 'debug'],
    [['继续推进结账流程的联调。', 'Continue integrating the checkout flow.'],
      ['', ''], 'change'],
  ]
  const i = locale === 'zh' ? 0 : 1
  return rows.map(([user, assistant, mode]) => ({
    user: user[i],
    ...(assistant[i] ? { assistant: assistant[i] } : {}),
    mode,
  }))
}

function buildForest(locale: Locale, projectId: string, nowMs: number): ChatSessionRecord[] {
  const i = locale === 'zh' ? 0 : 1
  const zh = locale === 'zh'
  const byKey = new Map<SessionKey, ChatSessionRecord>()
  const depths = new Map<SessionKey, number>()
  const parents = new Set(SEEDS.flatMap((item) => item.parent ? [item.parent] : []))

  for (const item of SEEDS) {
    const parent = item.parent ? byKey.get(item.parent) : undefined
    if (item.parent && !parent) throw new Error(`Missing sample parent for ${item.key}`)
    const depth = item.parent ? (depths.get(item.parent) ?? 0) + 1 : 0
    depths.set(item.key, depth)
    const title = item.title[i]
    const result = item.result[i]
    const mode = item.mode ?? 'change'
    const children = SEEDS.filter((child) => child.parent === item.key)

    let turns: Turn[]
    if (item.empty) {
      turns = []
    } else if (item.key === 'checkout') {
      turns = rootTurns(locale)
    } else if (item.quiet) {
      turns = [{
        user: zh ? '解释一下旧结账怎么工作？' : 'Explain how the old checkout works?',
        assistant: result,
        mode,
      }]
    } else if (item.key === 'invoiceExport') {
      turns = [
        {
          user: zh ? '实现发票 PDF 导出，字段跟下载一致。' : 'Implement invoice PDF export with the same fields as download.',
          assistant: result,
          mode,
        },
      ]
    } else {
      turns = [
        {
          user: zh
            ? (mode === 'debug' ? `排查问题：${title}` : mode === 'plan' ? `先讨论${title}` : `${title}，先看当前情况。`)
            : (mode === 'debug' ? `Investigate: ${title}` : mode === 'plan' ? `Discuss: ${title}` : `${title}: review the current state.`),
          assistant: parent
            ? (zh
                ? `沿用「${parent.head.title}」的上下文，这一分支负责${title}。`
                : `Using context from "${parent.head.title}", this branch handles ${title}.`)
            : (zh ? `这一主题负责${title}。` : `This topic covers ${title}.`),
          mode,
        },
        {
          user: zh
            ? (mode === 'debug'
                ? '找到原因了吗？应该怎么处理？'
                : mode === 'plan'
                  ? '推荐采用哪种方案？'
                  : mode === 'deeptalk'
                    ? '这里应该遵循什么规则？'
                    : `完成后需要满足什么条件？`)
            : (mode === 'debug'
                ? 'What is the cause, and how should we handle it?'
                : mode === 'plan'
                  ? 'Which approach do you recommend?'
                  : mode === 'deeptalk'
                    ? 'What rules apply here?'
                    : 'What should the completed work satisfy?'),
          assistant: result,
          mode,
        },
      ]
      if (parents.has(item.key)) {
        const next = children.map((child) => child.title[i])
        turns.push({
          user: zh
            ? `继续拆分：${children.slice(0, 2).map((child) => child.title[i]).join('、')}`
            : `Next: ${children.slice(0, 2).map((child) => child.title[i]).join(', ')}`,
          assistant: zh
            ? `可以继续处理：${next.slice(0, 4).join('、')}。`
            : `Next steps: ${next.slice(0, 4).join(', ')}.`,
          mode,
        })
      }
      if (item.status === 'running') {
        turns[turns.length - 1] = {
          user: zh ? '继续检查剩余的同步问题。' : 'Continue checking the remaining synchronization issues.',
          mode,
        }
      }
    }

    // Each depth occupies a later time window, so every branch starts after its source turn.
    const startHours = item.quiet ? 24 * 5 : 16 - depth * 2
    const messages = turns.flatMap((turn, index) => {
      const userTime = isoHoursAgo(startHours - index * 0.12, nowMs)
      const result: ChatMessage[] = [
        msg(`${item.key}_u${index + 1}`, 'user', turn.user, userTime, turn.mode ?? 'change'),
      ]
      if (turn.assistant) {
        result.push(msg(
          `${item.key}_a${index + 1}`,
          'assistant',
          turn.assistant,
          isoHoursAgo(startHours - index * 0.12 - 0.04, nowMs),
        ))
      }
      return result
    })
    const createdAt = isoHoursAgo(startHours + 0.05, nowMs)
    const lastUpdatedAt = messages.at(-1)?.timestamp ?? createdAt

    let forkMessageId: string | undefined
    let inheritedDigest: SessionContextDigest | undefined
    if (parent && item.parent) {
      const parentUsers = parent.messages.filter((message) => message.role === 'user')
      const anchorIndex = Math.min(Math.max(1, item.at ?? 1), parentUsers.length) - 1
      const anchor = parentUsers[anchorIndex]
      if (!anchor) throw new Error(`Missing sample fork message for ${item.key}`)
      forkMessageId = anchor.id
      const anchorPosition = parent.messages.findIndex((message) => message.id === anchor.id)
      const reply = parent.messages[anchorPosition + 1]
      const through = reply?.role === 'assistant' ? reply : anchor
      const parentSeed = SEEDS.find((candidate) => candidate.key === item.parent)!
      const decisions = [
        ...(parent.inheritedDigest?.decisions.slice(-1) ?? []),
        through.content,
      ].filter((value, index, all) => value.trim() && all.indexOf(value) === index).slice(-3)
      inheritedDigest = digest(
        parent.head.title,
        through.id,
        through.timestamp,
        {
          decisions: decisions.map((value) => value.slice(0, 240)),
          openQuestions: [zh ? `如何完成：${title}` : `How to complete: ${title}`],
          refs: parentSeed.file ? [parentSeed.file] : [],
        },
      )
    }

    const last = messages.at(-1)
    const contextDigest = last && !item.quiet
      ? digest(title, last.id, last.timestamp, {
          decisions: [result],
          openQuestions: item.status === 'error' || item.status === 'awaiting_review'
            ? [zh ? '等待确认下一步处理方式' : 'Waiting for confirmation on the next step']
            : [],
          refs: item.file ? [item.file] : [],
        })
      : undefined

    const record = topicRecord({
      id: SAMPLE_SESSION[item.key],
      title,
      graphId: SAMPLE_GRAPH[item.graph ?? 'checkout'],
      responsibility: title,
      messages,
      chatMode: mode,
      status: item.status ?? 'idle',
      ...(parent ? { parentSessionId: parent.head.id } : {}),
      ...(forkMessageId ? { forkMessageId } : {}),
      ...(parent ? { forkLayout: item.dir ?? 'below' } : {}),
      ...(parent && item.dir === 'aside' ? { forkAnchorOffsetY: 48 + ((item.at ?? 1) - 1) * 22 } : {}),
      createdAt,
      lastUpdatedAt,
      ...(contextDigest ? { contextDigest } : {}),
      ...(inheritedDigest ? { inheritedDigest } : {}),
      ...(item.key === 'plan'
        ? {
            snapshot: {
              pendingPlan: pendingCheckoutPlan(projectId, locale, lastUpdatedAt),
              planConfirmed: false,
              hasPendingPlan: true,
              flowStatus: 'awaiting_review' as const,
            },
          }
        : {}),
    })
    byKey.set(item.key, record)
  }

  const records = [...byKey.values()]
  const misc: Array<[SessionKey, string, string, number]> = [
    ['miscHi', zh ? '你好' : 'Hello', zh ? '你好' : 'hello', 0.4],
    ['miscTest', zh ? '测试' : 'Test', zh ? '测试' : 'test', 0.6],
    ['miscPing', 'ping', 'ping', 0.8],
    ['miscThanks', zh ? '谢谢' : 'Thanks', zh ? '谢谢' : 'thanks', 1.1],
    ['miscShort', zh ? '在吗' : 'You there', zh ? '在吗' : 'hey', 2.4],
    ['miscQuiet', zh ? '早上好' : 'Good morning', zh ? '早上好' : 'ok', 24 * 6],
  ]
  for (const [key, title, content, hours] of misc) {
    records.push(miscRecord({ id: SAMPLE_SESSION[key], title, content, lastUpdatedAt: isoHoursAgo(hours, nowMs) }))
  }
  return records
}

function subtree(id: string, includeSelf: boolean): string[] {
  const key = (Object.keys(SAMPLE_SESSION) as SessionKey[]).find((k) => SAMPLE_SESSION[k] === id)
  if (!key) return []
  const out: string[] = includeSelf ? [id] : []
  for (const item of SEEDS) {
    if (item.parent === key) out.push(...subtree(SAMPLE_SESSION[item.key], true))
  }
  return out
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
    workspaceSeq: 4,
    workspaces: [
      {
        id: SAMPLE_WORKSPACE.auth,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '登录与会话' : 'Login and session',
        colorKey: 'sky',
        memberSessionIds: subtree(SAMPLE_SESSION.token, true).concat(SAMPLE_SESSION.auth),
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
        memberSessionIds: subtree(SAMPLE_SESSION.loginFix, true),
        source: 'manual',
        locked: false,
        responsibility: locale === 'zh' ? '登录失败与回跳' : 'Login failure and callback',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SAMPLE_WORKSPACE.ui,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '界面与性能' : 'Interface and performance',
        colorKey: 'sky',
        memberSessionIds: subtree(SAMPLE_SESSION.layout, true).concat(subtree(SAMPLE_SESSION.performance, true)),
        source: 'manual',
        locked: false,
        responsibility: locale === 'zh' ? '结账界面、移动端与加载性能' : 'Checkout interface, mobile, and loading performance',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: SAMPLE_WORKSPACE.pay,
        graphId: SAMPLE_GRAPH.checkout,
        title: locale === 'zh' ? '支付' : 'Payment',
        colorKey: 'sand',
        memberSessionIds: subtree(SAMPLE_SESSION.payment, true).concat(subtree(SAMPLE_SESSION.invoice, true), SAMPLE_SESSION.invoiceExport),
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
        memberSessionIds: subtree(SAMPLE_SESSION.opsRoot, true),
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
      initialNestedFocusId: null,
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
  const initialNestedFocusId =
    scenario === 'overview' || scenario === 'workspace' || scenario === 'hygiene'
      ? null
      : scenario === 'live'
        ? SAMPLE_SESSION.payment
        : SAMPLE_SESSION.checkout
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
    initialNestedFocusId,
    focusGraphId: SAMPLE_GRAPH.checkout,
    focusWorkspaceId,
    tidyPlan: hygiene.tidyPlan,
    sweepPlan: hygiene.sweepPlan,
  }
}
