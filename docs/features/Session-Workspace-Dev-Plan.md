# Session Workspace：缩略总览、钻入与嵌套

**状态**：Phase 0–4 implemented（2026-12-12）。  
**范围**：一张 Session Graph 内的模块工作区。总览默认是工作区缩略 node；点击后钻入侧栏次级 graph。成员关系落在 `.projectos/session-workspaces/`。自动组织只提名。嵌套深度默认 5，Settings 可改（1–8）。

## 尺度

- Graph 总览：顶层 Workspace 缩略 node + 未归属 session cards
- 进入 Workspace：子 Workspace 缩略 node + 直属 session cards
- Rail：Graph → Workspace → 子 Workspace
- `graphId` 仍表示整张 Session Graph；Workspace 不是第二套 graph

## 锚点

| 层 | 路径 |
|----|------|
| 契约 | `projectos/contracts/session-workspace.ts` |
| 持久化 | `projectos/services/session-workspace-service.ts` |
| Mock | `projectos/client/mock-session-workspace-store.ts` |
| UI | `SessionGraphOverlay.tsx`、`WorkingSessionRail.tsx`、`SessionWorkspaceSummaryNode.tsx` |
| Settings | `SessionWorkspaceSettingsSection.tsx` |

## 验收

1. 已划分 graph 的总览显示缩略 node 与未归属 cards。
2. 点击缩略 node 钻入，Rail 同步高亮。
3. 嵌套超过 Settings 上限时拒绝 nest。
4. 刷新后成员仍在 `.projectos/session-workspaces/`。
5. 解散 workspace 不删会话、不改 fork 边。
6. 自动组织确认前不改画布。
