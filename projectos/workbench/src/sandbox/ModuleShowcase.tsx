import { SANDBOX_MODULES, type SandboxModuleId, type SandboxUiState } from './fixtures/moduleFixtures'
import styles from './ModuleShowcase.module.css'

interface Props {
  moduleId: SandboxModuleId
  uiState: SandboxUiState
}

/**
 * Lightweight module stage used by Sandbox Control Bar "Module Showcase" mode.
 * Real Workbench overlays / panels are still driven underneath via sample stores;
 * this panel narrates the active fixture surface for designers.
 */
export default function ModuleShowcase({ moduleId, uiState }: Props) {
  const meta = SANDBOX_MODULES.find((module) => module.id === moduleId) ?? SANDBOX_MODULES[0]

  return (
    <section className={styles.stage} data-sandbox-module-showcase={moduleId} data-ui-state={uiState}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Module Showcase</p>
        <h1 className={styles.title}>{meta.label}</h1>
        <p className={styles.desc}>{meta.description}</p>
      </header>

      {uiState === 'loading' ? (
        <div className={styles.skeleton} aria-busy="true" aria-label="Loading">
          <div className={styles.skelBlock} />
          <div className={styles.skelBlock} />
          <div className={`${styles.skelBlock} ${styles.skelNarrow}`} />
        </div>
      ) : null}

      {uiState === 'empty' ? (
        <div className={styles.empty} role="status">
          Empty state — no fixture rows for {meta.label}.
        </div>
      ) : null}

      {uiState === 'error' ? (
        <div className={styles.error} role="alert">
          Error banner sample — {meta.label} failed to hydrate (sandbox only).
        </div>
      ) : null}

      {uiState === 'populated' ? (
        <div className={styles.populated}>
          <p>
            Populated fixtures are applied to the live Workbench sample stores behind this stage.
            Use Full Workbench mode to inspect the real components end-to-end.
          </p>
          <ul className={styles.list}>
            <li>Module: {meta.id}</li>
            <li>State: populated</li>
            <li>Backend: none (in-memory sandbox API)</li>
          </ul>
        </div>
      ) : null}
    </section>
  )
}
