#!/usr/bin/env node
/**
 * Guard: no coloured "side accent bars" in workbench CSS modules.
 *
 * Product rule (tech theme): status / selection / quote / error are NOT expressed
 * with a 2–4px coloured strip on the left edge of a card or row. Use instead:
 *   - status      → leading dot / icon badge + label
 *   - selection   → background tint (+ 1px inset ring)
 *   - quote/block → muted surface, 6px radius
 *   - error/warn  → tinted 1px border + subtle fill + icon
 *
 * Allowed: `border-left: 1px solid …` (panel dividers), neutral blockquote rules,
 * and lines carrying `/* accent-bar-ok *\/`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('..', import.meta.url)), 'src')

const RULES = [
  {
    name: 'inset side bar (box-shadow: inset Npx 0 0 …)',
    re: /box-shadow\s*:\s*inset\s+-?[2-9]px\s+0\s+0\b/,
  },
  {
    name: 'thick coloured border-left (>=2px)',
    re: /border-left\s*:\s*[2-9](\.\d+)?px\s+solid\s+(?!var\(--tech-border(-strong)?[,)])/,
  },
]

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules') continue
      walk(full, out)
    } else if (name.endsWith('.css')) {
      out.push(full)
    }
  }
  return out
}

const violations = []
for (const file of walk(root)) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (line.includes('accent-bar-ok')) return
      for (const rule of RULES) {
        if (rule.re.test(line)) {
          violations.push(`${relative(root, file)}:${i + 1}  ${rule.name}\n    ${line.trim()}`)
        }
      }
    })
}

if (violations.length > 0) {
  console.error(`Found ${violations.length} coloured side-bar style(s):\n`)
  console.error(violations.join('\n'))
  process.exit(1)
}
console.log('check-accent-bars: OK')
