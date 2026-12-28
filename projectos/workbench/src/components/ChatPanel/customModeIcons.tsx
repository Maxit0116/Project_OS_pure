import { useEffect, useState } from 'react'
import {
  Activity,
  Archive,
  Bell,
  BookOpen,
  Bot,
  Boxes,
  Brain,
  Bug,
  Building2,
  Calendar,
  Camera,
  ChartColumn,
  CheckSquare,
  ClipboardList,
  Clock,
  Cloud,
  Code2,
  Compass,
  Cpu,
  Database,
  Eye,
  FileSearch,
  FileText,
  Flag,
  FlaskConical,
  Folder,
  Gauge,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Globe,
  GraduationCap,
  Heart,
  Image,
  KanbanSquare,
  KeyRound,
  Languages,
  Layers,
  LayoutTemplate,
  Library,
  Lightbulb,
  Link,
  ListChecks,
  Lock,
  Mail,
  MessageSquare,
  MessagesSquare,
  Mic,
  Music,
  Network,
  Package,
  Palette,
  PenTool,
  Pencil,
  Plug,
  Puzzle,
  Repeat,
  Rocket,
  Route,
  Scan,
  Server,
  Settings,
  Shapes,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Split,
  Star,
  Target,
  Terminal,
  UserRound,
  Users,
  Workflow,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import GithubIcon from '../ui/GithubIcon'
import { ICON_REGISTRY, ICON_STROKE_WIDTH } from '../ui/iconRegistry'

export interface CustomModeIconOption {
  name: string
  icon: LucideIcon
  zh: string
  en: string
}

const PROJECT_ICONS: CustomModeIconOption[] = Object.entries(ICON_REGISTRY)
  .filter(([name]) => name.startsWith('view.'))
  .map(([name, def]) => ({
    name: 'projectos-' + name.slice(5).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()),
    icon: def.icon,
    zh: def.label,
    en: name.slice(5).replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()),
  }))

export const CUSTOM_MODE_ICONS: readonly CustomModeIconOption[] = [
  ...PROJECT_ICONS,
  { name: "checklist", icon: ListChecks, zh: "检查清单", en: "Checklist" },
  { name: "clipboard", icon: ClipboardList, zh: "剪贴板任务", en: "Clipboard" },
  { name: "search", icon: FileSearch, zh: "文件搜索", en: "File search" },
  { name: "sparkles", icon: Sparkles, zh: "AI 生成", en: "AI generation" },
  { name: "wrench", icon: Wrench, zh: "工具", en: "Tools" },
  { name: "check", icon: CheckSquare, zh: "完成检查", en: "Check" },
  { name: "bot", icon: Bot, zh: "智能体", en: "Agent" },
  { name: "brain", icon: Brain, zh: "思考与记忆", en: "Thinking and memory" },
  { name: "cpu", icon: Cpu, zh: "模型", en: "Model" },
  { name: "code", icon: Code2, zh: "代码", en: "Code" },
  { name: "terminal", icon: Terminal, zh: "终端", en: "Terminal" },
  { name: "bug", icon: Bug, zh: "调试", en: "Debug" },
  { name: "flask", icon: FlaskConical, zh: "实验与测试", en: "Experiments and tests" },
  { name: "git-branch", icon: GitBranch, zh: "Git 分支", en: "Git branch" },
  { name: "git-pull-request", icon: GitPullRequest, zh: "合并请求", en: "Pull request" },
  { name: "git-merge", icon: GitMerge, zh: "合并", en: "Merge" },
  { name: "database", icon: Database, zh: "数据库", en: "Database" },
  { name: "server", icon: Server, zh: "服务器", en: "Server" },
  { name: "cloud", icon: Cloud, zh: "云服务", en: "Cloud" },
  { name: "plug", icon: Plug, zh: "MCP 与集成", en: "MCP and integrations" },
  { name: "puzzle", icon: Puzzle, zh: "技能", en: "Skills" },
  { name: "package", icon: Package, zh: "软件包", en: "Package" },
  { name: "boxes", icon: Boxes, zh: "资产", en: "Assets" },
  { name: "layers", icon: Layers, zh: "图层", en: "Layers" },
  { name: "workflow", icon: Workflow, zh: "工作流", en: "Workflow" },
  { name: "network", icon: Network, zh: "网络与架构", en: "Network and architecture" },
  { name: "route", icon: Route, zh: "路径", en: "Route" },
  { name: "rocket", icon: Rocket, zh: "发布", en: "Launch" },
  { name: "zap", icon: Zap, zh: "快速执行", en: "Quick execution" },
  { name: "shield", icon: ShieldCheck, zh: "安全与验证", en: "Security and verification" },
  { name: "lock", icon: Lock, zh: "权限", en: "Permissions" },
  { name: "key", icon: KeyRound, zh: "凭据", en: "Credentials" },
  { name: "book", icon: BookOpen, zh: "阅读与文档", en: "Reading and docs" },
  { name: "library", icon: Library, zh: "知识库", en: "Knowledge base" },
  { name: "file-text", icon: FileText, zh: "文档", en: "Document" },
  { name: "pen", icon: PenTool, zh: "设计", en: "Design" },
  { name: "pencil", icon: Pencil, zh: "写作与编辑", en: "Writing and editing" },
  { name: "palette", icon: Palette, zh: "视觉设计", en: "Visual design" },
  { name: "image", icon: Image, zh: "图片", en: "Image" },
  { name: "camera", icon: Camera, zh: "拍摄", en: "Camera" },
  { name: "layout", icon: LayoutTemplate, zh: "模板", en: "Template" },
  { name: "shapes", icon: Shapes, zh: "图形", en: "Shapes" },
  { name: "message", icon: MessageSquare, zh: "对话", en: "Conversation" },
  { name: "messages", icon: MessagesSquare, zh: "讨论", en: "Discussion" },
  { name: "users", icon: Users, zh: "团队", en: "Team" },
  { name: "user", icon: UserRound, zh: "个人", en: "Person" },
  { name: "building", icon: Building2, zh: "组织", en: "Organization" },
  { name: "globe", icon: Globe, zh: "全球与网页", en: "Web and global" },
  { name: "languages", icon: Languages, zh: "翻译", en: "Translation" },
  { name: "lightbulb", icon: Lightbulb, zh: "创意", en: "Ideas" },
  { name: "target", icon: Target, zh: "目标", en: "Goal" },
  { name: "compass", icon: Compass, zh: "方向", en: "Direction" },
  { name: "flag", icon: Flag, zh: "里程碑", en: "Milestone" },
  { name: "star", icon: Star, zh: "收藏", en: "Favorite" },
  { name: "heart", icon: Heart, zh: "偏好", en: "Preference" },
  { name: "bell", icon: Bell, zh: "提醒", en: "Notification" },
  { name: "calendar", icon: Calendar, zh: "日历", en: "Calendar" },
  { name: "clock", icon: Clock, zh: "时间", en: "Time" },
  { name: "chart", icon: ChartColumn, zh: "数据分析", en: "Analytics" },
  { name: "activity", icon: Activity, zh: "监控", en: "Monitoring" },
  { name: "gauge", icon: Gauge, zh: "性能", en: "Performance" },
  { name: "kanban", icon: KanbanSquare, zh: "看板", en: "Kanban" },
  { name: "folder", icon: Folder, zh: "文件夹", en: "Folder" },
  { name: "archive", icon: Archive, zh: "归档", en: "Archive" },
  { name: "settings", icon: Settings, zh: "设置", en: "Settings" },
  { name: "sliders", icon: SlidersHorizontal, zh: "调整", en: "Adjustments" },
  { name: "graduation", icon: GraduationCap, zh: "学习", en: "Learning" },
  { name: "mic", icon: Mic, zh: "语音", en: "Voice" },
  { name: "music", icon: Music, zh: "音乐", en: "Music" },
  { name: "mail", icon: Mail, zh: "邮件", en: "Mail" },
  { name: "scan", icon: Scan, zh: "扫描", en: "Scan" },
  { name: "eye", icon: Eye, zh: "审查", en: "Review" },
  { name: "link", icon: Link, zh: "链接", en: "Link" },
  { name: "repeat", icon: Repeat, zh: "循环", en: "Loop" },
  { name: "split", icon: Split, zh: "分支", en: "Split" },
]

const ICON_BY_NAME = new Map<string, LucideIcon>(
  CUSTOM_MODE_ICONS.map((option) => [option.name, option.icon]),
)
const ALIASES: Record<string, string> = {
  'list-checks': 'checklist',
  'clipboard-list': 'clipboard',
  'file-search': 'search',
}
for (const [alias, target] of Object.entries(ALIASES)) {
  ICON_BY_NAME.set(alias, ICON_BY_NAME.get(target)!)
}
ICON_BY_NAME.set('github', GithubIcon)

export function normalizeIconName(icon: string): string {
  return icon
    .trim()
    .replace(/^lucide:/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase()
}

type Loader = () => Promise<{ default: LucideIcon }>
let catalogPromise: Promise<Record<string, Loader>> | undefined

export function loadLucideIconCatalog(): Promise<Record<string, Loader>> {
  catalogPromise ??= import('lucide-react/dynamicIconImports')
    .then((module) => module.default as unknown as Record<string, Loader>)
    .catch((error: unknown) => {
      catalogPromise = undefined
      throw error
    })
  return catalogPromise
}

export function resolveCustomModeIcon(icon: string): LucideIcon | undefined {
  return ICON_BY_NAME.get(normalizeIconName(icon))
}

export async function loadCustomModeIcon(icon: string): Promise<LucideIcon | undefined> {
  const known = resolveCustomModeIcon(icon)
  if (known) return known
  const catalog = await loadLucideIconCatalog()
  const key = normalizeIconName(icon)
  if (!Object.prototype.hasOwnProperty.call(catalog, key)) return undefined
  return (await catalog[key]()).default
}

interface CustomModeIconProps {
  icon?: string
  className?: string
  color?: string
  size?: number
}

function LazyCustomModeIcon({ icon, className, color, size = 14 }: CustomModeIconProps & { icon: string }) {
  const [loaded, setLoaded] = useState<{ key: string; icon?: LucideIcon } | null>(null)
  useEffect(() => {
    let cancelled = false
    loadCustomModeIcon(icon)
      .then((result) => {
        if (!cancelled) setLoaded({ key: icon, icon: result })
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key: icon })
      })
    return () => {
      cancelled = true
    }
  }, [icon])
  const Resolved = loaded?.key === icon && loaded.icon ? loaded.icon : Puzzle
  return (
    <Resolved
      className={className}
      size={size}
      strokeWidth={ICON_STROKE_WIDTH}
      aria-hidden
      style={color ? { color } : undefined}
    />
  )
}

/**
 * Skill frontmatter `icon` accepts a Project OS icon, any Lucide icon name,
 * or a legacy short glyph.
 */
export function CustomModeIcon({ icon, className, color, size = 14 }: CustomModeIconProps) {
  if (!icon) return null
  const Resolved = resolveCustomModeIcon(icon)
  if (Resolved) {
    return (
      <Resolved
        className={className}
        size={size}
        strokeWidth={ICON_STROKE_WIDTH}
        aria-hidden
        style={color ? { color } : undefined}
      />
    )
  }
  if (/^(lucide:)?[a-z][a-z0-9_-]*$/i.test(icon.trim())) {
    return <LazyCustomModeIcon icon={icon} className={className} color={color} size={size} />
  }
  // Preserve legacy literal glyphs and emoji.
  return (
    <span className={className} aria-hidden style={color ? { color } : undefined}>
      {icon}
    </span>
  )
}
