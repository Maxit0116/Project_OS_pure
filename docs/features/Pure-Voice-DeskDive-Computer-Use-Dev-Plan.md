# Pure Voice × DeskDive Computer-Use Dev Plan

**状态**：Implemented P0–P5 in source（2026-03-16）；真机 DeskDive 冒烟仍待验收  
**目标闭环**：唤醒 → 听写 → 确认 → 本机桌面 observe/act → 结果回读  
**权威邻居**：[MCP-Dev-Plan.md](MCP-Dev-Plan.md)、[`feature-list.md`](../../feature-list.md) Pure Voice 行

## 0. 产品约束

- DeskDive 与**被控桌面同机**（本机 sidecar / 日后打进 desktop 包）。不上云替用户点本地鼠标。
- Pure Voice 是唯一语音入口；**不使用** `deskdive run` 自带语音（避免抢麦）。
- 编排：专用 Desktop Computer-Use 服务，复用 MCP session + `completeWithTools`；**不**阻塞在 Change/Agent orchestrator 全量 MCP。
- 快路径保留：DevTool 内动作、打开本地 App（Phase 1/2）。
- 安全双闸：`computerUseAllowed` + Voice confirm；DeskDive 本地 Confirm / 物理抢控 / Esc；规划层拒绝发消息 / 购买 / 登录。

## 1. 架构

```text
PureVoice wake/STT → IntentRouter
  ├─ DevTool / openApp → Phase1/2 fast path (confirm → execute)
  └─ general CU → Confirm → DesktopComputerUseService
                              ├─ ModelGateway.completeWithTools (vision tool results)
                              └─ deskdive mcp (observe / act / stop)
```

## 2. 切片

| ID | 主题 | 说明 |
|----|------|------|
| P0 | 文档与 onboarding | 本文件；协作者本机安装 DeskDive；permissions 样例 |
| P1 | 多模态 MCP 结果 | `desktop_observe` PNG 进入模型工具环 |
| P2 | DesktopComputerUseService | 专用环、更高预算、仅 deskdive 工具 |
| P3 | Voice 桥 | intent + confirm → CU API |
| P4 | Overlay 进度 / Stop | 工具步进展示；Stop → cancel + `session_stop` |
| P5 | 安全与 Settings | stub 更新、DeskDive 一键配置、验收清单 |

## 3. 协作者 onboarding（P0）

### 3.1 安装 DeskDive

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/lymvista/DeskDive/main/scripts/install.sh | sh

# 确认 PATH 含 ~/.local/bin（或安装脚本打印的目录）
deskdive doctor --json
```

授予 macOS **Screen Recording** 与 **Accessibility**（按 doctor 提示）。

### 3.2 配置 MCP（Settings → MCP）

| 字段 | 值 |
|------|-----|
| id | `deskdive`（推荐固定此 id） |
| name | DeskDive |
| transport | stdio |
| command | `deskdive` 或绝对路径（如 `~/.local/bin/deskdive`） |
| args | `mcp` |
| enabled | true |

也可在终端打印路径：`deskdive mcp --print-config`。

API keys（若 DeskDive 自身还要直连模型）放 `~/.config/deskdive/env`，**不要**提交进 git。Project OS 规划模型仍用 Project OS 自己的 model profile。

### 3.3 permissions.json

在工作区 `.projectos/permissions.json` 增加 allow（无 allow 则 MCP 工具不会进入目录或会被拒）：

```json
{
  "version": "0.1.0",
  "rules": [
    {
      "effect": "allow",
      "tool": "mcp_tool",
      "match": "mcp:deskdive:*"
    }
  ]
}
```

（若文件已有 `rules`，合并进数组即可。`version` 必须为 `"0.1.0"`。）

### 3.4 冒烟

1. Settings → MCP → Test DeskDive → 列出 `desktop_observe` / `desktop_act` / `session_stop` 等。  
2. Voice：开启 Always-on + Allow computer use → 「Hey Pure」→ 说一句桌面操作 → Confirm → 观察 overlay 进度。  
3. Stop 应中止模型环并尽量调用 `session_stop`。

## 4. 关键阻塞（已在实现中处理）

1. MCP image → 模型：曾被序列化为 `[image mime]`。  
2. 权限默认否：需显式 allow。  
3. Ask 默认环预算偏紧：CU 使用独立更高上限。  
4. Agent/Change 未执行 MCP：本期走专用 CU 服务。

## 5. 明确不做（本期）

| 项 | 原因 |
|----|------|
| Vendor DeskDive 进 dmg | 先本机安装统一协作 |
| `deskdive run` 语音 | 与 Pure Voice 冲突 |
| Change orchestrator 全量 MCP | 另项；CU 不依赖 |
| 云端 DeskDive 控用户本机 | 物理不可能 |

## 6. 验收清单

1. `desktop_observe` 截屏以多模态进入下一轮模型调用（单测覆盖 serialize + gateway 消息形状）。  
2. 未配置 / doctor 失败时，Voice confirm 后给出可操作错误（安装 / permissions / Screen Recording）。  
3. 已 allow + DeskDive 在线时，Voice CU 任务能完成至少一步 observe→act（真机）。  
4. Stop 终止 in-flight CU，且不把过期回复写进 turns。  
5. 发消息 / 购买 / 登录类 utterance 仍被拒绝，不启动 CU。  
6. DevTool / open Safari 快路径不被 CU 路由抢走。

## 7. 修订记录

| 日期 | 变更 |
|------|------|
| 2026-03-16 | 初稿落地并开始按 P0→P5 实现。 |
| 2026-03-16 | P0–P5 源码落地：多模态 MCP 图、CU 服务/API/IPC、Voice 桥与进度/Stop、Settings 一键 DeskDive、stub/权限文档更新。 |
