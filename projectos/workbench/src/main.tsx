import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles/global.css'
import { installTextareaEdgeResize } from './components/ui/textareaEdgeResize'
import IconProvider from './components/ui/IconProvider'

installTextareaEdgeResize()

const IconPreview = import.meta.env.DEV ? lazy(() => import('./dev/IconPreview')) : null
const showIconPreview =
  IconPreview !== null && new URLSearchParams(window.location.search).get('preview') === 'icons'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconProvider>
      {showIconPreview && IconPreview ? (
        <Suspense fallback={null}>
          <IconPreview />
        </Suspense>
      ) : (
        <App />
      )}
    </IconProvider>
  </StrictMode>,
)
