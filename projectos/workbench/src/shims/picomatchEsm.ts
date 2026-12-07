/**
 * ESM default-export shim for `picomatch`.
 *
 * `@sherpaw/kws` → `@moeru/eventa` does `import isGlobMatch from "picomatch"`.
 * Upstream picomatch is CJS-only. When `@sherpaw/kws` is in `optimizeDeps.exclude`
 * (required for Worker + WASM `import.meta.url`), Vite serves that graph raw and
 * the default import throws — blank / black renderer.
 *
 * Alias `picomatch` → this module in Vite configs. Implements the curried
 * `picomatch(pattern)(input)` shape eventa uses for MatchExpression.
 */

type PicoOptions = Record<string, unknown>

type PicoMatcher = ((input: string) => boolean) & {
  state?: unknown
}

interface PicoMatch {
  (pattern: string, test: string, options?: PicoOptions): boolean
  (pattern: string, options?: PicoOptions): PicoMatcher
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&')
}

/** Minimal glob → RegExp (`*`, `?`, `**`); enough for eventa match expressions. */
function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '*' && pattern[i + 1] === '*') {
      source += '.*'
      i += 1
      if (pattern[i + 1] === '/') i += 1
      continue
    }
    if (ch === '*') {
      source += '[^/]*'
      continue
    }
    if (ch === '?') {
      source += '[^/]'
      continue
    }
    source += escapeRegExpLiteral(ch)
  }
  return new RegExp(`^${source}$`)
}

function makeMatcher(pattern: string): PicoMatcher {
  const re = globToRegExp(pattern)
  const matcher: PicoMatcher = (input: string) => re.test(input)
  return matcher
}

const picomatch = ((
  pattern: string,
  testOrOptions?: string | PicoOptions,
  _options?: PicoOptions,
): boolean | PicoMatcher => {
  if (typeof testOrOptions === 'string') {
    return makeMatcher(pattern)(testOrOptions)
  }
  return makeMatcher(pattern)
}) as PicoMatch

export default picomatch
