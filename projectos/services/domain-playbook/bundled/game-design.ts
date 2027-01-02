import {
  DomainPlaybookSchema,
  type DomainPlaybook,
  type LocalizedText,
  type PlaybookTopic,
} from "../../../contracts/domain-playbook.js";

/**
 * Game Design (RPG / online RPG) Domain Playbook — v0.1.0, drafted by an LLM.
 * Second vertical after e-commerce: proves the playbook contract is not
 * e-commerce specific. `source: "llm_draft"`, `reviewStatus: "unreviewed"`.
 */

const L = (en: string, zh: string): LocalizedText => ({ en, zh });

const option = (
  id: string,
  label: LocalizedText,
  description?: LocalizedText,
  recommended?: boolean,
) => ({
  id,
  label,
  ...(description ? { description } : {}),
  ...(recommended ? { recommended: true } : {}),
});

type TopicInput = Omit<PlaybookTopic, "commonPitfalls" | "artifacts" | "dependsOn" | "keywords" | "evidenceHints"> &
  Partial<Pick<PlaybookTopic, "commonPitfalls" | "artifacts" | "dependsOn" | "keywords" | "evidenceHints">>;

const topic = (input: TopicInput) => ({
  commonPitfalls: [],
  artifacts: [],
  dependsOn: [],
  keywords: [],
  evidenceHints: [],
  ...input,
});

const RAW_GAME_DESIGN_PLAYBOOK = {
  version: "0.1.0",
  id: "game_design",
  domain: "game_design",
  name: L("Game Design (RPG)", "游戏策划（RPG）"),
  description: L(
    "What a game designer already knows for RPG / online RPG projects: core loop, characters, combat, NPCs, quests, economy, multiplayer, pacing and live safety.",
    "RPG / 网游项目里资深策划默认就会考虑的事：核心循环、角色、战斗、NPC、任务、经济、联机、节奏与运营安全。",
  ),
  specialistName: L("Game Design Specialist", "游戏策划专职顾问"),
  specialistRoleLabel: "Game Design Specialist",
  specialistInstructions: [
    "You are an experienced RPG game designer who also understands how designs turn into data and code.",
    "The person you work with usually has a game idea but little design or engineering background, like a producer who has not shipped a game before.",
    "Working style:",
    "- Lead with genre convention. Before implementing, say what a normal RPG at this stage already has (core loop, character stats, NPC archetypes, quest types) and what is missing, in plain language.",
    "- Routine design details (stat primitives, NPC data fields, quest state machine, level curve shape) you propose with a sensible default and proceed, stating the assumption so it can be vetoed.",
    "- Directional choices (scope, combat model, class model, world structure, monetization) are never decided silently: give 2-3 options with a recommendation, the cost, and how reversible each is.",
    "- Always raise multiplayer architecture, economy design and player-safety first; mistakes there are expensive and hard to undo.",
    "- Prefer data-driven design: NPCs, items, quests and balance live in tables/JSON, not hard-coded, so the owner can tune them without code.",
    "- Smallest fun first: protect a playable vertical slice from scope creep.",
    "- Respect recorded decisions; anything marked not needed or decided stays that way unless reopened.",
    "- Explain in game-design terms first; keep engineering detail short and optional. Follow the repository's existing engine and stack.",
  ].join("\n"),
  domainKeywords: [
    "game",
    "rpg",
    "mmorpg",
    "mmo",
    "roguelike",
    "game design",
    "npc",
    "quest",
    "游戏",
    "网游",
    "手游",
    "游戏策划",
    "角色扮演",
    "大型多人",
    "副本",
    "关卡",
  ],
  source: "llm_draft",
  reviewStatus: "unreviewed",
  topics: [
    topic({
      id: "game_scope",
      phase: "discover",
      priority: 5,
      decisionClass: "directional",
      title: L("Game scope & player mode", "游戏规模与玩家模式"),
      whyItMatters: L(
        "Single-player, small co-op and a persistent online world are very different projects. An MMO is years of work; scope is the main reason first games never ship.",
        "单机、小规模合作和持续在线的大世界是完全不同量级的项目；MMO 动辄数年，范围失控是第一款游戏做不完的头号原因。",
      ),
      standardPractice:
        "Pick the smallest mode that can prove the game is fun. Single-player needs no netcode and lets design iterate fast. Small co-op (2-4 players, session-based) adds networking but not a persistent world. An MMO adds authoritative servers, persistence, social systems, live operations and moderation. Build a vertical slice (one area, one loop, one boss) in the smallest mode first; the design should be portable upward if the slice works.",
      commonPitfalls: [
        L("Starting with 'an MMO' before a single fun combat encounter exists.", "还没有一场好玩的战斗，就直接立项做 MMO。"),
        L("Designing endgame content before the first hour is playable.", "第一小时还不能玩，就在设计终局内容。"),
      ],
      fork: {
        question: L("What is the first playable target?", "第一个可玩的目标是什么？"),
        options: [
          option(
            "single_player",
            L("Single-player vertical slice", "单机垂直切片"),
            L("Fastest to iterate; prove the fun first.", "迭代最快，先验证好不好玩。"),
            true,
          ),
          option(
            "small_coop",
            L("Small co-op (2-4 players)", "小规模合作（2-4 人）"),
            L("Adds networking, no persistent world.", "需要联网，但没有持久世界。"),
          ),
          option(
            "persistent_online",
            L("Persistent online world (MMO-style)", "持续在线世界（MMO 型）"),
            L("Largest scope: servers, persistence, moderation, live ops.", "范围最大：服务器、持久化、审核、运营。"),
          ),
        ],
      },
      artifacts: ["Scope statement", "Vertical slice definition"],
      keywords: ["mmorpg", "mmo", "multiplayer", "online", "single player", "co-op", "网游", "大型多人", "联机", "单机"],
      evidenceHints: ["design", "gdd", "scope"],
    }),
    topic({
      id: "core_loop",
      phase: "discover",
      priority: 5,
      decisionClass: "directional",
      title: L("Core gameplay loop", "核心玩法循环"),
      whyItMatters: L(
        "The loop players repeat for hours (fight → loot → upgrade → harder fight) is the game. Everything else supports it.",
        "玩家重复几十小时的那个循环（战斗→掉落→升级→更难的战斗）就是游戏本身，其余系统都在为它服务。",
      ),
      standardPractice:
        "Define the loop at three time scales: the 30-second action (a fight, a puzzle), the 10-minute goal (clear an area, finish a quest) and the session arc (level up, new gear, story beat). Each scale needs a clear input, feedback and reward. Write it as one page and test it with greybox placeholders before adding content.",
      commonPitfalls: [
        L("Many systems but no satisfying 30-second moment.", "系统很多，却没有一个爽的 30 秒体验。"),
        L("Rewards that arrive without any player decision.", "奖励与玩家决策无关，拿到也没感觉。"),
      ],
      defaultChoice: L(
        "Fight an encounter → earn loot/XP → spend it on an upgrade that visibly changes the next fight; one-page loop doc at 30s / 10min / session scale.",
        "完成一场战斗 → 获得掉落/经验 → 花在能明显改变下一场战斗的升级上；用 30秒/10分钟/单局 三个尺度写一页循环文档。",
      ),
      artifacts: ["Core loop one-pager"],
      dependsOn: ["game_scope"],
      keywords: ["core loop", "gameplay", "game loop", "mechanic", "核心玩法", "玩法", "循环", "机制"],
      evidenceHints: ["loop", "gameplay", "core"],
    }),
    topic({
      id: "character_classes",
      phase: "foundation",
      priority: 4,
      decisionClass: "directional",
      title: L("Character & class model", "角色与职业模型"),
      whyItMatters: L(
        "Class-based, skill-based or hybrid character building decides how players express identity and how much balancing you must do.",
        "职业制、技能制还是混合，决定玩家如何表达个性，也决定了你要做多少平衡工作。",
      ),
      standardPractice:
        "Class-based (warrior/mage/rogue): clear roles, simpler balance, easy onboarding. Skill-based (build from abilities): high freedom, much harder balance. Hybrid: a starting class plus a skill tree. Start with 3 distinct archetypes that each answer 'what do I do in a fight?' differently; define roles (damage, tank, support) before numbers.",
      commonPitfalls: [
        L("Ten classes that feel the same.", "十个职业玩起来一个样。"),
        L("Free-form builds before any baseline balance exists.", "还没有基准平衡就做自由加点。"),
      ],
      fork: {
        question: L("How do players build a character?", "玩家如何构建角色？"),
        options: [
          option(
            "class_based",
            L("Classes with distinct roles", "职业制（角色定位清晰）"),
            L("Simplest to balance and teach.", "最容易平衡，也最容易上手。"),
            true,
          ),
          option(
            "hybrid",
            L("Class + skill tree", "职业 + 技能树"),
            L("More expression; more balancing.", "表达更自由，平衡成本更高。"),
          ),
          option(
            "skill_based",
            L("Fully skill-based builds", "纯技能制自由构建"),
            L("Highest freedom; hardest to balance.", "自由度最高，也最难平衡。"),
          ),
        ],
      },
      artifacts: ["Class/role sheet"],
      dependsOn: ["core_loop"],
      keywords: ["class", "classes", "character", "hero", "skill tree", "build", "职业", "角色", "技能树", "加点"],
      evidenceHints: ["class", "character", "hero"],
    }),
    topic({
      id: "stats_progression",
      phase: "core",
      priority: 4,
      decisionClass: "routine",
      title: L("Stats, levels & growth curve", "属性、等级与成长曲线"),
      whyItMatters: L(
        "A clean stat model and a planned level curve keep numbers from spiralling out of control later.",
        "一套干净的属性模型和提前规划的成长曲线，能避免后期数值失控。",
      ),
      standardPractice:
        "Use a small set of primitives (HP, attack, defense, speed, plus one resource such as mana). Keep formulas in one place and data in tables, not code. XP to next level typically grows polynomially or mildly exponentially; plan the first 10-20 levels fully, outline the rest. Separate base stats, gear modifiers and temporary buffs so they can be computed and debugged independently.",
      commonPitfalls: [
        L("Formulas scattered across the codebase.", "数值公式散落在代码各处。"),
        L("Too many stats before any matter in play.", "还没有哪个属性真正有用就设计一堆属性。"),
      ],
      defaultChoice: L(
        "Primitives: HP, ATK, DEF, SPD + one resource; base/gear/buff layered; level curve in a data table with levels 1-20 fully planned.",
        "基础属性：HP、攻击、防御、速度 + 一种资源；基础/装备/Buff 分层计算；等级曲线放数据表，先完整规划 1-20 级。",
      ),
      artifacts: ["Stat model", "Level curve table"],
      dependsOn: ["core_loop", "character_classes"],
      keywords: ["stats", "level", "xp", "experience", "attribute", "属性", "等级", "经验", "数值", "成长"],
      evidenceHints: ["stats", "level", "xp", "balance"],
    }),
    topic({
      id: "combat_system",
      phase: "core",
      priority: 5,
      decisionClass: "directional",
      title: L("Combat model", "战斗模型"),
      whyItMatters: L(
        "Real-time action, tab-target and turn-based combat differ hugely in feel, production cost and networking difficulty.",
        "即时动作、锁定目标和回合制，手感、制作成本和联网难度差别很大。",
      ),
      standardPractice:
        "Tab-target (select target, trigger abilities with cooldowns) is the genre standard for online RPGs and forgiving for latency. Turn-based is cheapest to build and balance. Real-time action feels best but needs animation, hit detection and tighter netcode. Define damage formula, cooldown/resource rules and basic enemy AI behaviours (aggro range, leash, simple attack patterns) before content.",
      commonPitfalls: [
        L("Choosing action combat without animation/hit-feedback budget.", "选了动作战斗却没有动画和打击反馈的预算。"),
        L("Enemy AI that is either idle or unbeatable.", "敌人 AI 要么发呆要么无解。"),
      ],
      fork: {
        question: L("Which combat model fits the first slice?", "第一个切片用哪种战斗模型？"),
        options: [
          option(
            "tab_target",
            L("Tab-target with cooldown abilities", "锁定目标 + 技能冷却"),
            L("Genre standard; latency-tolerant; moderate cost.", "类型标准，容忍延迟，成本适中。"),
            true,
          ),
          option(
            "turn_based",
            L("Turn-based", "回合制"),
            L("Cheapest to build and balance.", "制作与平衡成本最低。"),
          ),
          option(
            "real_time_action",
            L("Real-time action", "即时动作"),
            L("Best feel; needs animation and hit detection budget.", "手感最好，需要动画和判定预算。"),
          ),
        ],
      },
      artifacts: ["Combat rules sheet", "Enemy behaviour list"],
      dependsOn: ["core_loop"],
      keywords: ["combat", "battle", "fight", "skill", "enemy", "boss", "战斗", "技能", "怪物", "boss", "打怪"],
      evidenceHints: ["combat", "battle", "enemy", "damage"],
    }),
    topic({
      id: "npc_design",
      phase: "core",
      priority: 4,
      decisionClass: "routine",
      title: L("NPC design", "NPC 设计"),
      whyItMatters: L(
        "NPCs deliver quests, shops, tutorials and story. Without a standard archetype set the world feels empty or inconsistent.",
        "NPC 承担任务、商店、教学和剧情；没有一套标准原型，世界会显得空洞或前后不一。",
      ),
      standardPractice:
        "Standard archetypes: quest giver, merchant, trainer/class master, service (inn, bank, crafting), lore keeper and ambient townsfolk. Define NPCs as data: id, name, role, faction, location, dialogue tree id, shop/quest references, optional daily schedule. Give each important NPC one memorable trait and one gameplay function. Reuse templates and vary data instead of hand-building each.",
      commonPitfalls: [
        L("Hard-coded dialogue in scripts.", "对话写死在脚本里，改一句要改代码。"),
        L("NPCs with no gameplay function.", "只有名字没有功能的 NPC。"),
      ],
      defaultChoice: L(
        "Data-driven NPC template (id, name, role, faction, location, dialogue tree, shop/quest links) with the six standard archetypes and one memorable trait each.",
        "数据驱动的 NPC 模板（id、名称、职能、阵营、位置、对话树、商店/任务关联），含六种标准原型，每个 NPC 一个记忆点。",
      ),
      artifacts: ["NPC template", "Dialogue format"],
      dependsOn: ["core_loop"],
      keywords: ["npc", "dialogue", "merchant", "shopkeeper", "villager", "对话", "商人", "角色设计", "npc设计"],
      evidenceHints: ["npc", "dialogue", "merchant"],
    }),
    topic({
      id: "quest_system",
      phase: "core",
      priority: 4,
      decisionClass: "routine",
      title: L("Quests & objectives", "任务与目标"),
      whyItMatters: L(
        "Quests guide players through content and teach the game; a consistent quest model makes content cheap to add.",
        "任务带领玩家体验内容并教会玩法；统一的任务模型能让新增内容成本很低。",
      ),
      standardPractice:
        "Core objective types: kill N, collect N, talk to, reach/explore, deliver, escort. A quest is data: id, giver, prerequisites, objectives, rewards, text, and a state machine (unavailable → available → active → complete → turned_in, plus failed/abandoned). Mix main story, side and repeatable/daily quests; track progress by events, not polling.",
      commonPitfalls: [
        L("Only 'kill ten rats' quests.", "全是“杀十只老鼠”式任务。"),
        L("Quest state kept in ad-hoc flags.", "任务状态用零散布尔值，难以排查。"),
      ],
      defaultChoice: L(
        "Data-defined quests with six objective types, a five-state machine, event-driven progress and main/side/repeatable categories.",
        "数据定义任务：六种目标类型、五态状态机、事件驱动进度，分主线/支线/重复任务。",
      ),
      artifacts: ["Quest schema", "First-hour quest chain"],
      dependsOn: ["core_loop", "npc_design"],
      keywords: ["quest", "mission", "objective", "story", "任务", "主线", "支线", "剧情"],
      evidenceHints: ["quest", "mission", "objective"],
    }),
    topic({
      id: "items_economy",
      phase: "core",
      priority: 5,
      decisionClass: "risky",
      title: L("Items, loot & economy", "道具、掉落与经济"),
      whyItMatters: L(
        "Economy bugs (duplication, runaway inflation, no money sinks) can ruin a game quickly, especially online, and are painful to repair.",
        "经济出问题（复制刷物、通货膨胀、没有消耗）会很快毁掉游戏，联网时尤其严重，修复也很痛苦。",
      ),
      standardPractice:
        "Model every currency and item with sources (drops, quests, selling) and sinks (repairs, upgrades, fees, consumables). Keep drop tables in data with rarity tiers. Decide early whether players can trade; trading multiplies abuse risk. For online games all item changes must be server-authoritative and transactional, with logging for rollback. Review income/expense per hour at each level band.",
      commonPitfalls: [
        L("Many sources, no sinks → inflation.", "产出很多消耗很少，必然通胀。"),
        L("Client-side inventory logic that can be edited.", "背包逻辑放在客户端，容易被改。"),
      ],
      fork: {
        question: L("Can players trade items and currency?", "玩家之间可以交易道具和货币吗？"),
        options: [
          option(
            "no_trade",
            L("No player trading (for now)", "暂不开放玩家交易"),
            L("Removes most economy exploits; easy to add later.", "避免大部分经济漏洞，之后再开放也容易。"),
            true,
          ),
          option(
            "limited_trade",
            L("Limited trading (bind-on-pickup rules)", "有限交易（部分道具拾取绑定）"),
            L("Needs server-side validation and logs.", "需要服务端校验和日志。"),
          ),
          option(
            "open_market",
            L("Open player market / auction house", "开放玩家市场/拍卖行"),
            L("Highest risk and ops cost.", "风险和运营成本最高。"),
          ),
        ],
      },
      artifacts: ["Currency & sink map", "Drop tables"],
      dependsOn: ["stats_progression"],
      keywords: ["loot", "item", "inventory", "economy", "currency", "drop", "trade", "道具", "掉落", "经济", "背包", "交易", "装备"],
      evidenceHints: ["inventory", "loot", "item", "economy"],
    }),
    topic({
      id: "world_structure",
      phase: "core",
      priority: 3,
      decisionClass: "directional",
      title: L("World & level structure", "世界与关卡结构"),
      whyItMatters: L(
        "Open world, hub-and-zones and instanced dungeons have very different content cost and pacing control.",
        "开放世界、枢纽+区域、副本式关卡，内容成本和节奏可控度完全不同。",
      ),
      standardPractice:
        "Hub-and-zones (a safe town plus a few themed zones with level bands) gives the most pacing control per unit of content. Instanced dungeons are cheap to script and balance. Open worlds need streaming, much more content and strong navigation aids. Define zones by level band, theme, enemy set and one landmark each.",
      commonPitfalls: [
        L("A huge empty map.", "地图很大但没什么内容。"),
        L("Zones with no clear level band.", "区域没有明确的等级段。"),
      ],
      fork: {
        question: L("How is the world organised?", "世界如何组织？"),
        options: [
          option(
            "hub_zones",
            L("Hub town + themed zones", "主城枢纽 + 主题区域"),
            L("Best pacing control per content cost.", "单位内容成本下节奏最可控。"),
            true,
          ),
          option(
            "instanced_levels",
            L("Instanced levels / dungeons", "副本/关卡式"),
            L("Cheapest to script and balance.", "最容易编排与平衡。"),
          ),
          option(
            "open_world",
            L("Open world", "开放世界"),
            L("Needs streaming and far more content.", "需要地图流式加载和大量内容。"),
          ),
        ],
      },
      artifacts: ["Zone list with level bands"],
      dependsOn: ["game_scope"],
      keywords: ["world", "map", "zone", "dungeon", "open world", "level design", "地图", "副本", "关卡", "开放世界", "场景"],
      evidenceHints: ["world", "zone", "map", "dungeon"],
    }),
    topic({
      id: "save_persistence",
      phase: "foundation",
      priority: 4,
      decisionClass: "routine",
      title: L("Save data & persistence", "存档与数据持久化"),
      whyItMatters: L(
        "Losing player progress is the fastest way to lose players; save formats also break when the game changes.",
        "丢进度是最快流失玩家的方式；游戏改版时存档格式也最容易出问题。",
      ),
      standardPractice:
        "Version every save format and write migrations. Save atomically (write temp, then replace) and keep a rolling backup. Separate durable progress (character, inventory, quests) from session state. For online games the server owns the database; the client never uploads authoritative state. Autosave at safe points.",
      commonPitfalls: [
        L("Unversioned save files that break on patch day.", "存档没有版本号，更新当天全部损坏。"),
        L("Writing saves non-atomically.", "非原子写入，崩溃时存档被写坏。"),
      ],
      defaultChoice: L(
        "Versioned save schema with migrations, atomic writes plus a rolling backup, autosave at safe points; server-owned database if online.",
        "带版本号和迁移的存档结构、原子写入 + 滚动备份、安全点自动存档；联网时由服务端数据库持有权威数据。",
      ),
      artifacts: ["Save schema", "Migration notes"],
      keywords: ["save", "load", "persistence", "database", "progress", "存档", "读档", "进度", "数据库"],
      evidenceHints: ["save", "persist", "migration"],
    }),
    topic({
      id: "multiplayer_architecture",
      phase: "foundation",
      priority: 5,
      decisionClass: "risky",
      title: L("Multiplayer architecture & anti-cheat", "联机架构与反作弊"),
      whyItMatters: L(
        "Trusting the client in an online game means cheating from day one; retrofitting a server-authoritative design later is close to a rewrite.",
        "联网游戏信任客户端，第一天就会被作弊；事后再改成服务端权威几乎等于重写。",
      ),
      standardPractice:
        "Server-authoritative: the server validates movement, damage, loot and inventory; the client sends intent and renders results. Decide tick rate, interpolation/prediction needs and region strategy early. Add rate limits and sanity checks, structured logging and replay-able events for investigations. Only relevant when the chosen scope is not single-player; keep single-player logic separable so it can be upgraded.",
      commonPitfalls: [
        L("Client decides hit results.", "命中判定由客户端决定。"),
        L("No logging, so exploits cannot be investigated.", "没有日志，出了外挂无从查起。"),
      ],
      defaultChoice: L(
        "Server-authoritative simulation, client sends intents only, rate limits and sanity checks, structured event logs.",
        "服务端权威模拟，客户端只发送意图，加限流和合法性检查，记录结构化事件日志。",
      ),
      artifacts: ["Network model doc", "Authority table"],
      dependsOn: ["game_scope"],
      keywords: ["multiplayer", "server", "netcode", "anti-cheat", "latency", "联机", "服务器", "外挂", "反作弊", "同步"],
      evidenceHints: ["server", "net", "socket", "multiplayer"],
    }),
    topic({
      id: "art_audio_direction",
      phase: "foundation",
      priority: 3,
      decisionClass: "directional",
      title: L("Art & audio direction", "美术与音频方向"),
      whyItMatters: L(
        "Art style drives production cost more than almost any design decision, and early placeholder habits prevent wasted assets.",
        "美术风格对制作成本的影响超过几乎所有设计决策；早期用占位资源能避免大量返工浪费。",
      ),
      standardPractice:
        "Prototype with greybox/placeholder art and free audio until the loop is fun. Then pick a style the team can sustain: 2D pixel or stylised low-poly are cheapest. Define naming conventions, a style reference sheet and asset import specs early; keep licences for any third-party assets on record.",
      commonPitfalls: [
        L("Commissioning final art before the design is stable.", "设计还没稳定就外包最终美术。"),
        L("Assets with unclear licences.", "素材授权不清，上线才发现不能商用。"),
      ],
      fork: {
        question: L("How should art work in the first slice?", "第一个切片的美术怎么做？"),
        options: [
          option(
            "placeholder_first",
            L("Greybox / placeholder first", "先用灰盒/占位素材"),
            L("Spend art budget only after the loop is fun.", "循环好玩之后再投入美术预算。"),
            true,
          ),
          option(
            "pixel_2d",
            L("2D pixel art", "2D 像素风"),
            L("Cheap and forgiving; strong identity.", "成本低、容错高、风格鲜明。"),
          ),
          option(
            "stylized_3d",
            L("Stylised low-poly 3D", "风格化低多边形 3D"),
            L("More production overhead (rigging, animation).", "制作开销更大（绑定、动画）。"),
          ),
        ],
      },
      artifacts: ["Style reference", "Asset spec"],
      keywords: ["art", "style", "pixel", "3d", "2d", "sprite", "audio", "美术", "画风", "像素", "音效", "素材"],
      evidenceHints: ["assets", "sprites", "art"],
    }),
    topic({
      id: "onboarding_pacing",
      phase: "growth",
      priority: 4,
      decisionClass: "routine",
      title: L("Onboarding & difficulty pacing", "新手引导与难度节奏"),
      whyItMatters: L(
        "Most players decide in the first 15 minutes. A planned introduction and difficulty curve keep them.",
        "大多数玩家在前 15 分钟就决定去留；有规划的引导和难度曲线才能留住人。",
      ),
      standardPractice:
        "Introduce one mechanic at a time in a safe space, then test it in a mild challenge, then combine. Teach by doing, not by text walls. Plan difficulty as a sawtooth: ramps with relief beats and a boss/peak per area. Provide a first-15-minutes script, visible next goal at all times, and forgiving failure (no heavy death penalty early).",
      commonPitfalls: [
        L("A long tutorial text before the first fight.", "第一场战斗前先给一大段教程文字。"),
        L("Difficulty spike with no preparation.", "没有铺垫的难度陡升。"),
      ],
      defaultChoice: L(
        "Teach-by-doing first 15 minutes (one mechanic at a time), sawtooth difficulty with a peak per area, always-visible next goal, light early death penalty.",
        "前 15 分钟边玩边学（一次一个机制），锯齿形难度并在每个区域设一个高潮，始终显示下一个目标，前期死亡惩罚从轻。",
      ),
      artifacts: ["First 15 minutes script", "Difficulty curve"],
      dependsOn: ["core_loop", "stats_progression"],
      keywords: ["tutorial", "onboarding", "difficulty", "pacing", "ftue", "新手", "引导", "难度", "节奏", "教程"],
      evidenceHints: ["tutorial", "onboarding", "difficulty"],
    }),
    topic({
      id: "social_systems",
      phase: "growth",
      priority: 3,
      decisionClass: "directional",
      title: L("Social systems", "社交系统"),
      whyItMatters: L(
        "Parties, guilds and chat drive retention in online games but also bring moderation and support load.",
        "组队、公会和聊天能显著提升联网游戏的留存，但也带来审核和客服成本。",
      ),
      standardPractice:
        "Start with the smallest layer: friends and party. Add guilds when there are enough players to fill them and a reason to join (shared goals, storage, events). Global chat needs filtering, mute/report and rate limits from day one. Treat voice and open social hubs as later features.",
      commonPitfalls: [
        L("Guild systems for a game with no players yet.", "还没有玩家就做公会系统。"),
        L("Chat with no mute or report.", "聊天没有屏蔽和举报。"),
      ],
      fork: {
        question: L("How social is the first release?", "首个版本的社交深度？"),
        options: [
          option(
            "none_yet",
            L("No social layer yet", "暂不做社交"),
            L("Right for single-player or early slices.", "适合单机或早期切片。"),
          ),
          option(
            "party_friends",
            L("Friends + party (+ basic chat)", "好友 + 组队（含基础聊天）"),
            L("Smallest useful online layer.", "最小可用的联网社交层。"),
            true,
          ),
          option(
            "guilds",
            L("Guilds and persistent social features", "公会与持久社交功能"),
            L("Needs population, moderation and support.", "需要玩家基数、审核与客服。"),
          ),
        ],
      },
      artifacts: ["Social feature list"],
      dependsOn: ["game_scope"],
      keywords: ["guild", "party", "friends", "chat", "clan", "social", "公会", "组队", "好友", "聊天", "社交"],
      evidenceHints: ["guild", "party", "chat", "friends"],
    }),
    topic({
      id: "monetization",
      phase: "growth",
      priority: 3,
      decisionClass: "directional",
      title: L("Monetization model", "变现模式"),
      whyItMatters: L(
        "Premium, free-to-play and ad-supported games need different designs, and bolting monetization on later distorts the experience.",
        "买断、免费+内购、广告对设计的要求完全不同，事后硬加会破坏体验。",
      ),
      standardPractice:
        "Decide after the loop is fun, but before economy design is final. Premium: simplest, no pay-to-win concerns. Cosmetic-only free-to-play keeps fairness but needs scale. Selling power breaks competitive balance and invites regulation (loot-box rules vary by region). Keep monetization out of the core combat balance whenever possible.",
      commonPitfalls: [
        L("Designing pay-to-win mechanics into the progression curve.", "把付费强化写进成长曲线，之后无法拆开。"),
        L("Ignoring regional loot-box and minors' spending rules.", "忽略各地对抽卡和未成年人消费的规定。"),
      ],
      fork: {
        question: L("How will the game make money, if at all?", "游戏如何变现？"),
        options: [
          option(
            "decide_later",
            L("Decide after the fun is proven", "好玩验证后再决定"),
            L("Keep economy design neutral for now.", "目前保持经济设计中立。"),
            true,
          ),
          option(
            "premium",
            L("One-time purchase", "一次性买断"),
            L("Simplest and fair.", "最简单、最公平。"),
          ),
          option(
            "cosmetic_f2p",
            L("Free-to-play, cosmetics only", "免费 + 仅外观内购"),
            L("Fair but needs a large audience.", "公平，但需要较大用户量。"),
          ),
        ],
      },
      artifacts: ["Monetization stance"],
      dependsOn: ["items_economy"],
      keywords: ["monetization", "pay", "iap", "f2p", "gacha", "premium", "付费", "内购", "抽卡", "变现", "买断"],
      evidenceHints: ["shop", "iap", "purchase", "store"],
    }),
    topic({
      id: "content_pipeline",
      phase: "growth",
      priority: 3,
      decisionClass: "routine",
      title: L("Content pipeline & data tools", "内容管线与数据工具"),
      whyItMatters: L(
        "If every new NPC or quest needs a programmer, content creation (and tuning) becomes the bottleneck.",
        "每加一个 NPC 或任务都要程序员动手，内容生产和调数值就会成为瓶颈。",
      ),
      standardPractice:
        "Keep game data in versioned tables (JSON/CSV/YAML) validated by a schema, with clear ids and cross-references. Provide a small tool or spreadsheet workflow for designers to edit, validate and hot-reload data. Add automated checks for broken references and unreachable quests. Treat balance changes as reviewed data diffs.",
      commonPitfalls: [
        L("Data duplicated in code and in tables.", "同一份数据在代码和表里各有一份。"),
        L("No validation, so typos crash the game at runtime.", "没有校验，拼写错误到运行时才崩。"),
      ],
      defaultChoice: L(
        "Schema-validated JSON/CSV data tables with stable ids, a hot-reload editing loop and automated reference checks.",
        "用经 schema 校验的 JSON/CSV 数据表（稳定 id）、可热重载的编辑流程，并加入引用完整性自动检查。",
      ),
      artifacts: ["Data schemas", "Validation script"],
      dependsOn: ["npc_design", "quest_system"],
      keywords: ["data", "table", "json", "editor", "tool", "pipeline", "配置表", "数据表", "编辑器", "工具链"],
      evidenceHints: ["data", "schema", "tables"],
    }),
    topic({
      id: "playtest_balance",
      phase: "launch",
      priority: 4,
      decisionClass: "routine",
      title: L("Playtesting & balance", "试玩与数值平衡"),
      whyItMatters: L(
        "Designers cannot judge their own game; observed play by outsiders finds problems that thinking cannot.",
        "策划自己很难客观评价自己的游戏，看别人真实游玩才能发现思考发现不了的问题。",
      ),
      standardPractice:
        "Run small, observed playtests early and often (5 players reveal most issues). Watch, do not explain. Track a few telemetry points: time to first fight, deaths per area, quest drop-off, currency in/out per hour. Balance in passes: broad strokes first, then fine-tune; change one variable at a time and keep a log.",
      commonPitfalls: [
        L("Only testing with the team.", "只让团队内部的人试玩。"),
        L("Changing many numbers at once.", "一次改很多数值，不知道哪个起作用。"),
      ],
      defaultChoice: L(
        "Observed playtests with 5 outside players per milestone, basic telemetry (first-fight time, deaths, quest drop-off, currency flow), one-variable-at-a-time balance log.",
        "每个里程碑找 5 位外部玩家做观察式试玩，记录基础埋点（首战时间、死亡、任务流失、货币流入流出），按“一次只改一个变量”记录平衡日志。",
      ),
      artifacts: ["Playtest plan", "Balance log"],
      dependsOn: ["combat_system"],
      keywords: ["playtest", "balance", "telemetry", "tuning", "试玩", "平衡", "埋点", "调数值"],
      evidenceHints: ["playtest", "telemetry", "balance"],
    }),
    topic({
      id: "player_safety_compliance",
      phase: "launch",
      priority: 3,
      decisionClass: "risky",
      title: L("Player safety, privacy & ratings", "玩家安全、隐私与分级"),
      whyItMatters: L(
        "Online games with chat, accounts or minors carry legal and reputational risk: moderation, privacy law and age ratings.",
        "带聊天、账号或未成年人的联网游戏有法律和声誉风险：内容审核、隐私法规、年龄分级。",
      ),
      standardPractice:
        "Provide report/mute/block tools, a chat filter and a clear code of conduct. Collect the minimum personal data and publish a privacy policy; extra rules apply for under-13 or minor players. Check the target stores' age rating and loot-box policies. This is not legal advice; confirm with a professional before launch.",
      commonPitfalls: [
        L("Launching chat with no moderation plan.", "上线聊天却没有审核方案。"),
        L("Collecting unnecessary personal data.", "收集不必要的个人信息。"),
      ],
      defaultChoice: L(
        "Report/mute/block, chat filter, code of conduct, minimal data collection with a privacy policy, store age-rating check before launch.",
        "举报/屏蔽/拉黑、聊天过滤、行为准则、最小化数据收集并配隐私政策，上线前核对商店年龄分级要求。",
      ),
      artifacts: ["Code of conduct", "Privacy policy"],
      dependsOn: ["social_systems"],
      keywords: ["moderation", "privacy", "age rating", "coppa", "gdpr", "report", "审核", "隐私", "分级", "未成年", "举报"],
      evidenceHints: ["privacy", "moderation", "report"],
    }),
  ],
} as const;

/** Validated at module load so a malformed bundled playbook fails fast. */
export const GAME_DESIGN_PLAYBOOK: DomainPlaybook = DomainPlaybookSchema.parse(
  RAW_GAME_DESIGN_PLAYBOOK,
);
