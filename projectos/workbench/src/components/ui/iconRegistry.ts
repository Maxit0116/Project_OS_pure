import {
  Archive,
  ArchiveRestore,
  Bot,
  Boxes,
  Building2,
  Code2,
  Copy,
  Cpu,
  Diamond,
  Focus,
  Globe,
  Layers,
  LayoutTemplate,
  Package,
  Pencil,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Scan,
  Search,
  Sparkles,
  Spline,
  Trash2,
  Users,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react'
import GithubIcon from './GithubIcon'
import {
  AgentFlowIcon,
  DataFlowIcon,
  DiagramGraphIcon,
  FunctionMapIcon,
  ReminderGraphIcon,
  SessionForkIcon,
  SessionGraphIcon,
  SpatialCaptureIcon,
} from './customIcons'

export const ICON_SIZES = { xs: 12, sm: 14, md: 16, lg: 20 } as const
export const ICON_STROKE_WIDTH = 1.75

interface IconDefinition {
  icon: LucideIcon
  label: string
  source: 'lucide' | 'custom' | 'brand'
}

const lucide = (icon: LucideIcon, label: string): IconDefinition => ({ icon, label, source: 'lucide' })
const custom = (icon: LucideIcon, label: string): IconDefinition => ({ icon, label, source: 'custom' })

/** Single source of truth for icons shared across workbench surfaces. */
export const ICON_REGISTRY = {
  'view.functionMap': custom(FunctionMapIcon, '功能地图'),
  'view.spatialCaptures': custom(SpatialCaptureIcon, '空间截图'),
  'view.code': lucide(Code2, '代码 / Diff'),
  'view.organization': lucide(Building2, '组织'),
  'view.sessions': custom(SessionGraphIcon, '会话'),
  'view.browser': lucide(Globe, '浏览器'),
  'view.diagramGraph': custom(DiagramGraphIcon, 'Diagram Graph'),
  'view.reminderGraph': custom(ReminderGraphIcon, 'Reminder Graph'),
  'view.githubGraph': { icon: GithubIcon, label: 'GitHub 图', source: 'brand' },
  'view.marketplace': lucide(Package, '扩展市场'),
  'view.agentFlow': custom(AgentFlowIcon, 'Agent 流程'),

  'entity.github': { icon: GithubIcon, label: 'GitHub', source: 'brand' },
  'entity.agent': lucide(Bot, 'Agent'),
  'entity.model': lucide(Cpu, '模型'),
  'entity.skill': lucide(Puzzle, 'Skills'),
  'entity.mcp': lucide(Plug, 'MCP'),
  'entity.asset': lucide(Boxes, '资产'),
  'entity.feature': lucide(Diamond, '功能'),
  'entity.scope': lucide(Focus, '上下文范围'),
  'entity.layer': lucide(Layers, '图层'),
  'entity.workGroup': lucide(Users, '工作组'),
  'entity.template': lucide(LayoutTemplate, '模板'),
  'entity.workflow': lucide(Workflow, '工作流'),
  'entity.dataFlow': custom(DataFlowIcon, '数据流'),

  'action.ai': lucide(Sparkles, 'AI 生成与解读'),
  'action.add': lucide(Plus, '新建或添加'),
  'action.close': lucide(X, '关闭或移除'),
  'action.delete': lucide(Trash2, '删除'),
  'action.edit': lucide(Pencil, '编辑'),
  'action.copy': lucide(Copy, '复制'),
  'action.search': lucide(Search, '搜索'),
  'action.refresh': lucide(RefreshCw, '刷新'),
  'action.archive': lucide(Archive, '归档'),
  'action.unarchive': lucide(ArchiveRestore, '恢复归档'),
  'action.zoomIn': lucide(ZoomIn, '放大'),
  'action.zoomOut': lucide(ZoomOut, '缩小'),
  'action.fit': lucide(Scan, '适应画布'),
  'action.sessionFork': custom(SessionForkIcon, '会话分叉'),
  'action.connect': lucide(Spline, '连接节点'),
} as const satisfies Record<string, IconDefinition>

export type IconName = keyof typeof ICON_REGISTRY

export function iconFor(name: IconName): LucideIcon {
  return ICON_REGISTRY[name].icon
}

// Named components for direct use in JSX and icon configuration objects.
export const SkillIcon = ICON_REGISTRY['entity.skill'].icon
export const McpIcon = ICON_REGISTRY['entity.mcp'].icon
export const AssetIcon = ICON_REGISTRY['entity.asset'].icon
export const FeatureIcon = ICON_REGISTRY['entity.feature'].icon
export const ScopeIcon = ICON_REGISTRY['entity.scope'].icon
export const WorkGroupIcon = ICON_REGISTRY['entity.workGroup'].icon
export const ModelIcon = ICON_REGISTRY['entity.model'].icon
