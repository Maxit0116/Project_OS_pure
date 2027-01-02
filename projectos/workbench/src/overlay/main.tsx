import { createRoot } from 'react-dom/client'
import { OverlayApp } from './OverlayApp'
import IconProvider from '../components/ui/IconProvider'
import '../styles/tokens.css'
import './overlay.css'

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <IconProvider>
      <OverlayApp />
    </IconProvider>,
  )
}
