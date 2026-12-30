import type {
  FirstPrinciplesKnownFact,
  FirstPrinciplesQuestion,
  FirstPrinciplesSession,
} from "../../contracts/first-principles.js";

function q(
  partial: Omit<FirstPrinciplesQuestion, "blocking" | "allowSkip" | "metaOptions" | "layerId"> &
    Partial<Pick<FirstPrinciplesQuestion, "blocking" | "allowSkip" | "metaOptions">>,
): FirstPrinciplesQuestion {
  return {
    layerId: "L4",
    blocking: true,
    allowSkip: true,
    metaOptions: ["unsure", "wrong_question"],
    ...partial,
  };
}

/** Facts the repo or earlier answers already settle. Do not ask the user for these. */
export function knownFactsForScope(
  session: FirstPrinciplesSession,
): FirstPrinciplesKnownFact[] {
  const facts: FirstPrinciplesKnownFact[] = [];
  if (session.explorationSummary?.trim()) {
    facts.push({
      text: session.explorationSummary.trim().slice(0, 400),
      source: "workspace exploration",
    });
  }
  for (const claim of session.atomicClaims.filter((item) => item.status === "evidenced").slice(0, 3)) {
    facts.push({
      text: claim.text,
      ...(claim.evidenceRefs?.[0] ? { source: claim.evidenceRefs[0] } : {}),
    });
  }
  if (session.mvpObligation) {
    facts.push({ text: `最小切片已定为：${session.mvpObligation}` });
  }
  if (session.nonGoals.length > 0) {
    facts.push({ text: `立论阶段已排除：${session.nonGoals.slice(0, 3).join("；")}` });
  }
  return facts.slice(0, 8);
}

export function fallbackScopeRound(
  session: FirstPrinciplesSession,
  roundIndex: number,
): FirstPrinciplesQuestion[] {
  const vision = session.rawVision.slice(0, 80);
  if (roundIndex <= 0) {
    return [
      q({
        id: `fp_scope_r0_term_${session.turnCount}`,
        decisionKey: "term",
        reflect: `立论已倾向要做。先钉住「${vision}」在这个项目里叫什么，避免后面各说各话。`,
        question: "这个功能在本项目里应该用哪个名字，并明确不叫什么？",
        recommendedOptionId: "scope_term_project",
        options: [
          {
            id: "scope_term_project",
            label: "用项目里已有的说法，避开已被占用的词",
            description: "先对齐现有词汇，再写进结案",
          },
          {
            id: "scope_term_new",
            label: "起一个新名字，并写清它不是什么",
            description: "适合仓库里还没有对应概念",
          },
          {
            id: "scope_term_user",
            label: "沿用我刚才的叫法",
            description: "若这个词没有歧义",
          },
        ],
      }),
      q({
        id: `fp_scope_r0_trigger_${session.turnCount}`,
        decisionKey: "trigger",
        question: "谁在什么情况下触发这件事？入口放在哪里？",
        recommendedOptionId: "scope_trigger_explicit",
        options: [
          {
            id: "scope_trigger_explicit",
            label: "用户主动触发，入口放在现有主界面",
            description: "先做一条明确路径",
          },
          {
            id: "scope_trigger_auto",
            label: "满足条件后自动发生，同时保留手动入口",
            description: "要写清自动条件",
          },
          {
            id: "scope_trigger_settings",
            label: "默认关闭，只在设置里打开后才出现",
            description: "适合更高要求的用户",
          },
        ],
      }),
      q({
        id: `fp_scope_r0_success_${session.turnCount}`,
        decisionKey: "success",
        question: "怎样才算这一刀做完了？",
        recommendedOptionId: "scope_success_observable",
        options: [
          {
            id: "scope_success_observable",
            label: "用户能完成主路径，并看到约定的结果",
            description: "用可观察行为验收",
          },
          {
            id: "scope_success_signal",
            label: session.acceptanceSignals[0] || "核心假设被真实使用验证一次",
            description: "沿用立论里的成功信号",
          },
          {
            id: "scope_success_narrow",
            label: "只验收最小切片，其余以后再说",
            description: "范围更小",
          },
        ],
      }),
    ];
  }

  return [
    q({
      id: `fp_scope_r1_failure_${session.turnCount}`,
      decisionKey: "failure",
      reflect: "主路径定了之后，失败和退路往往才是范围漏洞。",
      question: "主路径失败时，用户应该怎么走？",
      recommendedOptionId: "scope_failure_escape",
      scenario: "如果用户既完不成主路径，又找不到退路，会不会被卡死？",
      options: [
        {
          id: "scope_failure_escape",
          label: "留一条明确退路，失败后仍能回到可操作状态",
          description: "优先避免死锁",
        },
        {
          id: "scope_failure_retry",
          label: "停在当前状态，允许重试",
          description: "适合失败可恢复、没有锁死风险",
        },
        {
          id: "scope_failure_reset",
          label: "失败后回到进入前的状态",
          description: "不保留半成品",
        },
      ],
    }),
    q({
      id: `fp_scope_r1_boundary_${session.turnCount}`,
      decisionKey: "boundary",
      question: "这一轮明确不做什么？",
      recommendedOptionId: "scope_boundary_keep",
      options: [
        {
          id: "scope_boundary_keep",
          label: session.nonGoals[0]
            ? `维持已排除项：${session.nonGoals.slice(0, 2).join("、")}`
            : "不做完整产品化，只交付最小切片",
          description: "沿用立论 non-goals",
        },
        {
          id: "scope_boundary_adjacent",
          label: "相邻入口、设置和边缘设备这次都不做",
          description: "先守住主界面主路径",
        },
        {
          id: "scope_boundary_expand",
          label: "把一个相邻场景也纳入这一轮",
          description: "范围变大，需更高把握",
        },
      ],
    }),
    q({
      id: `fp_scope_r1_scenario_${session.turnCount}`,
      decisionKey: "scenario",
      question: "用一个具体场景压一下边界：下面哪条最需要先拍板？",
      recommendedOptionId: "scope_scenario_lockout",
      scenario: "如果推荐方案在这个场景里会把用户卡住，就改方案，不要维持推荐答案。",
      options: [
        {
          id: "scope_scenario_lockout",
          label: "用户走投无路时必须有出口",
          description: "先保证不会卡死",
        },
        {
          id: "scope_scenario_refresh",
          label: "刷新、重开或换设备后，状态仍符合约定",
          description: "先保证状态不丢、不漏",
        },
        {
          id: "scope_scenario_partial",
          label: "只覆盖主界面，其他窗口或挂件这次不管",
          description: "明确缺口，避免假装做完",
        },
      ],
    }),
  ];
}
