#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import * as lucide from 'lucide-react'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = join(root, 'src')
const violations = []

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\./.test(name)) out.push(full)
  }
  return out
}

function parse(file) {
  const text = readFileSync(file, 'utf8')
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
}

function report(sf, node, message) {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
  violations.push(`${relative(root, sf.fileName)}:${line + 1}  ${message}`)
}

const allowedSizes = new Set([12, 14, 16, 20])
// Existing large empty-state illustration.
const largeIllustrations = new Set(['components/SpatialCaptures/CaptureFolderStack.tsx'])

// Shared concepts must be referenced through the central registry.
const semanticKeys = {
  skills: 'SkillIcon',
  skill: 'SkillIcon',
  skill_list: 'SkillIcon',
  mcp: 'McpIcon',
  mcp_list: 'McpIcon',
  assets: 'AssetIcon',
}

for (const file of walk(src)) {
  const rel = relative(src, file).split('\\').join('/')
  const sf = parse(file)
  const shared = rel.startsWith('components/ui/')
  const icons = new Map()

  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue
    const mod = st.moduleSpecifier.text
    if (/^(@phosphor-icons\/|@heroicons\/|@tabler\/icons|react-icons|@mui\/icons)/.test(mod) && !shared) {
      report(sf, st, `Additional icon libraries must be centralized in components/ui: ${mod}`)
    }
    const isLucide = mod === 'lucide-react'
    if (isLucide || /\/(iconRegistry|customIcons|GithubIcon)$/.test(mod)) {
      const clause = st.importClause
      if (clause?.name) icons.set(clause.name.text, clause.name.text)
      const bindings = clause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          const original = (el.propertyName ?? el.name).text
          if (!shared && ['createLucideIcon', 'LucideProvider', 'icons'].includes(original)) {
            report(sf, el, `${original} is reserved for components/ui`)
          }
          if (/^[A-Z]/.test(original) && (!isLucide || lucide[original])) {
            icons.set(el.name.text, original)
          }
        }
      }
    }
  }

  const navigation = []
  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(sf)
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute)
      const get = (key) => attrs.find((a) => a.name.getText(sf) === key)

      if (
        (rel === 'layout/WorkbenchStageRail.tsx' ||
          rel === 'layout/stageRadial/StageRadialMenu.tsx') &&
        (icons.has(tag) || tag === 'Icon')
      ) {
        const name = get('name')?.initializer
        // Dynamic `name={sector.icon}` is OK in the radial dial; string literals must be view.*.
        if (tag === 'Icon' && name && ts.isStringLiteral(name) && !name.text.startsWith('view.')) {
          report(sf, node, 'Main navigation icons must use <Icon name="view.…" />')
        } else if (tag !== 'Icon' && icons.has(tag)) {
          report(sf, node, 'Main navigation icons must use <Icon name="view.…" />')
        } else if (tag === 'Icon' && name && ts.isStringLiteral(name) && name.text.startsWith('view.')) {
          navigation.push({ node, value: name.text })
        }
      }

      if (icons.has(tag)) {
        for (const attr of attrs) {
          const key = attr.name.getText(sf)
          if (!attr.initializer || !ts.isJsxExpression(attr.initializer)) continue
          const ex = attr.initializer.expression
          if (!ex) continue
          if (key === 'strokeWidth' && ts.isNumericLiteral(ex) && Number(ex.text) !== 1.75) {
            report(sf, attr, `Icon stroke width must be 1.75, found ${ex.text}`)
          }
          if (key === 'size') {
            const check = (x) => {
              if (ts.isNumericLiteral(x)) {
                const value = Number(x.text)
                if (!allowedSizes.has(value) && !(largeIllustrations.has(rel) && value === 28)) {
                  report(sf, x, `Icon size must be 12, 14, 16, or 20, found ${value}`)
                }
              } else if (ts.isConditionalExpression(x)) {
                check(x.whenTrue)
                check(x.whenFalse)
              } else if (ts.isParenthesizedExpression(x)) {
                check(x.expression)
              }
            }
            check(ex)
          }
        }
      }
    }

    if (!shared && ts.isPropertyAssignment(node)) {
      const key = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
        ? node.name.text : ''
      const expected = semanticKeys[key]
      if (expected) {
        const value = node.initializer
        const candidates = []
        if (ts.isIdentifier(value)) candidates.push(value)
        if (ts.isObjectLiteralExpression(value)) {
          for (const p of value.properties) {
            if (ts.isPropertyAssignment(p) && ['icon', 'Icon'].includes(p.name.getText(sf)) &&
                ts.isIdentifier(p.initializer)) candidates.push(p.initializer)
          }
        }
        for (const c of candidates) {
          if (icons.has(c.text) && c.text !== expected) {
            report(sf, c, `'${key}' must use ${expected} from components/ui/iconRegistry`)
          }
        }
      }
    }

    if (rel === 'components/Marketplace/MarketplaceKindRail.tsx' &&
        ts.isVariableDeclaration(node) && node.name.getText(sf) === 'KIND_ICONS' &&
        node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const p of node.initializer.properties) {
        if (ts.isPropertyAssignment(p)) navigation.push({ node: p, value: p.initializer.getText(sf) })
      }
    }

    if (
      rel === 'layout/stageRadial/stageRadialConfig.ts' &&
      ts.isVariableDeclaration(node) &&
      node.name.getText(sf) === 'STAGE_RADIAL_PRIMARY_ICONS' &&
      node.initializer
    ) {
      let init = node.initializer
      if (ts.isSatisfiesExpression(init)) init = init.expression
      if (ts.isAsExpression(init)) init = init.expression
      if (ts.isArrayLiteralExpression(init)) {
        for (const el of init.elements) {
          if (ts.isStringLiteral(el)) {
            if (!el.text.startsWith('view.')) {
              report(sf, el, 'Stage radial primary icons must be view.* registry keys')
            } else {
              navigation.push({ node: el, value: el.text })
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)

  const seen = new Set()
  for (const item of navigation) {
    if (seen.has(item.value)) report(sf, item.node, `Duplicate navigation icon: ${item.value}`)
    seen.add(item.value)
  }
}

// Check the registry itself for distinct main-view icons.
const registry = parse(join(src, 'components/ui/iconRegistry.ts'))
const viewIcons = new Map()
function checkRegistry(node) {
  if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) &&
      node.name.text.startsWith('view.')) {
    const init = node.initializer
    let icon = ''
    if (ts.isCallExpression(init)) icon = init.arguments[0]?.getText(registry) ?? ''
    else if (ts.isObjectLiteralExpression(init)) {
      const p = init.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText(registry) === 'icon')
      if (p && ts.isPropertyAssignment(p)) icon = p.initializer.getText(registry)
    }
    if (viewIcons.has(icon)) report(registry, node, `Duplicate view icon: ${icon}`)
    viewIcons.set(icon, node.name.text)
  }
  ts.forEachChild(node, checkRegistry)
}
checkRegistry(registry)

if (violations.length) {
  console.error(`Found ${violations.length} icon consistency issue(s):\n${violations.join('\n')}`)
  process.exit(1)
}
console.log('Icon consistency check passed.')
