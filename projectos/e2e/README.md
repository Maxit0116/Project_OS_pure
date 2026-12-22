# Project OS — Playwright Electron E2E (Wave 3D scaffold)

Standalone Playwright suite for the **desktop Electron** app. It is **not** part of Graph CI and is excluded from `vitest` discovery (`projectos/vitest.config.ts` + CI `--exclude '**/e2e/**'`).

## Flows covered

| Spec | Flow |
| --- | --- |
| `specs/01-app-launch-workspace.spec.ts` | App launch & workspace open |
| `specs/02-agent-edit-apply.spec.ts` | Agent code edit & apply |
| `specs/03-restart-pending-decisions.spec.ts` | Restart recovery of pending decisions |
| `specs/04-loops-offline-settle.spec.ts` | Loops offline queue recover & settle |

Specs that need a live model stub, seeded user-data, or a packed offline queue call `test.skip(true, …)` until those fixtures exist. Launch / welcome checks run whenever `PROJECTOS_ELECTRON_APP` is set. Contract-reminder tests in specs 03–04 run without Electron so `npm test` stays meaningful in CI-like environments.

## Prerequisites

1. Node 22+
2. A **built** Project OS Electron binary (dev `electron-vite` output or `dist:mac` / unpacked app)
3. Optional: a disposable workspace path and isolated user-data directory

### Build the desktop app (macOS example)

```bash
cd projectos/desktop
npm ci
npm run build
# Unpacked / packaged paths after dist:
#   npm run dist:mac
#   → release/mac-arm64/Project OS.app/Contents/MacOS/Project OS
#   → release/mac/Project OS.app/Contents/MacOS/Project OS   (x64)
```

For a **dev** electron-vite binary, point `PROJECTOS_ELECTRON_APP` at the Electron executable used by `npm run preview` / `dev` (platform-specific under `node_modules/electron/dist/…`) **and** pass the compiled main entry the same way your local preview does. Prefer a packaged app for stable E2E.

## Install

```bash
cd projectos/e2e
npm ci   # uses the committed package-lock.json
# Optional (Chromium helpers); Electron launch uses PROJECTOS_ELECTRON_APP:
# npm run install:browsers
```

From the projectos package (script entry only):

```bash
cd projectos
npm run test:e2e:typecheck
npm run test:e2e
```

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `PROJECTOS_ELECTRON_APP` | **Yes** to run (not for typecheck) | Absolute path to the Electron / app binary |
| `PROJECTOS_E2E_WORKSPACE` | No | Workspace path; also set as `PROJECTOS_INITIAL_WORKSPACE` for the app |
| `PROJECTOS_E2E_USER_DATA_DIR` | No | Isolated user-data for restart / pending-decision flows |
| `PROJECTOS_E2E` | Set by fixture | Marks the process as under E2E |

Without `PROJECTOS_ELECTRON_APP`, Playwright skips the Electron-backed tests (so CI and local typecheck stay green).

## Commands

```bash
# Typecheck the scaffold (always run this; no Electron required)
cd projectos/e2e && npm run typecheck

# Run all specs (skips if PROJECTOS_ELECTRON_APP unset)
export PROJECTOS_ELECTRON_APP="/absolute/path/to/Project OS.app/Contents/MacOS/Project OS"
export PROJECTOS_E2E_WORKSPACE="/absolute/path/to/a/disposable/repo"
cd projectos/e2e && npm test

# Headed
cd projectos/e2e && npm run test:headed

# Single flow
cd projectos/e2e && npx playwright test specs/01-app-launch-workspace.spec.ts
```

From `projectos/`:

```bash
PROJECTOS_ELECTRON_APP=… npm run test:e2e
npm run test:e2e:typecheck
```

## Layout

```text
e2e/
  fixtures/electron.ts   # launch helper + skipWithoutElectronApp
  helpers/selectors.ts   # shared locators
  specs/*.spec.ts        # four core flows
  playwright.config.ts
  tsconfig.json
  package.json
```

## Isolation from unit tests

- Vitest exclude: `**/e2e/**` in `projectos/vitest.config.ts` and Graph CI jobs
- Own `package.json` / lockfile — does not change workbench or desktop lockfiles
- Spec files use Playwright (`*.spec.ts` under `e2e/specs` only); do not import them from vitest suites
