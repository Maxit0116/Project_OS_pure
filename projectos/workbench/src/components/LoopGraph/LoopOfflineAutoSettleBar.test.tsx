import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LoopOfflineAutoSettleBarView } from './LoopOfflineAutoSettleBar'

const noop = () => undefined

describe('LoopOfflineAutoSettleBarView', () => {
  it('renders the dismissible offline queue banner', () => {
    const html = renderToStaticMarkup(
      <LoopOfflineAutoSettleBarView
        settledCount={2}
        pendingCount={1}
        failedOrConflictCount={1}
        onOpen={noop}
        onDismiss={noop}
      />,
    )
    expect(html).toContain('data-loop-offline-auto-settle-bar')
    expect(html).toContain('data-loop-offline-auto-settle-open')
    expect(html).toContain('data-loop-offline-auto-settle-dismiss')
    expect(
      html.includes('Offline queue') || html.includes('离线队列'),
    ).toBe(true)
  })
})
