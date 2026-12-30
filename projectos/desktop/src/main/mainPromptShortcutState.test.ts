import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: {
    on: vi.fn(),
  },
  BrowserWindow: vi.fn(),
}));

import {
  matchesMainPromptDesktopShortcut,
  setMainPromptShortcut,
} from "./mainPromptShortcutState.js";

describe("matchesMainPromptDesktopShortcut", () => {
  beforeEach(() => {
    setMainPromptShortcut({ key: "j", meta: true, ctrl: true, shift: false, alt: false });
  });

  it("matches the default Mac chord", () => {
    setMainPromptShortcut({ key: "j", meta: true, ctrl: true, shift: false, alt: false });
    expect(
      matchesMainPromptDesktopShortcut(
        {
          type: "keyDown",
          key: "j",
          meta: true,
          control: false,
          shift: false,
          alt: false,
          isAutoRepeat: false,
        },
        true,
      ),
    ).toBe(true);
  });

  it("matches a customized Control+Shift+P chord", () => {
    setMainPromptShortcut({ key: "p", meta: false, ctrl: true, shift: true, alt: false });
    expect(
      matchesMainPromptDesktopShortcut(
        {
          type: "keyDown",
          key: "p",
          meta: false,
          control: true,
          shift: true,
          alt: false,
          isAutoRepeat: false,
        },
        true,
      ),
    ).toBe(true);
    expect(
      matchesMainPromptDesktopShortcut(
        {
          type: "keyDown",
          key: "j",
          meta: true,
          control: false,
          shift: false,
          alt: false,
          isAutoRepeat: false,
        },
        true,
      ),
    ).toBe(false);
  });
});
