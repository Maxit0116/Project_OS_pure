/**
 * True only for the dedicated Frontend UI Sandbox entry (`npm run dev:sandbox`).
 * Never set in the normal Workbench production / `npm run dev` builds.
 */
export function isSandboxMode(): boolean {
  return (
    import.meta.env.VITE_PROJECTOS_SANDBOX === '1' ||
    import.meta.env.VITE_PROJECTOS_SANDBOX === 'true'
  )
}
