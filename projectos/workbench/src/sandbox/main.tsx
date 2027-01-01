import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../styles/global.css'
import { installTextareaEdgeResize } from '../components/ui/textareaEdgeResize'
import IconProvider from '../components/ui/IconProvider'
import SandboxApp from './SandboxApp'

installTextareaEdgeResize()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconProvider>
      <SandboxApp />
    </IconProvider>
  </StrictMode>,
)
