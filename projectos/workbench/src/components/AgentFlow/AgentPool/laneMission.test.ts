import { describe, expect, it } from 'vitest'
import { isThinFollowUp, projectLaneMission } from './laneMission'

describe('projectLaneMission', () => {
  it('keeps the earlier task when the latest prompt only approves the plan', () => {
    const mission = projectLaneMission({
      userPrompts: [
        'Login heading is unclear and cookie path should stay /. Give me a plan first.',
        'Plan looks good. Implement it.',
      ],
      followUpLabel: 'Follow the confirmed plan',
    })
    expect(mission.thinFollowUp).toBe(true)
    expect(mission.brief).toMatch(/Login heading is unclear/)
    expect(mission.brief).toMatch(/Follow the confirmed plan/)
    expect(mission.sourceTurns).toHaveLength(2)
  })

  it('keeps the earlier Chinese task and marks a confirmed-plan follow-up', () => {
    const mission = projectLaneMission({
      userPrompts: [
        '登录页标题太含糊，cookie path 要保持 /，先给我方案。',
        '方案可以，按这个实现。',
      ],
      followUpLabel: '按已确认方案',
    })
    expect(mission.thinFollowUp).toBe(true)
    expect(mission.brief).toMatch(/登录页标题太含糊/)
    expect(mission.brief).toMatch(/按已确认方案/)
  })

  it('uses a substantive latest prompt as the current task', () => {
    const mission = projectLaneMission({
      userPrompts: ['Fix the flaky auth test in lib/session.ts and keep cookie path /'],
    })
    expect(mission.thinFollowUp).toBe(false)
    expect(mission.brief).toContain('lib/session.ts')
  })

  it('falls back without inventing a prompt', () => {
    const mission = projectLaneMission({
      userPrompts: [],
      fallbacks: ['', 'Map auth ownership edges'],
      emptyLabel: 'No task brief yet',
    })
    expect(mission.brief).toBe('Map auth ownership edges')
  })

  it('treats short Chinese approvals as thin follow-ups', () => {
    expect(isThinFollowUp('按这个方案实现')).toBe(true)
    expect(isThinFollowUp('登录页标题太含糊，先给我方案')).toBe(false)
  })
})
