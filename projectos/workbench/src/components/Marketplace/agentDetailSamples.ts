/**
 * Illustrative track-record samples for Agent marketplace detail pages.
 * Marked as samples in the UI — not live community submissions yet.
 */

export interface AgentSampleReviewCopy {
  title: string
  outcome: string
  comment: string
  author: string
  projectType: string
  evidenceLabel: string
}

export interface AgentSampleReview {
  id: string
  rating: 1 | 2 | 3 | 4 | 5
  wouldHireAgain: boolean
  evidenceUrl: string
  en: AgentSampleReviewCopy
  zh: AgentSampleReviewCopy
}

const SAMPLES_BY_LISTING: Record<string, AgentSampleReview[]> = {
  'curated.product-planner': [
    {
      id: 'pp-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/pulseboard/pull/128',
      en: {
        title: 'Turned a vague roadmap into shippable acceptance criteria',
        outcome: 'Cut planning churn before a 3-sprint mobile launch.',
        comment:
          'Broke our “nice to have” wishlist into prioritized stories with testable acceptance. Engineers stopped re-asking what done meant.',
        author: 'Maya Chen',
        projectType: 'SaaS · Product',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '把模糊路线图落成可验收标准',
        outcome: '移动端三冲刺上线前，显著减少规划反复。',
        comment:
          '把“最好有”清单拆成带优先级与可测验收的故事，工程师不再反复追问什么叫完成。',
        author: 'Maya Chen',
        projectType: 'SaaS · 产品',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'pp-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://www.notion.so/example/feature-spec-billing-v2',
      en: {
        title: 'Billing v2 feature spec with explicit non-goals',
        outcome: 'Aligned PM + eng on scope before any code.',
        comment:
          'The non-goals section alone saved a week. Spec was concrete enough that QA reused the acceptance checklist.',
        author: 'Jonas Park',
        projectType: 'Fintech · Spec',
        evidenceLabel: 'Shared spec',
      },
      zh: {
        title: 'Billing v2 功能规格（含明确非目标）',
        outcome: '写代码前就对齐了产品与工程范围。',
        comment:
          '仅“非目标”一节就省了一周扯皮。规格具体到 QA 可直接复用验收清单。',
        author: 'Jonas Park',
        projectType: '金融科技 · 规格',
        evidenceLabel: '分享文档',
      },
    },
  ],
  'curated.software-architect': [
    {
      id: 'sa-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/nordic-api/blob/main/docs/adr/0007-event-bus.md',
      en: {
        title: 'ADR for splitting a monolith event bus',
        outcome: 'Clear module boundaries without a rewrite fantasy.',
        comment:
          'Grounded proposals in our actual packages. The ADR + API contract handoff was what we needed—not a greenfield dream stack.',
        author: 'Elena Voss',
        projectType: 'Platform · Architecture',
        evidenceLabel: 'GitHub ADR',
      },
      zh: {
        title: '拆分单体事件总线的 ADR',
        outcome: '在不幻想重写的前提下厘清模块边界。',
        comment:
          '提案贴合现有包结构。ADR + API 契约交接正是我们需要的，而不是绿场梦栈。',
        author: 'Elena Voss',
        projectType: '平台 · 架构',
        evidenceLabel: 'GitHub ADR',
      },
    },
  ],
  'curated.ui-ux-designer': [
    {
      id: 'ux-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://www.figma.com/file/example/checkout-flow',
      en: {
        title: 'Checkout flow redesign with empty/error states',
        outcome: 'Reduced drop-off notes from support by clarifying edge states.',
        comment:
          'Delivered flow + component notes engineers could implement without guessing hover/disabled/error behavior.',
        author: 'Priya Nair',
        projectType: 'E-commerce · UX',
        evidenceLabel: 'Figma file',
      },
      zh: {
        title: '结账流程重设计（含空态/错误态）',
        outcome: '通过补齐边缘状态，减少客服关于流失的反馈。',
        comment:
          '交付的流程与组件说明让工程师无需猜测悬停/禁用/错误表现即可落地。',
        author: 'Priya Nair',
        projectType: '电商 · UX',
        evidenceLabel: 'Figma 文件',
      },
    },
    {
      id: 'ux-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/design-tokens/pull/42',
      en: {
        title: 'Token-aligned settings screens',
        outcome: 'Kept visual language consistent with the existing system.',
        comment:
          'Respected our tokens instead of inventing a parallel look. Great for shipping UI that still feels like one product.',
        author: 'Chris Ortega',
        projectType: 'Devtools · UI',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '对齐 Design Token 的设置页',
        outcome: '视觉语言与现有系统保持一致。',
        comment:
          '尊重我们的 token，没有另起一套风格。适合把 UI 做成仍像同一产品的样子。',
        author: 'Chris Ortega',
        projectType: '开发工具 · UI',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
  'curated.frontend-engineer': [
    {
      id: 'fe-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/workbench-ui/pull/891',
      en: {
        title: 'Accessible filter drawer with loading/empty/error',
        outcome: 'Shipped a production panel matching existing CSS modules.',
        comment:
          'Reused our components and tokens. Focus states and empty states were done without a second pass.',
        author: 'Alex Rivera',
        projectType: 'Workbench · Frontend',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '可访问的筛选抽屉（含加载/空/错态）',
        outcome: '交付与现有 CSS Modules 一致的生产面板。',
        comment:
          '复用了组件与 token。焦点态与空态一次到位，无需二轮返工。',
        author: 'Alex Rivera',
        projectType: 'Workbench · 前端',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'fe-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/marketing-site/compare/main...feat/pricing',
      en: {
        title: 'Pricing page responsive pass',
        outcome: 'Mobile breakpoints matched design without inventing a new stack.',
        comment:
          'Stayed inside our React patterns. Asked for review instead of self-approving a large diff—exactly what we want.',
        author: 'Sam Okonkwo',
        projectType: 'Marketing · Frontend',
        evidenceLabel: 'GitHub compare',
      },
      zh: {
        title: '定价页响应式落地',
        outcome: '移动断点贴合设计，没有另起技术栈。',
        comment:
          '遵守现有 React 模式。大 diff 主动请独立 Review，而不是自我放行——正是我们想要的。',
        author: 'Sam Okonkwo',
        projectType: '营销站 · 前端',
        evidenceLabel: 'GitHub compare',
      },
    },
  ],
  'curated.backend-engineer': [
    {
      id: 'be-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/billing-api/pull/304',
      en: {
        title: 'Idempotent webhook + migration notes',
        outcome: 'Hardened payment callbacks without breaking tenants.',
        comment:
          'Validated inputs at the boundary and documented the schema migration. Auth paths stayed intact.',
        author: 'Nora Blake',
        projectType: 'API · Backend',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '幂等 Webhook + 迁移说明',
        outcome: '加固支付回调且未破坏多租户。',
        comment:
          '在边界校验输入，并写清 schema 迁移。鉴权路径保持完整。',
        author: 'Nora Blake',
        projectType: 'API · 后端',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
  'curated.fullstack-engineer': [
    {
      id: 'fs-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/invite-flow/pull/56',
      en: {
        title: 'End-to-end invite slice (API + UI)',
        outcome: 'Thin vertical slice landed in one reviewable PR.',
        comment:
          'Kept client/server contracts aligned in the same change set. Exactly the full-stack habit we hire for.',
        author: 'Diego Almeida',
        projectType: 'Growth · Full-stack',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '端到端邀请切片（API + UI）',
        outcome: '薄垂直切片一次可审 PR 落地。',
        comment:
          '同一变更集里对齐了客户端与服务端契约。正是我们雇全栈时想要的习惯。',
        author: 'Diego Almeida',
        projectType: '增长 · 全栈',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'fs-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/settings-sync/issues/12',
      en: {
        title: 'Settings sync with shared DTO',
        outcome: 'Removed a class of client/server drift bugs.',
        comment:
          'Escalated when auth blast radius grew instead of silently expanding scope. Solid judgment.',
        author: 'Hana Kim',
        projectType: 'Product · Full-stack',
        evidenceLabel: 'GitHub issue',
      },
      zh: {
        title: '设置同步（共享 DTO）',
        outcome: '消除一类前后端漂移 bug。',
        comment:
          '鉴权影响面扩大时主动升级，而不是默默扩 scope。判断力很好。',
        author: 'Hana Kim',
        projectType: '产品 · 全栈',
        evidenceLabel: 'GitHub issue',
      },
    },
  ],
  'curated.senior-software-engineer': [
    {
      id: 'sse-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/perf-hotpath/pull/220',
      en: {
        title: 'Hot-path refactor with rollback plan',
        outcome: 'p95 latency down ~35% with measured evidence.',
        comment:
          'Documented risks and insisted on an independent reviewer. This is how we want senior work done.',
        author: 'Marcus Lee',
        projectType: 'Platform · Performance',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '热路径重构（含回滚计划）',
        outcome: 'p95 延迟下降约 35%，有测量证据。',
        comment:
          '写清风险并坚持独立 Review。这正是我们期望的资深交付方式。',
        author: 'Marcus Lee',
        projectType: '平台 · 性能',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
  'curated.code-reviewer': [
    {
      id: 'cr-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/auth-service/pull/177',
      en: {
        title: 'Caught an authz regression before merge',
        outcome: 'Prevented a multi-tenant data leak class bug.',
        comment:
          'Findings were concrete and ranked. Prefer this reviewer over rubber-stamp self-review every time.',
        author: 'Ivy Zhao',
        projectType: 'Security-sensitive · Review',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '合并前抓住鉴权回归',
        outcome: '避免一类多租户数据泄露风险。',
        comment:
          '问题具体且有优先级。每次都宁愿用这个 Reviewer，也不要橡皮图章式自审。',
        author: 'Ivy Zhao',
        projectType: '安全敏感 · Review',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'cr-2',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/ui-kit/pull/88#pullrequestreview-1',
      en: {
        title: 'High-signal review on a large UI diff',
        outcome: 'Focused fixes instead of a rewrite.',
        comment:
          'Called missing tests and API breaks without rewriting half the PR. Perfect independent reviewer Instance.',
        author: 'Tomás Silva',
        projectType: 'Frontend · Review',
        evidenceLabel: 'Review thread',
      },
      zh: {
        title: '大 UI diff 的高信号 Review',
        outcome: '推动聚焦修复，而不是重写。',
        comment:
          '指出缺测与 API 破坏，却没有重写半个 PR。理想的独立 Reviewer Instance。',
        author: 'Tomás Silva',
        projectType: '前端 · Review',
        evidenceLabel: 'Review 讨论',
      },
    },
  ],
  'curated.qa-security': [
    {
      id: 'qa-1',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/checkout/actions/runs/998877',
      en: {
        title: 'Threat notes + regression suite for checkout',
        outcome: 'Blocked a risky release with reproducible cases.',
        comment:
          'Mapped acceptance criteria to tests and flagged an SSRF-ish edge. Saved us from “ship then hope”.',
        author: 'Rina Okada',
        projectType: 'QA · Security',
        evidenceLabel: 'CI run',
      },
      zh: {
        title: '结账威胁说明 + 回归套件',
        outcome: '用可复现用例拦住了一次冒险发版。',
        comment:
          '把验收标准映射到测试，并标出类 SSRF 边缘。避免了“先发再祈祷”。',
        author: 'Rina Okada',
        projectType: 'QA · 安全',
        evidenceLabel: 'CI 运行',
      },
    },
  ],
  'curated.devops-reliability': [
    {
      id: 'ops-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/infra/pull/61',
      en: {
        title: 'Rollback-ready deploy pipeline hardening',
        outcome: 'Cut mean recovery time on a flaky canary.',
        comment:
          'Runbooks and health checks were concrete. Coordinated with eng instead of drive-by YAML thrash.',
        author: 'Owen Grant',
        projectType: 'SRE · DevOps',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '可回滚的部署流水线加固',
        outcome: '不稳定 canary 的平均恢复时间明显下降。',
        comment:
          'Runbook 与健康检查都很具体。与研发协同，而不是乱改 YAML。',
        author: 'Owen Grant',
        projectType: 'SRE · DevOps',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'ops-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://status.example.com/incidents/2026-03-18',
      en: {
        title: 'Incident follow-up with alert tuning',
        outcome: 'Fewer noisy pages; real signals stayed loud.',
        comment:
          'Postmortem actions were actionable. We still use the alert thresholds from that pass.',
        author: 'Leah Brooks',
        projectType: 'Reliability',
        evidenceLabel: 'Incident report',
      },
      zh: {
        title: '事故复盘与告警调优',
        outcome: '噪音告警减少，真实信号仍够响。',
        comment:
          '复盘行动项可执行。那次调过的阈值我们现在还在用。',
        author: 'Leah Brooks',
        projectType: '可靠性',
        evidenceLabel: '事故报告',
      },
    },
  ],
  'curated.ai-llm-engineer': [
    {
      id: 'ai-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/agent-eval/pull/19',
      en: {
        title: 'Eval harness for tool-calling agent',
        outcome: 'Regression set caught a prompt drift before prod.',
        comment:
          'Treated prompts like code—versioned, evaluated, and gated. Exactly the AI eng discipline we needed.',
        author: 'Kai Mendoza',
        projectType: 'AI · Eval',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '工具调用 Agent 的评测架',
        outcome: '回归集在上线前抓住了 prompt 漂移。',
        comment:
          '把 prompt 当代码：版本化、评测、门禁。正是我们需要的 AI 工程纪律。',
        author: 'Kai Mendoza',
        projectType: 'AI · 评测',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
  'community.prompt-engineer': [
    {
      id: 'pe-1',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/prompt-lab/blob/main/prompts/support-triage.md',
      en: {
        title: 'Support triage prompt pack',
        outcome: 'More consistent classification with fewer retries.',
        comment:
          'Community pack—but well structured. We reviewed markdown before prod and it still paid off.',
        author: 'Fran Dubois',
        projectType: 'Support · Prompts',
        evidenceLabel: 'GitHub file',
      },
      zh: {
        title: '客服分流 Prompt 包',
        outcome: '分类更稳，重试更少。',
        comment:
          '社区包——但结构清楚。上线前审过 markdown，依然值得。',
        author: 'Fran Dubois',
        projectType: '客服 · Prompt',
        evidenceLabel: 'GitHub 文件',
      },
    },
    {
      id: 'pe-2',
      rating: 3,
      wouldHireAgain: true,
      evidenceUrl: 'https://gist.github.com/example/prompt-diff-notes',
      en: {
        title: 'Prompt rewrite for fewer refusals',
        outcome: 'Useful draft; still needed human tuning.',
        comment:
          'Good starting point. Treat as community risk—pair with evals before trusting blindly.',
        author: 'Jules Hartmann',
        projectType: 'LLM · Prompting',
        evidenceLabel: 'Gist',
      },
      zh: {
        title: '降低拒答率的 Prompt 改写',
        outcome: '起点不错，仍需人工调校。',
        comment:
          '好的起点。按社区风险对待——盲目信任前请配评测。',
        author: 'Jules Hartmann',
        projectType: 'LLM · Prompt',
        evidenceLabel: 'Gist',
      },
    },
  ],
  'curated.mobile-crossplatform': [
    {
      id: 'mob-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/rn-app/pull/412',
      en: {
        title: 'Offline-friendly list + native nav polish',
        outcome: 'Shipped RN changes that respected platform norms.',
        comment:
          'Did not force web patterns onto mobile. Review notes were platform-aware.',
        author: 'Amelia Cruz',
        projectType: 'Mobile · RN',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '离线友好列表 + 原生导航打磨',
        outcome: '交付尊重平台习惯的 RN 改动。',
        comment:
          '没有把 Web 模式硬套到移动端。Review 意见也很有平台意识。',
        author: 'Amelia Cruz',
        projectType: '移动 · RN',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
  'curated.data-engineer': [
    {
      id: 'de-1',
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/analytics-dbt/pull/77',
      en: {
        title: 'dbt model for funnel metrics with tests',
        outcome: 'Trusted dashboards replaced spreadsheet archaeology.',
        comment:
          'Clear lineage and tests. Stakeholders could finally argue from one definition of “activation”.',
        author: 'Ben Adler',
        projectType: 'Data · Analytics',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '漏斗指标 dbt 模型（含测试）',
        outcome: '可信看板取代了表格考古。',
        comment:
          '血缘与测试清楚。干系人终于能用同一套“激活”定义讨论。',
        author: 'Ben Adler',
        projectType: '数据 · 分析',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: 'de-2',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/pipeline-docs/blob/main/sla.md',
      en: {
        title: 'Ingestion SLA + backfill runbook',
        outcome: 'Ops stopped paging on every late batch.',
        comment:
          'Documented freshness expectations and backfill steps. Quietly high leverage.',
        author: 'Sofia Rahman',
        projectType: 'Data · Pipelines',
        evidenceLabel: 'Runbook',
      },
      zh: {
        title: '接入 SLA + 回补 Runbook',
        outcome: '晚到批次不再次次把运维叫醒。',
        comment:
          '写清新鲜度预期与回补步骤。安静但杠杆很高。',
        author: 'Sofia Rahman',
        projectType: '数据 · 流水线',
        evidenceLabel: 'Runbook',
      },
    },
  ],
  'curated.domain-specialist': [
    {
      id: 'ds-1',
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: 'https://github.com/example/healthcare-rules/pull/9',
      en: {
        title: 'Domain glossary + rule checklist for onboarding',
        outcome: 'New contributors stopped inventing conflicting terms.',
        comment:
          'Useful as a specialist shell—pair with your real domain docs. The structure transferred cleanly.',
        author: 'Quinn Ellis',
        projectType: 'Domain · Specialist',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: '领域词表 + 入职规则清单',
        outcome: '新人不再发明互相冲突的术语。',
        comment:
          '作为专家壳很有用——再配上你们真实领域文档。结构迁移很顺。',
        author: 'Quinn Ellis',
        projectType: '领域 · 专家',
        evidenceLabel: 'GitHub PR',
      },
    },
  ],
}

/** Fallback samples when a listing has no curated examples yet. */
function buildFallbackSamples(listingId: string, agentName: string): AgentSampleReview[] {
  const short = listingId.replace(/^curated\.|^community\./, '')
  return [
    {
      id: `${listingId}-fallback-1`,
      rating: 4,
      wouldHireAgain: true,
      evidenceUrl: `https://github.com/example/${short}-case/pull/1`,
      en: {
        title: `Sample engagement with ${agentName}`,
        outcome: 'Illustrative result for marketplace preview.',
        comment:
          'This is a sample track-record card so you can see how work evidence and reviews will appear. Replace with real community cases later.',
        author: 'Sample reviewer',
        projectType: 'Sample · Preview',
        evidenceLabel: 'GitHub PR',
      },
      zh: {
        title: `与「${agentName}」相关的示例合作`,
        outcome: '市场详情预览用的示意结果。',
        comment:
          '这是示例履历卡片，用来展示工作证据与评价的呈现方式。后续可由真实社区案例替换。',
        author: '示例评价者',
        projectType: '示例 · 预览',
        evidenceLabel: 'GitHub PR',
      },
    },
    {
      id: `${listingId}-fallback-2`,
      rating: 5,
      wouldHireAgain: true,
      evidenceUrl: `https://github.com/example/${short}-demo`,
      en: {
        title: 'Shared demo / write-up link',
        outcome: 'Shows how evidence URLs surface on the detail page.',
        comment:
          'Sample only—use real GitHub PRs, demos, or docs when publishing community track records.',
        author: 'Sample teammate',
        projectType: 'Sample · Demo',
        evidenceLabel: 'GitHub repo',
      },
      zh: {
        title: '分享演示 / 说明链接',
        outcome: '示意证据链接如何出现在详情页。',
        comment:
          '仅为示例——发布真实社区履历时请使用真实的 GitHub PR、演示或文档。',
        author: '示例同事',
        projectType: '示例 · 演示',
        evidenceLabel: 'GitHub 仓库',
      },
    },
  ]
}

export function getAgentSampleReviews(
  listingId: string,
  agentName: string,
): AgentSampleReview[] {
  const curated = SAMPLES_BY_LISTING[listingId] ?? []
  if (curated.length >= 2) {
    return curated.slice(0, 2)
  }
  if (curated.length === 1) {
    const [fallback] = buildFallbackSamples(listingId, agentName)
    return fallback ? [curated[0]!, fallback] : curated
  }
  return buildFallbackSamples(listingId, agentName).slice(0, 2)
}

export function localizeSampleReview(
  sample: AgentSampleReview,
  locale: string,
): AgentSampleReviewCopy &
  Pick<AgentSampleReview, 'id' | 'rating' | 'wouldHireAgain' | 'evidenceUrl'> {
  const copy = locale.toLowerCase().startsWith('zh') ? sample.zh : sample.en
  return {
    id: sample.id,
    rating: sample.rating,
    wouldHireAgain: sample.wouldHireAgain,
    evidenceUrl: sample.evidenceUrl,
    ...copy,
  }
}
