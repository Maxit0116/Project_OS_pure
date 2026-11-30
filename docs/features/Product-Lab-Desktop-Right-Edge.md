# Product Lab — Desktop right-edge panel

**Status**: Implemented (2026-11-30 slice)  
**Scope**: System-desktop Lab rail (not an in-app float). Shares data with the Chat Lab Card.

## Interaction

| Affordance | Behavior |
|------------|----------|
| Lab Card **Jump to app desktop** | Resolves the in-development surface, focuses it, presents the Overlay Lab rail, one-shot expands the panel |
| Right-edge hot zone (18px) | Hover reveals the Lab panel; leave panel + hot zone collapses after 280ms (unless pinned) |
| Pin | Keeps the panel open while switching windows on the same desktop; session-ephemeral |
| Unpin | Returns to hover-to-reveal |
| Pointer hit-testing | Overlay stays click-through except over the edge/drawer (`setIgnoreMouseEvents` + `data-lab-desktop-hit`); panel clicks never pass through to the covered desktop |
| Checklist | Add / edit / delete items by default; checkboxes only when acceptance or review is needed |
| StencilLibrary | Same Overlay right edge — Lab and Stencil must not expand at once |

## Shared data source

Workbench `productLabStore` is authoritative. `LabDesktopBridgeHost` publishes snapshots to the Overlay via `lab-desktop:*` IPC; Overlay mutations return as commands. Checklist edits, notes, and findings stay in sync both ways.

## macOS Space jump — reachable behavior (honest)

Electron cannot address Spaces by id. This slice does **not** fake a Space switch.

| Surface | What jump does | `switchedSpace` |
|---------|----------------|-----------------|
| External host (Xcode / Simulator / Android Studio / last Spatial Pin host) | `open -b <bundleId>` or AppleScript `activate` so macOS can move to that app’s Space | `true` only if activation succeeds |
| In-process Browser preview | Focuses the Project OS main window + Browser tab | `false` (no separate Space) |
| Unknown / failed activation / non-desktop / non-macOS | Failure detail on the Lab Card; no success claim | `false` |

### Platform limits / gaps

1. **No Space API** — Activation of the host app is the reachable Space switch.
2. **Permissions** — Automation / Accessibility denials are reported as `permission_denied`, not success.
3. **Fullscreen / Mission Control** — Host activation usually works; if the OS refuses, we surface the error.
4. **Web Lab** — Preview lives inside Project OS; jump focuses Browser, does not invent a Space.
5. **Linux / Windows desktop shell** — Host activation is macOS-only; web fallback still focuses Browser when available.
6. **Stencil coexistence** — During Spatial Pin capture, Lab and Stencil share the right edge with mutual exclusion; Lab-rail-only mode hides capture chrome.

## Implementation anchors

| Layer | Path |
|-------|------|
| Panel controller (pin / hover / auto-expand) | `workbench/src/components/ProductLab/labDesktopPanelController.ts` |
| Jump decision | `workbench/src/components/ProductLab/jumpToLabDevSurface.ts` |
| Overlay UI | `workbench/src/components/ProductLab/LabDesktopPanel.tsx` |
| Workbench bridge | `workbench/src/components/ProductLab/LabDesktopBridgeHost.tsx` |
| Overlay shell (minimal) | `workbench/src/overlay/OverlayApp.tsx`, `desktop/src/main/createOverlayWindow.ts` |
| IPC | `desktop/src/main/registerLabDesktop.ts`, preload `labDesktop` |
