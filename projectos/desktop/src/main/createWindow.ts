import { app, BrowserWindow, screen, shell, systemPreferences } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyWindowBrandIcon, loadAppBrandIcon } from './appBrandIcon.js'
import {
  disposeStreamSubscriptionsForWebContents,
} from './registerProjectOsIpc.js'
import { disposeTerminalForWebContents } from './terminal/registerTerminalIpc.js'
import { macTrafficLightPosition, applyMacTrafficLightPosition } from './macTitleBarChrome.js'
import {
  DEFAULT_MAIN_WINDOW_HEIGHT,
  DEFAULT_MAIN_WINDOW_WIDTH,
  installMainWindowBoundsBehavior,
  resolveInitialMainWindowBounds,
} from './mainWindowBounds.js'
import { installBrowserWebviewPolicy } from './browser/browserWebviewPolicy.js'
import { openAllowedExternalUrlInBackground } from './externalUrlPolicy.js'
import {
  installMainWindowNavigationGuard,
  installMainWindowSessionSecurity,
} from './mainWindowSecurity.js'
import { installRendererResourceCleanup } from './rendererResourceLifecycle.js'
import {
  installTrustedHostRendererAuthority,
} from './ipcSenderTrust.js'
import {
  forgetWorkspaceWindow,
  setInitialWorkspacePath,
} from './workspaceWindowRegistry.js'

const MAIN_WINDOW_REVEAL_FALLBACK_MS = 2_000

export function createMainWindow(initialWorkspacePath?: string): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const trafficLightPosition = macTrafficLightPosition()
  const rendererPath = join(__dirname, '../renderer/index.html')
  const developmentRendererUrl = !app.isPackaged
    ? process.env['ELECTRON_RENDERER_URL']
    : undefined
  const allowedDocumentUrl = developmentRendererUrl
    ? new URL(developmentRendererUrl).toString()
    : pathToFileURL(rendererPath).toString()
  const requestedWidth = Number(process.env.PROJECTOS_WINDOW_WIDTH)
  const requestedHeight = Number(process.env.PROJECTOS_WINDOW_HEIGHT)
  const fallbackWorkArea = {
    x: 0,
    y: 0,
    width: DEFAULT_MAIN_WINDOW_WIDTH,
    height: DEFAULT_MAIN_WINDOW_HEIGHT,
  }
  const initialWorkArea =
    typeof screen?.getCursorScreenPoint === 'function' &&
    typeof screen?.getDisplayNearestPoint === 'function'
      ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      : fallbackWorkArea
  const initialBounds = resolveInitialMainWindowBounds(initialWorkArea, {
    width: requestedWidth,
    height: requestedHeight,
  })
  // macOS Stage Manager / Dock read Electron.app's bundle icon only. Passing
  // BrowserWindow.icon / setIcon here can leave a stale non-Electron badge.
  const brandIcon = isMac ? null : loadAppBrandIcon()
  const win = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: initialBounds.minWidth,
    minHeight: initialBounds.minHeight,
    show: false,
    ...(brandIcon ? { icon: brandIcon } : {}),
    ...(isMac
      ? {
          titleBarStyle: 'hidden' as const,
          trafficLightPosition,
        }
      : {}),
    backgroundColor: '#181818',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  })
  if (!isMac) {
    applyWindowBrandIcon(win, brandIcon)
  }

  const webContentsId = win.webContents.id
  if (initialWorkspacePath) {
    setInitialWorkspacePath(webContentsId, initialWorkspacePath)
  }

  installBrowserWebviewPolicy(win)
  installMainWindowNavigationGuard(win.webContents, allowedDocumentUrl)
  installMainWindowSessionSecurity(
    win.webContents.session,
    allowedDocumentUrl,
    app.isPackaged,
  )
  const disposeTrustedHostAuthority = installTrustedHostRendererAuthority(
    win.webContents,
    allowedDocumentUrl,
  )
  const disposeRendererResources = () => {
    disposeStreamSubscriptionsForWebContents(win.webContents)
    disposeTerminalForWebContents(win.webContents.id)
  }
  installRendererResourceCleanup(win.webContents, disposeRendererResources)

  const applyTrafficLightPosition = () => {
    try {
      applyMacTrafficLightPosition(win, win.isFullScreen())
    } catch {
      // Title-bar button positioning is cosmetic; never crash on resize.
    }
  }

  let revealFallback: NodeJS.Timeout | undefined
  const revealWindow = () => {
    if (revealFallback) {
      clearTimeout(revealFallback)
      revealFallback = undefined
    }
    if (win.isDestroyed() || win.isVisible()) return
    applyTrafficLightPosition()
    win.show()
  }

  win.on('ready-to-show', revealWindow)
  win.webContents.once('did-finish-load', revealWindow)
  revealFallback = setTimeout(revealWindow, MAIN_WINDOW_REVEAL_FALLBACK_MS)

  win.on('resize', applyTrafficLightPosition)
  win.on('focus', () => {
    win.webContents.send('window:focusChange', true)
  })
  win.on('blur', () => {
    win.webContents.send('window:focusChange', false)
  })
  win.on('minimize', () => {
    win.webContents.send('window:focusChange', false)
  })
  win.on('restore', () => {
    win.webContents.send('window:focusChange', win.isFocused())
  })
  win.on('hide', () => {
    win.webContents.send('window:focusChange', false)
  })
  win.on('show', () => {
    win.webContents.send('window:focusChange', win.isFocused())
  })
  win.on('enter-full-screen', () => {
    applyMacTrafficLightPosition(win, true)
    win.webContents.send('window:fullScreenChange', true)
  })
  win.on('leave-full-screen', () => {
    applyMacTrafficLightPosition(win, false)
    win.webContents.send('window:fullScreenChange', false)
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    openAllowedExternalUrlInBackground(url, (externalUrl) => shell.openExternal(externalUrl))
    return { action: 'deny' }
  })

  const boundsController = installMainWindowBoundsBehavior(
    win,
    {
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
    },
    {
      isMac,
      getWorkAreaForBounds: (bounds) =>
        typeof screen?.getDisplayMatching === 'function'
          ? screen.getDisplayMatching(bounds).workArea
          : initialWorkArea,
      getMacDoubleClickAction: () =>
        isMac && typeof systemPreferences?.getUserDefault === 'function'
          ? systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string')
          : 'Maximize',
      subscribeDisplayMetricsChanged: (listener) => {
        if (
          typeof screen?.on !== 'function' ||
          typeof screen?.removeListener !== 'function'
        ) {
          return () => {}
        }
        screen.on('display-metrics-changed', listener)
        return () => {
          screen.removeListener('display-metrics-changed', listener)
        }
      },
    },
  )

  win.on('close', () => {
    disposeRendererResources()
  })
  win.on('closed', () => {
    boundsController.dispose()
    forgetWorkspaceWindow(webContentsId)
    if (revealFallback) {
      clearTimeout(revealFallback)
      revealFallback = undefined
    }
    disposeTrustedHostAuthority()
  })

  if (developmentRendererUrl) {
    win.loadURL(allowedDocumentUrl)
  } else {
    win.loadFile(rendererPath)
  }

  return win
}
