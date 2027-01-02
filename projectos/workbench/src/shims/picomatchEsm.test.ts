import { describe, expect, it } from 'vitest'
import picomatch from './picomatchEsm'

describe('picomatchEsm shim', () => {
  it('supports curried match used by @moeru/eventa', () => {
    const match = picomatch('agent-*')
    expect(match('agent-1')).toBe(true)
    expect(match('other')).toBe(false)
  })

  it('supports direct (pattern, input) form', () => {
    expect(picomatch('hey*', 'hey-pure')).toBe(true)
    expect(picomatch('hey*', 'nope')).toBe(false)
  })
})
