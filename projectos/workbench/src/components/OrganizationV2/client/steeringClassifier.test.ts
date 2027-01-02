import { describe, expect, it } from 'vitest'
import { classifySteeringIntent, looksLikeClonePrompt } from './steeringClassifier'

describe('classifySteeringIntent', () => {
  it('classifies live_steer golden phrases', () => {
    expect(classifySteeringIntent('立刻先别改 API')).toBe('live_steer')
    expect(classifySteeringIntent('现在改成先做 UI')).toBe('live_steer')
  })

  it('classifies append golden phrases', () => {
    expect(classifySteeringIntent('做完这个再跑验证')).toBe('append')
    expect(classifySteeringIntent('下一步补测试')).toBe('append')
  })

  it('classifies auto_fork golden phrases', () => {
    expect(classifySteeringIntent('同时开一个 graph UI 分身')).toBe('auto_fork')
    expect(classifySteeringIntent('另开并行后端分身')).toBe('auto_fork')
  })

  it('classifies conflict_gate for contradictory / hard stops', () => {
    expect(classifySteeringIntent('废弃当前进度并违反 forbid_override')).toBe('conflict_gate')
    expect(classifySteeringIntent('突破 hard budget 硬顶继续烧')).toBe('conflict_gate')
  })

  it('detects clone prompts', () => {
    expect(looksLikeClonePrompt('迁移这套规则到新分身并微调')).toBe(true)
    expect(looksLikeClonePrompt('hello world')).toBe(false)
  })
})
