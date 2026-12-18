import type {
  BoardCard,
  BoardCardPriority,
  BoardDigestCandidate,
  BoardDigestProposal,
  BoardDigestScheduleConfig,
  BoardInsightCategory,
  BoardSignal,
  ChatDigestMessageInput,
  ChatDigestThreadInput,
  ProposalApprovalPolicy,
  TeamBoardDigestRunSummary,
  TeamBoardDocument,
  ThreadDigestCursor,
} from "../../contracts/team-board.js";
import {
  BOARD_INSIGHT_CATEGORIES,
  defaultBoardDigestSchedule,
} from "../../contracts/team-board.js";
import { currentLocalDateKey } from "./digest.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MESSAGE_LENGTH = 8;

const NOISE_PATTERNS: readonly RegExp[] = [
  /^(hi|hello|hey|yo|ok|okay|k|kk|thx|thanks|ty|np|lol|haha|nice|cool|sure|yep|yeah|nope|good morning|morning|gn|bye|done|sounds good|got it)[!.?,\s]*$/i,
  /^(你好|嗨|哈喽|早|早安|晚安|好的|好滴|好哒|收到|谢谢|感谢|辛苦了|哈哈+|嗯+|哦+|行|可以|没问题|ok|好的呀|知道了|拜拜|再见|赞|666|👍|👌|🙏)+[！!。.?？，,\s]*$/i,
];

const CATEGORY_RULES: ReadonlyArray<{
  category: BoardInsightCategory;
  priority?: BoardCardPriority;
  patterns: readonly RegExp[];
}> = [
  {
    category: "blocker",
    priority: "high",
    patterns: [
      /\b(block(ed|er|ing)?|stuck|waiting on|depend(s|ing|ency) on|cannot proceed)\b/i,
      /(卡住|卡在|阻塞|堵塞|依赖|等.*给出|没法继续|推进不了|受阻)/,
    ],
  },
  {
    category: "bug",
    priority: "high",
    patterns: [
      /\b(bug|broken|crash(es|ed|ing)?|error|fail(s|ed|ing|ure)?|regression|flicker|freeze|leak|500|404|exception|glitch)\b/i,
      /(bug|报错|崩溃|白屏|卡死|异常|失败|丢失|失效|不生效|坏了|回归|闪退|缺陷|问题)/i,
    ],
  },
  {
    category: "risk",
    priority: "medium",
    patterns: [
      /\b(risk|tech debt|debt|quota|limit|overflow|security|vuln|fragile|careful|might break|performance bottleneck)\b/i,
      /(风险|技术债|隐患|安全|上限|配额|超限|丢数据|性能瓶颈|脆弱|可能出问题|兼容)/,
    ],
  },
  {
    category: "architecture",
    priority: "medium",
    patterns: [
      /\b(schema|contract|api|endpoint|migration|refactor|architecture|protocol|payload|cookie|token|database|storage|ipc|interface|shape)\b/i,
      /(架构|契约|接口|字段|协议|重构|迁移|数据结构|表结构|持久化|存储|schema|api|ipc)/i,
    ],
  },
  {
    category: "decision",
    priority: "medium",
    patterns: [
      /\b(decided|agreed|let'?s go with|we will use|confirmed|finalize|finalised|ship without|won'?t do|drop the old)\b/i,
      /(那就定|决定|拍板|达成共识|确认用|采用方案|先不做|不引入|删掉旧|定下来|同意这个方案)/,
    ],
  },
  {
    category: "direction",
    priority: "medium",
    patterns: [
      /\b(direction|priority|prioritize|focus|roadmap|milestone|quarter|this week|next sprint|strategy|shift to|defer|postpone)\b/i,
      /(方向|优先级|重点|路线图|规划|这周先|下周|下个迭代|往后放|延期|转向|聚焦|先打通|战略)/,
    ],
  },
  {
    category: "feature",
    priority: "medium",
    patterns: [
      /\b(feature|support|add a|should have|would be nice|ability to|integrate|export|filter|search|kanban|board|implement|build)\b/i,
      /(功能|需求|支持|新增|加上|实现|集成|导出|筛选|搜索|看板|应该有|如果能|希望可以|一键)/,
    ],
  },
  {
    category: "question",
    priority: "low",
    patterns: [
      /\b(should we|how should|which one|what do you think|open question|tbd|unsure|need to clarify)\b/i,
      /(还是|要不要|怎么定|待确认|不确定|需要澄清|明天定|哪个方案|怎么处理)/,
    ],
  },
];

const HIGH_PRIORITY_PATTERNS: readonly RegExp[] = [
  /\b(urgent|asap|p0|p1|critical|immediately|blocker|must|production|prod)\b/i,
  /(紧急|尽快|马上|立刻|P0|P1|严重|线上|生产|必须|优先解决)/i,
];

const LOW_PRIORITY_PATTERNS: readonly RegExp[] = [
  /\b(nice to have|later|eventually|someday|minor|low priority|p3)\b/i,
  /(以后再|有空|锦上添花|小问题|低优|顺手|慢慢)/,
];

export type ThreadDigestBatch = {
  thread: ChatDigestThreadInput;
  messages: ChatDigestMessageInput[];
  latestMessageAt: number;
  latestMessageId?: string;
};

export function makeBoardId(prefix: string, nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${nowMs.toString(36)}_${rand}`;
}

export function isNoiseMessage(body: string): boolean {
  const trimmed = body.trim();
  if (trimmed.length < MIN_MESSAGE_LENGTH) return true;
  return NOISE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function getLocalClock(
  nowMs: number,
  timeZone?: string,
): { dateKey: string; minutesOfDay: number; dayOfWeek: number } {
  const dateKey = currentLocalDateKey(nowMs, timeZone);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || undefined,
      hour12: false,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(nowMs));
    const hourRaw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const hour = hourRaw === 24 ? 0 : hourRaw;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    const weekdayLabel = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
    const weekdayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return {
      dateKey,
      minutesOfDay: hour * 60 + minute,
      dayOfWeek: weekdayMap[weekdayLabel] ?? new Date(nowMs).getDay(),
    };
  } catch {
    const d = new Date(nowMs);
    return {
      dateKey,
      minutesOfDay: d.getHours() * 60 + d.getMinutes(),
      dayOfWeek: d.getDay(),
    };
  }
}

export function parseTimeOfDayMinutes(timeOfDay: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(timeOfDay.trim());
  if (!match) return 18 * 60;
  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));
  return hour * 60 + minute;
}

/**
 * Returns true when today's scheduled chat-to-board digest should run.
 * Supports catch-up: if the app was closed during `timeOfDay`, opening it
 * later the same local day still triggers once.
 */
export function shouldRunChatDigest(args: {
  schedule: BoardDigestScheduleConfig | null | undefined;
  lastRunLocalDate: string | null | undefined;
  nowMs?: number;
  timeZone?: string;
}): boolean {
  const schedule = args.schedule ?? defaultBoardDigestSchedule();
  if (!schedule.enabled) return false;

  const nowMs = args.nowMs ?? Date.now();
  const clock = getLocalClock(nowMs, args.timeZone);
  if (args.lastRunLocalDate === clock.dateKey) return false;
  if (schedule.weekdaysOnly && (clock.dayOfWeek === 0 || clock.dayOfWeek === 6)) {
    return false;
  }

  const targetMinutes = parseTimeOfDayMinutes(schedule.timeOfDay);
  return clock.minutesOfDay >= targetMinutes;
}

export function isThreadCaptureEnabled(
  thread: Pick<ChatDigestThreadInput, "id" | "kind" | "isAgentThread">,
  threadPolicies: Record<string, boolean>,
  schedule: BoardDigestScheduleConfig,
): boolean {
  const override = threadPolicies[thread.id];
  if (typeof override === "boolean") {
    return override;
  }
  if (thread.isAgentThread) return false;
  if (thread.kind === "dm") return schedule.dmEnabledByDefault;
  return true;
}

export function approvalPolicyForThread(
  thread: Pick<ChatDigestThreadInput, "kind" | "isAgentThread" | "humanMemberIds">,
): ProposalApprovalPolicy {
  if (thread.kind === "dm" && !thread.isAgentThread && thread.humanMemberIds.length > 1) {
    return "all";
  }
  return "any";
}

export function collectDigestBatches(args: {
  threads: ChatDigestThreadInput[];
  messages: ChatDigestMessageInput[];
  cursors: Record<string, ThreadDigestCursor>;
  threadPolicies: Record<string, boolean>;
  schedule: BoardDigestScheduleConfig;
  onlyThreadId?: string | undefined;
  ignorePolicyForSingleThread?: boolean | undefined;
}): ThreadDigestBatch[] {
  const byThread = new Map<string, ChatDigestMessageInput[]>();
  for (const message of args.messages) {
    const list = byThread.get(message.threadId);
    if (list) list.push(message);
    else byThread.set(message.threadId, [message]);
  }

  const batches: ThreadDigestBatch[] = [];
  for (const thread of args.threads) {
    if (args.onlyThreadId && thread.id !== args.onlyThreadId) continue;
    const allowSingle = Boolean(args.onlyThreadId && args.ignorePolicyForSingleThread);
    if (!allowSingle && !isThreadCaptureEnabled(thread, args.threadPolicies, args.schedule)) {
      continue;
    }

    const cursor = args.cursors[thread.id];
    const cutoff = cursor?.lastScannedMessageAt ?? 0;
    const raw = (byThread.get(thread.id) ?? []).slice().sort((a, b) => a.createdAt - b.createdAt);
    const fresh = raw.filter((msg) => {
      if (msg.createdAt < cutoff) return false;
      if (msg.createdAt === cutoff && cursor?.lastScannedMessageId && msg.id === cursor.lastScannedMessageId) {
        return false;
      }
      if (msg.createdAt === cutoff && !cursor?.lastScannedMessageId) return false;
      const kind = msg.kind ?? "text";
      if (kind !== "text") return false;
      if (msg.authorId === "system") return false;
      return !isNoiseMessage(msg.body);
    });

    if (fresh.length === 0) continue;
    const last = fresh[fresh.length - 1];
    if (!last) continue;
    batches.push({
      thread,
      messages: fresh,
      latestMessageAt: last.createdAt,
      latestMessageId: last.id,
    });
  }
  return batches;
}

function normalizeTokens(text: string): Set<string> {
  const lower = text.toLowerCase();
  const latin = lower.match(/[a-z0-9_/-]{3,}/g) ?? [];
  const cjkChars = (lower.match(/[\u4e00-\u9fff]{2,}/g) ?? []).flatMap((seq) => {
    if (seq.length <= 2) return [seq];
    const grams: string[] = [];
    for (let i = 0; i < seq.length - 1; i += 1) {
      grams.push(seq.slice(i, i + 2));
    }
    return grams;
  });
  return new Set([...latin, ...cjkChars]);
}

function tokenOverlapScore(a: string, b: string): number {
  const setA = normalizeTokens(a);
  const setB = normalizeTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  const denom = Math.min(setA.size, setB.size);
  return denom === 0 ? 0 : shared / denom;
}

export function findBestMergeTarget(
  title: string,
  summary: string,
  existingCards: BoardCard[],
): BoardCard | null {
  const needle = `${title} ${summary}`;
  let best: BoardCard | null = null;
  let bestScore = 0;
  for (const card of existingCards) {
    if (card.archived || card.status === "done") continue;
    const score = tokenOverlapScore(needle, `${card.title} ${card.summary}`);
    if (score > bestScore && score >= 0.45) {
      best = card;
      bestScore = score;
    }
  }
  return best;
}

function truncateTitle(text: string, maxLen = 48): string {
  const cleaned = text
    .replace(/\s+/g, " ")
    .replace(/^[-*•\d.)\s]+/, "")
    .trim();
  const firstClause = cleaned.split(/[。！？!?;\n]/)[0]?.trim() || cleaned;
  if (firstClause.length <= maxLen) return firstClause;
  return `${firstClause.slice(0, maxLen - 1).trimEnd()}…`;
}

function classifyMessage(body: string): {
  category: BoardInsightCategory;
  priority: BoardCardPriority;
  confidence: number;
} | null {
  let matchedCategory: BoardInsightCategory | null = null;
  let defaultPriority: BoardCardPriority = "medium";
  let hits = 0;

  for (const rule of CATEGORY_RULES) {
    const ruleHits = rule.patterns.reduce(
      (count, pattern) => (pattern.test(body) ? count + 1 : count),
      0,
    );
    if (ruleHits > 0 && !matchedCategory) {
      matchedCategory = rule.category;
      defaultPriority = rule.priority ?? "medium";
      hits += ruleHits;
    }
  }

  if (!matchedCategory) return null;

  let priority = defaultPriority;
  if (HIGH_PRIORITY_PATTERNS.some((p) => p.test(body))) {
    priority = "high";
  } else if (LOW_PRIORITY_PATTERNS.some((p) => p.test(body))) {
    priority = "low";
  }

  const confidence = Math.min(0.92, 0.62 + hits * 0.1 + (body.trim().length > 40 ? 0.08 : 0));
  return { category: matchedCategory, priority, confidence };
}

const REF_PATTERNS: readonly RegExp[] = [
  /`([^`\n]{2,80})`/g,
  /\b[\w./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|css|scss|json|md|yml|yaml|sql)\b/g,
  /(?:^|[\s(（])(\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._:-]+)*)/g,
];

/**
 * Extracts code file paths, API routes, and backticked identifiers as anchor hints.
 */
export function extractRelatedRefs(text: string, maxRefs = 6): string[] {
  const found = new Set<string>();
  for (const pattern of REF_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.exec(text);
    while (match) {
      const candidate = (match[1] ?? match[0]).trim();
      if (candidate.length >= 2 && candidate.length <= 80 && !candidate.startsWith("//")) {
        found.add(candidate);
        if (found.size >= maxRefs) return Array.from(found);
      }
      match = pattern.exec(text);
    }
  }
  return Array.from(found);
}

/**
 * Ranks cards for the top briefing strip and in-column ordering:
 * blockers/bugs + priority + mention frequency + recency.
 */
export function computeCardImportanceScore(card: BoardCard, nowMs = Date.now()): number {
  const categoryWeight: Record<BoardInsightCategory, number> = {
    blocker: 30,
    bug: 24,
    risk: 18,
    decision: 16,
    direction: 15,
    architecture: 12,
    question: 10,
    feature: 8,
  };
  const priorityWeight: Record<BoardCardPriority, number> = {
    high: 20,
    medium: 10,
    low: 0,
  };
  const statusWeight = card.status === "focus" ? 12 : card.status === "done" ? -50 : 0;
  const mentions = Math.min(10, card.signals.length);
  const updatedMs = Date.parse(card.updatedAt);
  const ageHours = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / 3_600_000) : 720;
  const recencyBonus = Math.max(0, 14 - Math.floor(ageHours / 12));
  return categoryWeight[card.category] + priorityWeight[card.priority] + statusWeight + mentions * 6 + recencyBonus;
}

export function isCardFresh(card: BoardCard, nowMs = Date.now()): boolean {
  const ts = Date.parse(card.updatedAt);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= DAY_MS;
}

export type NearbyChatMessage = {
  id: string;
  authorName: string;
  body: string;
};

/**
 * Builds a privacy-safe, 5-layer context prompt for the right-hand AI Chat sidebar.
 * Respects `hideExcerpt` and `anonymous` flags strictly so non-participants cannot
 * leak hidden excerpts or DM identities through the AI assistant.
 */
export function buildCardAiContextPrompt(args: {
  card: BoardCard;
  question: string;
  nearbyBySignalId?: Record<string, NearbyChatMessage[]> | undefined;
}): string {
  const { card, question, nearbyBySignalId } = args;
  const lines: string[] = [
    "请以只读解答（Ask）模式帮助未参与原讨论的团队成员快速理解以下团队看板记录。",
    "回答请严格分为三个小节：",
    "1. **讨论中明确提到的**：仅基于下方提供的记录与已公开摘录。",
    "2. **结合当前代码库核对到的**：如需核实，请先检查下方关联路径/代码，并说明现状。",
    "3. **现有信息里缺失的**：明确指出无法从当前信息确认的点，切勿编造；若存在非匿名来源，可建议向对应讨论或成员确认。",
    "",
    "---",
    "### 1. 看板卡片事实",
    `- 标题：${card.title}`,
    `- 类型：${card.category}｜优先级：${card.priority}｜当前阶段：${card.status}`,
  ];
  if (card.repoKey) lines.push(`- 关联仓库：${card.repoKey}`);
  if (card.summary) lines.push(`- 结论（What）：${card.summary}`);
  if (card.why) lines.push(`- 背景（Why）：${card.why}`);
  if (card.impact) lines.push(`- 影响（Impact）：${card.impact}`);
  if (card.nextStep) lines.push(`- 下一步（Next）：${card.nextStep}`);

  if (card.relatedRefs.length > 0) {
    lines.push("", "### 2. 关联代码 / 接口锚点");
    lines.push(card.relatedRefs.map((ref) => `- \`${ref}\``).join("\n"));
  }

  lines.push("", `### 3. 已公开的讨论信号（共 ${card.signals.length} 条）`);
  if (card.signals.length === 0) {
    lines.push("（无）");
  } else {
    card.signals.slice(0, 6).forEach((sig, index) => {
      const sourceLabel = sig.anonymous
        ? "团队讨论（已匿名）"
        : `${sig.threadTitle}${sig.participantNames.length > 0 ? `（参与人：${sig.participantNames.join("、")}）` : ""}`;
      lines.push(`- 信号 ${index + 1}｜来源：${sourceLabel}｜时间：${sig.createdAt.slice(0, 16)}`);
      if (sig.summary) lines.push(`  摘要：${sig.summary}`);
      if (!sig.hideExcerpt && sig.excerpt) {
        lines.push(`  原文摘录：${sig.excerpt}`);
        const nearby = nearbyBySignalId?.[sig.id];
        if (nearby && nearby.length > 0) {
          lines.push("  邻近上下文：");
          for (const msg of nearby) {
            const speaker = sig.anonymous ? "成员" : msg.authorName;
            lines.push(`    - ${speaker}: ${msg.body.slice(0, 240)}`);
          }
        }
      } else if (sig.hideExcerpt) {
        lines.push("  （该信号已按隐私设置隐藏原文摘录与邻近对话）");
      }
    });
  }

  if (card.comments.length > 0) {
    lines.push("", "### 4. 卡片内已有评论与澄清");
    const sorted = card.comments
      .slice()
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
    for (const comment of sorted.slice(0, 10)) {
      const tag = comment.pinned ? "[置顶说明] " : "";
      lines.push(`- ${tag}${comment.authorName}：${comment.body}`);
    }
  }

  lines.push("", "---", `**我的问题**：${question.trim()}`);
  return lines.join("\n");
}

/**
 * Deterministic fallback extractor when no LLM gateway/profile is configured.
 */
export function heuristicExtractInsights(
  batch: ThreadDigestBatch,
  existingCards: BoardCard[],
  nowMs = Date.now(),
): BoardDigestCandidate[] {
  const candidates: BoardDigestCandidate[] = [];
  const seenTitles = new Set<string>();

  for (const msg of batch.messages) {
    const classified = classifyMessage(msg.body);
    if (!classified) continue;

    const title = truncateTitle(msg.body);
    const dedupeKey = title.toLowerCase();
    if (seenTitles.has(dedupeKey)) continue;
    seenTitles.add(dedupeKey);

    const summary = msg.body.trim().slice(0, 280);
    const mergeTarget = findBestMergeTarget(title, summary, existingCards);
    const relatedRefs = extractRelatedRefs(msg.body);
    const msgIdx = batch.messages.indexOf(msg);
    const prevMsg = msgIdx > 0 ? batch.messages[msgIdx - 1] : undefined;
    const why = prevMsg ? `讨论承接自 ${prevMsg.authorName}：「${prevMsg.body.trim().slice(0, 120)}」` : undefined;
    const impact =
      classified.category === "blocker" || classified.category === "bug"
        ? `可能影响 ${batch.thread.repoKey ?? batch.thread.title} 的正常推进。`
        : undefined;

    candidates.push({
      id: makeBoardId("cand", nowMs + candidates.length),
      title,
      summary,
      why,
      impact,
      relatedRefs,
      category: classified.category,
      priority: classified.priority,
      confidence: Number(classified.confidence.toFixed(2)),
      selected: classified.confidence >= 0.65,
      mergeTargetCardId: mergeTarget?.id ?? null,
      mergeTargetTitle: mergeTarget?.title ?? null,
      messageIds: [msg.id],
      excerpt: `${msg.authorName}: ${msg.body.trim().slice(0, 220)}`,
    });

    if (candidates.length >= 6) break;
  }

  return candidates;
}

export function buildProposalFromCandidates(args: {
  batch: ThreadDigestBatch;
  candidates: BoardDigestCandidate[];
  schedule: BoardDigestScheduleConfig;
  nowMs?: number;
}): BoardDigestProposal {
  const nowMs = args.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const first = args.batch.messages[0];
  const last = args.batch.messages[args.batch.messages.length - 1];
  const policy = approvalPolicyForThread(args.batch.thread);
  const participantIds = Array.from(
    new Set(
      args.batch.thread.humanMemberIds.length > 0
        ? args.batch.thread.humanMemberIds
        : args.batch.thread.memberIds,
    ),
  );
  const participantNames = participantIds.map(
    (id) => args.batch.thread.participantNames[id] ?? id,
  );
  const isHumanDm =
    args.batch.thread.kind === "dm" && !args.batch.thread.isAgentThread;

  return {
    id: makeBoardId("prop", nowMs),
    threadId: args.batch.thread.id,
    threadTitle: args.batch.thread.title,
    threadKind: args.batch.thread.kind,
    repoKey: args.batch.thread.repoKey,
    status: "pending",
    approvalPolicy: policy,
    requiredApproverIds: policy === "all" ? participantIds : [],
    approvedByIds: [],
    participantIds,
    participantNames,
    candidates: args.candidates,
    hideExcerpts: args.schedule.defaultHideExcerpts,
    anonymousSource: isHumanDm ? args.schedule.defaultAnonymousDm : false,
    windowStartAt: new Date(first?.createdAt ?? nowMs).toISOString(),
    windowEndAt: new Date(last?.createdAt ?? nowMs).toISOString(),
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt: new Date(nowMs + args.schedule.expireAfterDays * DAY_MS).toISOString(),
    publishedCardIds: [],
  };
}

export function expireStaleProposals(
  document: TeamBoardDocument,
  nowMs = Date.now(),
): { document: TeamBoardDocument; expiredCount: number } {
  const nowIso = new Date(nowMs).toISOString();
  let expiredCount = 0;
  const proposals = document.proposals.map((proposal) => {
    if (proposal.status !== "pending") return proposal;
    if (Date.parse(proposal.expiresAt) > nowMs) return proposal;
    expiredCount += 1;
    return {
      ...proposal,
      status: "expired" as const,
      updatedAt: nowIso,
    };
  });
  if (expiredCount === 0) return { document, expiredCount: 0 };
  return {
    expiredCount,
    document: {
      ...document,
      proposals,
      updatedAt: nowIso,
    },
  };
}

export function runHeuristicDigestPipeline(args: {
  document: TeamBoardDocument;
  threads: ChatDigestThreadInput[];
  messages: ChatDigestMessageInput[];
  source: "scheduled" | "manual";
  nowMs?: number | undefined;
  timeZone?: string | undefined;
  onlyThreadId?: string | undefined;
  extractedByThreadId?: Map<string, BoardDigestCandidate[]> | undefined;
  mode?: "llm" | "heuristic" | undefined;
}): {
  document: TeamBoardDocument;
  newProposals: BoardDigestProposal[];
  summary: TeamBoardDigestRunSummary;
} {
  const nowMs = args.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const localDate = currentLocalDateKey(nowMs, args.timeZone);
  const expired = expireStaleProposals(args.document, nowMs).document;

  const batches = collectDigestBatches({
    threads: args.threads,
    messages: args.messages,
    cursors: expired.cursors,
    threadPolicies: expired.threadPolicies,
    schedule: expired.schedule,
    onlyThreadId: args.onlyThreadId,
    ignorePolicyForSingleThread: args.source === "manual",
  });

  const nextCursors: Record<string, ThreadDigestCursor> = { ...expired.cursors };
  const newProposals: BoardDigestProposal[] = [];
  let createdCandidates = 0;

  batches.forEach((batch, index) => {
    nextCursors[batch.thread.id] = {
      threadId: batch.thread.id,
      lastScannedMessageAt: batch.latestMessageAt,
      lastScannedMessageId: batch.latestMessageId,
      updatedAt: nowIso,
    };

    const rawCandidates =
      args.extractedByThreadId?.get(batch.thread.id) ??
      heuristicExtractInsights(batch, expired.cards, nowMs + index * 10);

    if (rawCandidates.length === 0) return;

    const proposal = buildProposalFromCandidates({
      batch,
      candidates: rawCandidates,
      schedule: expired.schedule,
      nowMs: nowMs + index * 10,
    });
    newProposals.push(proposal);
    createdCandidates += rawCandidates.length;
  });

  const summary: TeamBoardDigestRunSummary = {
    runId: makeBoardId("run", nowMs),
    source: args.source,
    ranAt: nowIso,
    localDate,
    scannedThreads: batches.length,
    createdProposals: newProposals.length,
    createdCandidates,
    mode: args.mode ?? "heuristic",
  };

  const nextDoc: TeamBoardDocument = {
    ...expired,
    proposals: [...newProposals, ...expired.proposals].slice(0, 200),
    cursors: nextCursors,
    lastRunLocalDate:
      args.source === "scheduled" || !args.onlyThreadId
        ? localDate
        : expired.lastRunLocalDate,
    lastRunSummary: summary,
    updatedAt: nowIso,
  };

  return { document: nextDoc, newProposals, summary };
}

export function applyProposalApproval(args: {
  document: TeamBoardDocument;
  proposalId: string;
  approverId: string;
  forcePublish?: boolean;
  nowMs?: number;
}): {
  document: TeamBoardDocument;
  published: boolean;
  publishedCardIds: string[];
} {
  const nowMs = args.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const target = args.document.proposals.find((p) => p.id === args.proposalId);
  if (!target || target.status !== "pending") {
    return { document: args.document, published: false, publishedCardIds: [] };
  }

  const approvedByIds = target.approvedByIds.includes(args.approverId)
    ? target.approvedByIds
    : [...target.approvedByIds, args.approverId];

  const allRequiredApproved =
    args.forcePublish ||
    target.approvalPolicy === "any" ||
    target.requiredApproverIds.length === 0 ||
    target.requiredApproverIds.every((id) => approvedByIds.includes(id));

  if (!allRequiredApproved) {
    const proposals = args.document.proposals.map((proposal) =>
      proposal.id === target.id
        ? { ...proposal, approvedByIds, updatedAt: nowIso }
        : proposal,
    );
    return {
      document: { ...args.document, proposals, updatedAt: nowIso },
      published: false,
      publishedCardIds: [],
    };
  }

  const selected = target.candidates.filter((c) => c.selected);
  const cards = args.document.cards.slice();
  const publishedCardIds: string[] = [];

  selected.forEach((candidate, idx) => {
    const signal: BoardSignal = {
      id: makeBoardId("sig", nowMs + idx),
      threadId: target.threadId,
      threadTitle: target.anonymousSource ? "Team discussion" : target.threadTitle,
      threadKind: target.threadKind,
      repoKey: target.repoKey,
      messageIds: candidate.messageIds,
      excerpt: target.hideExcerpts ? undefined : candidate.excerpt,
      participantIds: target.anonymousSource ? [] : target.participantIds,
      participantNames: target.anonymousSource ? [] : target.participantNames,
      anonymous: target.anonymousSource,
      hideExcerpt: target.hideExcerpts,
      summary: candidate.summary,
      approvedByIds,
      createdAt: nowIso,
    };

    const mergeIdx = candidate.mergeTargetCardId
      ? cards.findIndex(
          (card) => card.id === candidate.mergeTargetCardId && !card.archived,
        )
      : -1;

    const existing = mergeIdx >= 0 ? cards[mergeIdx] : undefined;
    if (existing) {
      const priorityRank: Record<BoardCardPriority, number> = {
        low: 0,
        medium: 1,
        high: 2,
      };
      const nextPriority =
        priorityRank[candidate.priority] > priorityRank[existing.priority]
          ? candidate.priority
          : existing.priority;
      const mergedRefs = Array.from(
        new Set([...existing.relatedRefs, ...(candidate.relatedRefs ?? [])]),
      ).slice(0, 12);
      cards[mergeIdx] = {
        ...existing,
        why: existing.why || candidate.why,
        impact: existing.impact || candidate.impact,
        nextStep: existing.nextStep || candidate.nextStep,
        relatedRefs: mergedRefs,
        priority: nextPriority,
        signals: [signal, ...existing.signals],
        updatedAt: nowIso,
      };
      publishedCardIds.push(existing.id);
    } else {
      const cardId = makeBoardId("card", nowMs + idx);
      const newCard: BoardCard = {
        id: cardId,
        title: candidate.title.trim() || "Untitled insight",
        summary: candidate.summary.trim(),
        why: candidate.why?.trim() || undefined,
        impact: candidate.impact?.trim() || undefined,
        nextStep: candidate.nextStep?.trim() || undefined,
        relatedRefs: candidate.relatedRefs ?? [],
        category: candidate.category,
        status: "proposed",
        priority: candidate.priority,
        repoKey: target.repoKey,
        signals: [signal],
        comments: [],
        archived: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      cards.unshift(newCard);
      publishedCardIds.push(cardId);
    }
  });

  const proposals = args.document.proposals.map((proposal) =>
    proposal.id === target.id
      ? {
          ...proposal,
          status: selected.length > 0 ? ("published" as const) : ("dismissed" as const),
          approvedByIds,
          publishedAt: selected.length > 0 ? nowIso : undefined,
          publishedCount: selected.length,
          publishedCardIds,
          updatedAt: nowIso,
        }
      : proposal,
  );

  return {
    document: {
      ...args.document,
      cards,
      proposals,
      updatedAt: nowIso,
    },
    published: selected.length > 0,
    publishedCardIds,
  };
}

export function dismissProposal(args: {
  document: TeamBoardDocument;
  proposalId: string;
  actorId: string;
  nowMs?: number;
}): TeamBoardDocument {
  const nowIso = new Date(args.nowMs ?? Date.now()).toISOString();
  return {
    ...args.document,
    proposals: args.document.proposals.map((proposal) =>
      proposal.id === args.proposalId && proposal.status === "pending"
        ? {
            ...proposal,
            status: "dismissed" as const,
            dismissedById: args.actorId,
            updatedAt: nowIso,
          }
        : proposal,
    ),
    updatedAt: nowIso,
  };
}

export function isValidBoardCategory(value: unknown): value is BoardInsightCategory {
  return (
    typeof value === "string" &&
    (BOARD_INSIGHT_CATEGORIES as readonly string[]).includes(value)
  );
}
