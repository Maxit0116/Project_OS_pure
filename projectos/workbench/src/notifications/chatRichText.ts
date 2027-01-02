export type RichInline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'bold'; children: RichInline[] }
  | { t: 'italic'; children: RichInline[] }
  | { t: 'link'; href: string; text: string }
  | { t: 'mention'; handle: string; text: string }
  | { t: 'issue'; number: number; repo?: string; kind: 'pull' | 'issue'; href?: string; text: string }
  | { t: 'commit'; sha: string; repo?: string; href?: string; text: string }

export type RichBlock =
  | { t: 'code'; lang?: string; text: string }
  | { t: 'para'; children: RichInline[] }

const FENCE = /```([A-Za-z0-9_+-]*)[ \t]*\n?([\s\S]*?)```/g

/** Split a body into fenced code blocks and paragraphs of inline content. */
export function parseRichText(body: string): RichBlock[] {
  const blocks: RichBlock[] = []
  let last = 0
  for (const match of body.matchAll(FENCE)) {
    const index = match.index ?? 0
    pushPara(blocks, body.slice(last, index))
    blocks.push({
      t: 'code',
      lang: match[1] || undefined,
      text: (match[2] ?? '').replace(/\n$/, ''),
    })
    last = index + match[0].length
  }
  pushPara(blocks, body.slice(last))
  return blocks
}

function pushPara(blocks: RichBlock[], text: string): void {
  // Trim only the newline that borders a code block; keep intentional inner spacing.
  const trimmed = text.replace(/^\n+/, '').replace(/\n+$/, '')
  if (!trimmed) return
  blocks.push({ t: 'para', children: parseInline(trimmed) })
}

const GITHUB_URL =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues|commit)\/([0-9a-fA-F]+)(?:[/?#][^\s]*)?$/

function looksLikeSha(token: string): boolean {
  return /[0-9]/.test(token) && /[a-f]/.test(token)
}

// Order matters: earlier alternatives win at the same index.
const INLINE = new RegExp(
  [
    '`([^`\\n]+)`', // 1 inline code
    '\\*\\*([^*\\n]+)\\*\\*', // 2 bold
    '(?<![\\w*])\\*([^*\\s][^*\\n]*)\\*(?!\\w)', // 3 italic
    '(https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?\\])\'"])', // 4 url
    '([\\w.-]+\\/[\\w.-]+)#(\\d{1,7})\\b', // 5,6 owner/repo#123
    '(?<![\\w&#/])#(\\d{1,7})\\b', // 7 #123
    `(?<![\\w@/])@([A-Za-z0-9][A-Za-z0-9-]{0,38})`, // 8 mention
    '(?<![\\w/#-])([0-9a-f]{7,40})(?![\\w-])', // 9 commit sha
  ].join('|'),
  'g',
)

export function parseInline(text: string): RichInline[] {
  const out: RichInline[] = []
  let last = 0
  const pushText = (value: string) => {
    if (value) out.push({ t: 'text', text: value })
  }

  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0
    const [full, code, bold, italic, url, repo, repoNum, num, mention, sha] = match
    let node: RichInline | null = null

    if (code !== undefined) {
      node = { t: 'code', text: code }
    } else if (bold !== undefined) {
      node = { t: 'bold', children: parseInline(bold) }
    } else if (italic !== undefined) {
      node = { t: 'italic', children: parseInline(italic) }
    } else if (url !== undefined) {
      const gh = GITHUB_URL.exec(url)
      if (gh) {
        const [, ghRepo, ghKind, ghId] = gh
        node =
          ghKind === 'commit'
            ? { t: 'commit', sha: ghId!, repo: ghRepo, href: url, text: `${ghRepo}@${ghId!.slice(0, 7)}` }
            : /^\d+$/.test(ghId!)
              ? {
                  t: 'issue',
                  number: Number(ghId),
                  repo: ghRepo,
                  kind: ghKind === 'pull' ? 'pull' : 'issue',
                  href: url,
                  text: `${ghRepo}#${ghId}`,
                }
              : { t: 'link', href: url, text: url }
      } else {
        node = { t: 'link', href: url, text: url }
      }
    } else if (repo !== undefined && repoNum !== undefined) {
      node = { t: 'issue', number: Number(repoNum), repo, kind: 'issue', text: `${repo}#${repoNum}` }
    } else if (num !== undefined) {
      node = { t: 'issue', number: Number(num), kind: 'issue', text: `#${num}` }
    } else if (mention !== undefined) {
      node = { t: 'mention', handle: mention, text: `@${mention}` }
    } else if (sha !== undefined) {
      if (looksLikeSha(sha)) node = { t: 'commit', sha, text: sha.slice(0, 7) }
    }

    if (!node) continue // e.g. a plain word that merely looks like hex
    pushText(text.slice(last, index))
    out.push(node)
    last = index + full!.length
  }
  pushText(text.slice(last))
  return out
}

/** True if the body contains commit / issue / PR references (drives "open in GitHub Graph"). */
export function hasGithubEntities(body: string): boolean {
  const walk = (nodes: RichInline[]): boolean =>
    nodes.some((node) => {
      if (node.t === 'issue' || node.t === 'commit') return true
      if (node.t === 'bold' || node.t === 'italic') return walk(node.children)
      return false
    })
  return parseRichText(body).some((block) => block.t === 'para' && walk(block.children))
}

export function githubEntityHref(
  node: Extract<RichInline, { t: 'issue' | 'commit' }>,
  fallbackRepo?: string,
): string | undefined {
  if (node.href) return node.href
  const repo = node.repo ?? fallbackRepo
  if (!repo) return undefined
  return node.t === 'commit'
    ? `https://github.com/${repo}/commit/${node.sha}`
    : `https://github.com/${repo}/issues/${node.number}`
}
