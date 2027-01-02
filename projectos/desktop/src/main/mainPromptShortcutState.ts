import { ipcMain, type BrowserWindow, type Input } from "electron";

export interface MainPromptShortcutState {
  key: string;
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

const DEFAULT_SHORTCUT: MainPromptShortcutState = {
  key: "j",
  meta: true,
  ctrl: true,
  shift: false,
  alt: false,
};

let currentShortcut: MainPromptShortcutState = { ...DEFAULT_SHORTCUT };
let ipcInstalled = false;

export function getMainPromptShortcut(): MainPromptShortcutState {
  return currentShortcut;
}

export function setMainPromptShortcut(next: Partial<MainPromptShortcutState>): void {
  currentShortcut = {
    key: typeof next.key === "string" && next.key.trim() ? next.key.trim().toLowerCase() : DEFAULT_SHORTCUT.key,
    meta: next.meta !== false,
    ctrl: next.ctrl !== false,
    shift: next.shift === true,
    alt: next.alt === true,
  };
}

export function matchesMainPromptDesktopShortcut(
  input: Pick<Input, "type" | "key" | "meta" | "control" | "shift" | "alt" | "isAutoRepeat">,
  isMac = process.platform === "darwin",
): boolean {
  if (input.type !== "keyDown" || input.isAutoRepeat) return false;
  if (input.key.toLowerCase() !== currentShortcut.key) return false;
  if (Boolean(input.shift) !== currentShortcut.shift || Boolean(input.alt) !== currentShortcut.alt) {
    return false;
  }
  const platformDefault = currentShortcut.meta && currentShortcut.ctrl;
  if (platformDefault) {
    if (isMac) return Boolean(input.meta) && !input.control;
    return Boolean(input.control) && !input.meta;
  }
  return Boolean(input.meta) === currentShortcut.meta && Boolean(input.control) === currentShortcut.ctrl;
}

export function installMainPromptShortcutIpc(): void {
  if (ipcInstalled) return;
  ipcInstalled = true;
  ipcMain.on("main-prompt:set-shortcut", (_event, payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    setMainPromptShortcut(payload as Partial<MainPromptShortcutState>);
  });
}

const forwardedContents = new WeakSet<Electron.WebContents>();

export function forwardMainPromptShortcutFromContents(
  win: BrowserWindow,
  guest: Electron.WebContents,
): void {
  if (forwardedContents.has(guest)) return;
  forwardedContents.add(guest);
  guest.on("before-input-event", (event, input) => {
    if (!matchesMainPromptDesktopShortcut(input)) return;
    event.preventDefault();
    if (!win.isDestroyed()) win.webContents.send("main-prompt:invoke");
  });
}
