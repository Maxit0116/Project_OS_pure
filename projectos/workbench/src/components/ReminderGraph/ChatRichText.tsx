import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CircleDot, Copy, GitCommit, GitPullRequest } from 'lucide-react'
import { useI18n } from '../../i18n'
import { githubAvatarUrl, githubProfileUrl } from '../../notifications/chatIdentity'
import { identityForHandle, mentionsSelf } from '../../notifications/chatMentions'
import {
  githubEntityHref,
  parseRichText,
  type RichInline,
} from '../../notifications/chatRichText'
import styles from './ChatRichText.module.css'

interface Props {
  body: string
  /** Repo used to resolve bare `#123` / commit references. */
  repoKey?: string
  /** Case-insensitive search term to highlight inside plain text. */
  highlight?: string
}

function highlightText(text: string, query: string | undefined, keyPrefix: string): ReactNode {
  const q = query?.trim()
  if (!q) return text
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  const parts: ReactNode[] = []
  let cursor = 0
  let hit = lower.indexOf(needle, cursor)
  let n = 0
  while (hit !== -1) {
    if (hit > cursor) parts.push(text.slice(cursor, hit))
    parts.push(
      <mark key={`${keyPrefix}-${n}`} className={styles.mark}>
        {text.slice(hit, hit + needle.length)}
      </mark>,
    )
    n += 1
    cursor = hit + needle.length
    hit = lower.indexOf(needle, cursor)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function CodeBlock({ lang, text, highlight }: { lang?: string; text: string; highlight?: string }) {
  const { ts } = useI18n()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = () => {
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopied(true)
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setCopied(false), 1500)
      },
      () => undefined,
    )
  }

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHead}>
        <span className={styles.codeLang}>{lang ?? ''}</span>
        <button
          type="button"
          className={styles.copyBtn}
          onClick={copy}
          aria-label={ts('notificationCenter.chat.copyCode')}
        >
          {copied ? (
            <Check size={12} strokeWidth={1.75} aria-hidden />
          ) : (
            <Copy size={12} strokeWidth={1.75} aria-hidden />
          )}
          {copied ? ts('notificationCenter.chat.codeCopied') : ts('notificationCenter.chat.copyCode')}
        </button>
      </div>
      <pre className={styles.pre}>
        <code>{highlightText(text, highlight, 'code')}</code>
      </pre>
    </div>
  )
}

export default function ChatRichText({ body, repoKey, highlight }: Props) {
  const { ts } = useI18n()
  const blocks = parseRichText(body)

  const renderInline = (nodes: RichInline[], path: string): ReactNode =>
    nodes.map((node, index) => {
      const key = `${path}.${index}`
      switch (node.t) {
        case 'text':
          return <Fragment key={key}>{highlightText(node.text, highlight, key)}</Fragment>
        case 'code':
          return (
            <code key={key} className={styles.inlineCode}>
              {highlightText(node.text, highlight, key)}
            </code>
          )
        case 'bold':
          return <strong key={key}>{renderInline(node.children, key)}</strong>
        case 'italic':
          return <em key={key}>{renderInline(node.children, key)}</em>
        case 'link':
          return (
            <a key={key} className={styles.link} href={node.href} target="_blank" rel="noopener noreferrer">
              {highlightText(node.text, highlight, key)}
            </a>
          )
        case 'mention': {
          const identity = identityForHandle(node.handle)
          if (!identity) return <Fragment key={key}>{highlightText(node.text, highlight, key)}</Fragment>
          const self = mentionsSelf(node.text)
          const content = (
            <>
              {identity.githubLogin ? (
                <img
                  className={styles.mentionAvatar}
                  src={githubAvatarUrl(identity.githubLogin, 32)}
                  alt=""
                  width={14}
                  height={14}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  onError={(event) => {
                    event.currentTarget.style.display = 'none'
                  }}
                />
              ) : null}
              {highlightText(node.text, highlight, key)}
            </>
          )
          const className = `${styles.mention} ${self ? styles.mentionSelf : ''}`
          return identity.githubLogin ? (
            <a
              key={key}
              className={className}
              href={githubProfileUrl(identity.githubLogin)}
              target="_blank"
              rel="noopener noreferrer"
              title={identity.displayName}
            >
              {content}
            </a>
          ) : (
            <span key={key} className={className} title={identity.displayName}>
              {content}
            </span>
          )
        }
        case 'issue':
        case 'commit': {
          const href = githubEntityHref(node, repoKey)
          const Icon =
            node.t === 'commit' ? GitCommit : node.kind === 'pull' ? GitPullRequest : CircleDot
          const inner = (
            <>
              <Icon size={12} strokeWidth={1.75} aria-hidden />
              {node.text}
            </>
          )
          return href ? (
            <a
              key={key}
              className={styles.entity}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={ts('notificationCenter.chat.openOnGithubEntity')}
            >
              {inner}
            </a>
          ) : (
            <span key={key} className={styles.entity}>
              {inner}
            </span>
          )
        }
      }
    })

  return (
    <div className={styles.root}>
      {blocks.map((block, index) =>
        block.t === 'code' ? (
          <CodeBlock key={index} lang={block.lang} text={block.text} highlight={highlight} />
        ) : (
          <p key={index} className={styles.para}>
            {renderInline(block.children, String(index))}
          </p>
        ),
      )}
    </div>
  )
}
