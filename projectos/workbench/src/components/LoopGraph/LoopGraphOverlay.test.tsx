import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { GraphOverlayFrame } from '../GraphOverlay/GraphOverlayFrame'
import LoopGraphOverlay from './LoopGraphOverlay'
import { sessionGraphShieldInsets } from '@contracts/index'

describe('LoopGraphOverlay', () => {
  it('keeps the organization canvas mounted when the Organization tab is inactive', () => {
    useWorkbenchStore.setState({ centerTab: 'function-map' })
    useChatSessionStore.setState({ loopGraphOpen: false, canvasOverlay: 'none' })
    const html = renderToStaticMarkup(<LoopGraphOverlay />)
    // CenterPanel hides the slot with CSS; returning null here would remount and
    // drop in-progress authoring when the tab becomes active again.
    expect(html).toContain('data-organization-canvas')
    expect(html).not.toContain('data-organization-level')
  })

  it('reuses the shared overlay frame insets', () => {
    const shield = sessionGraphShieldInsets({
      leftOpen: true,
      rightOpen: false,
      terminalOpen: false,
      leftWidth: 200,
      rightWidth: 300,
      terminalHeight: 240,
    })
    const html = renderToStaticMarkup(
      <GraphOverlayFrame shield={shield} resizing={false} label="Loop graph">
        <p>loop</p>
      </GraphOverlayFrame>,
    )
    expect(html).toContain('data-graph-overlay-shield')
    expect(html).toContain('data-graph-overlay-card')
    expect(html).toContain('left:200px')
  })
})
