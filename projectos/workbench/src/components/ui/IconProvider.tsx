import type { ReactNode } from 'react'
import { LucideProvider } from 'lucide-react'
import { ICON_STROKE_WIDTH } from './iconRegistry'

export default function IconProvider({ children }: { children: ReactNode }) {
  return <LucideProvider strokeWidth={ICON_STROKE_WIDTH}>{children}</LucideProvider>
}
