import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  LoopRecoverSettlePanelView,
  countQueuedEvents,
  isConnectorLive,
  queueStatusTone,
} from './LoopRecoverSettlePanel'

const noop = () => undefined

describe('recover/settle helpers', () => {
  it('treats only live_verified connectors as live', () => {
    expect(isConnectorLive('live_verified')).toBe(true)
    expect(isConnectorLive('contract_tested')).toBe(false)
    expect(isConnectorLive('unconfigured')).toBe(false)
    expect(isConnectorLive('disabled_high_risk')).toBe(false)
  })

  it('counts only still-queued events for drain eligibility', () => {
    expect(
      countQueuedEvents([
        {
          dedupeKey: 'a',
          loopId: 'l',
          eventId: 'e1',
          eventType: 't',
          status: 'queued',
          enqueuedAt: '',
        },
        {
          dedupeKey: 'b',
          loopId: 'l',
          eventId: 'e2',
          eventType: 't',
          status: 'drained',
          enqueuedAt: '',
        },
        {
          dedupeKey: 'c',
          loopId: 'l',
          eventId: 'e3',
          eventType: 't',
          status: 'failed',
          enqueuedAt: '',
        },
      ]),
    ).toBe(1)
  })

  it('maps queue status to a tone', () => {
    expect(queueStatusTone('drained')).toBe('succeeded')
    expect(queueStatusTone('failed')).toBe('blocked')
    expect(queueStatusTone('queued')).toBe('pending')
    expect(queueStatusTone('dropped_duplicate')).toBe('pending')
  })
})

describe('LoopRecoverSettlePanelView', () => {
  it('always states the loopback / not-live boundary', () => {
    const html = renderToStaticMarkup(
      <LoopRecoverSettlePanelView
        offlineEventQueue={[]}
        pendingConnectorOps={[]}
        connectorSettleResults={{}}
        recoverBusy={false}
        onRefresh={noop}
        onDrain={noop}
        onSettle={noop}
      />,
    )
    expect(html).toContain('data-loop-recover-settle')
    expect(html).toContain('data-loop-recover-loopback-note')
    expect(
      html.includes('No live SaaS account is connected') ||
        html.includes('未连接任何真实 SaaS 账号'),
    ).toBe(true)
  })

  it('renders auto-settle attention items with retry and skip', () => {
    const html = renderToStaticMarkup(
      <LoopRecoverSettlePanelView
        offlineEventQueue={[]}
        pendingConnectorOps={[]}
        connectorSettleResults={{}}
        recoverBusy={false}
        onRefresh={noop}
        onDrain={noop}
        onSettle={noop}
        attentionItems={[
          {
            kind: 'offline_event',
            status: 'failed',
            id: 'dedupe_fail',
            loopId: 'loop_1',
            eventType: 'loop.schedule.fire',
            message: 'active instance',
            retryable: true,
          },
        ]}
        onRetryAttentionItem={noop}
        onSkipAttentionItem={noop}
      />,
    )
    expect(html).toContain('data-loop-recover-auto-settle-attention')
    expect(html).toContain('data-loop-recover-attention-item')
    expect(html).toContain('data-loop-recover-attention-retry')
    expect(html).toContain('data-loop-recover-attention-skip')
    expect(html).toContain('dedupe_fail')
  })

  it('renders a not-live badge for a contract-tested connector op', () => {
    const html = renderToStaticMarkup(
      <LoopRecoverSettlePanelView
        offlineEventQueue={[]}
        pendingConnectorOps={[
          {
            instanceId: 'inst_1',
            nodeId: 'n_slack',
            vendorId: 'slack',
            displayName: 'Slack',
            capabilityId: 'chat_postMessage',
            queuedAt: '2026-11-10T00:00:00.000Z',
            implStatus: 'implemented_contract',
            liveStatus: 'contract_tested',
          },
        ]}
        connectorSettleResults={{}}
        recoverBusy={false}
        onRefresh={noop}
        onDrain={noop}
        onSettle={noop}
      />,
    )
    expect(html).toContain('data-loop-recover-connector-op')
    expect(html).toContain('data-connector-live="false"')
    expect(html).toContain('contract_tested')
    expect(html).not.toContain('data-connector-live="true"')
  })

  it('surfaces a queued offline event and enables drain', () => {
    const html = renderToStaticMarkup(
      <LoopRecoverSettlePanelView
        offlineEventQueue={[
          {
            dedupeKey: 'event:verification.failed:e1',
            loopId: 'loop_1',
            eventId: 'e1',
            eventType: 'verification.failed',
            status: 'queued',
            enqueuedAt: '2026-11-10T00:00:00.000Z',
          },
        ]}
        pendingConnectorOps={[]}
        connectorSettleResults={{}}
        recoverBusy={false}
        onRefresh={noop}
        onDrain={noop}
        onSettle={noop}
      />,
    )
    expect(html).toContain('data-loop-recover-queue-entry')
    expect(html).toContain('verification.failed')
    expect(html).toContain('data-queue-status="queued"')
    expect(html).toContain('data-loop-recover-queued-count="">1')
  })

  it('shows settle blocked result without claiming live success', () => {
    const html = renderToStaticMarkup(
      <LoopRecoverSettlePanelView
        offlineEventQueue={[]}
        pendingConnectorOps={[
          {
            instanceId: 'inst_2',
            nodeId: 'n_sb',
            vendorId: 'supabase',
            displayName: 'Supabase',
            capabilityId: 'read_rows',
            queuedAt: '2026-11-10T00:00:00.000Z',
            implStatus: 'implemented_contract',
            liveStatus: 'unconfigured',
          },
        ]}
        connectorSettleResults={{
          inst_2: {
            ok: false,
            code: 'auth_missing',
            message: 'credential not in freeze',
            at: '2026-11-10T00:00:01.000Z',
          },
        }}
        recoverBusy={false}
        onRefresh={noop}
        onDrain={noop}
        onSettle={noop}
      />,
    )
    expect(html).toContain('data-loop-recover-settle-result')
    expect(html).toContain('data-settle-ok="false"')
    expect(html).toContain('auth_missing')
    expect(html).toContain('data-connector-live="false"')
  })
})
