# Product Lab — Desktop right-edge panel

**Status**: Implemented (idle / explicit dismiss slice)  
**Scope**: System-desktop Lab rail (not an in-app float). Shares data with the Chat Lab Card.

Lab **session** lifetime and desktop **rail occupancy** are separate:

- An active Lab session keeps findings, checklist, and the Chat Lab Card.
- The system right-edge Overlay is mapped only while the rail is **armed**.
- Starting Lab, restoring a workspace, or leaving the rail idle does **not** keep the 18px hot zone alive.

## Interaction

| Affordance | Behavior |
|------------|----------|
| Top-bar Lab / restored session | Chat Lab Card only. Desktop rail stays dormant. |
| Lab Card **Jump to app desktop** | Resolves the in-development surface; on success arms the Overlay rail and one-shot expands the panel |
| Lab Card **Open desktop rail** | Arms the right-edge hot zone without ending the session |
| Right-edge hot zone (18px) | Hover reveals the Lab panel; leave panel + hot zone collapses after 280ms (unless pinned) |
| Pin | Keeps the panel open while switching windows; idle cap 5 minutes still retracts the rail |
| Unpin | Returns to hover-to-reveal while the rail remains armed |
| Idle 90s (unpinned) | Retracts hot zone + Overlay. Session records stay. Pointer on the right edge no longer opens Lab. |
| Lab Card / panel **Hide desktop rail** | Same retract as idle dismiss. Session stays active. |
| End Lab Card | Session `ended`; rail retracts; persisted findings remain on the ended session |
| Pointer hit-testing | Overlay stays click-through except over the edge/drawer (`setIgnoreMouseEvents` + `data-lab-desktop-hit`); panel clicks never pass through to the covered desktop |
| Checklist | Add / edit / delete items by default; checkboxes only when acceptance or review is needed |
| StencilLibrary | Same Overlay right edge — Lab and Stencil must not expand at once |

Idle timing pauses while a drawer field is focused. Pointer hover, pin, notes, and checklist edits refresh the idle clock.

## Shared data source

Workbench `productLabStore` is authoritative. `LabDesktopBridgeHost` publishes snapshots to the Overlay via `lab-desktop:*` IPC; Overlay mutations return as commands. Checklist edits, notes, and findings stay in sync both ways. `desktopPanel.armed` is session-ephemeral and is not written to `.projectos/lab/`.

## macOS Space jump — reachable behavior (honest)

Electron cannot address Spaces by id. This slice does **not** fake a Space switch.

| Surface | What jump does | `switchedSpace` |
|---------|----------------|-----------------|
| External host (Xcode / Simulator / Android Studio / last Spatial Pin host) | `open -b <bundleId>` or AppleScript `activate` so macOS can move to that app’s Space | `true` only if activation succeeds |
| In-process Browser preview | Focuses the Project OS main window + Browser tab | `false` (no separate Space) |
| Unknown / failed activation / non-desktop / non-macOS | Failure detail on the Lab Card; rail stays dormant | `false` |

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
| Panel controller (arm / pin / hover / idle) | `workbench/src/components/ProductLab/labDesktopPanelController.ts` |
| Jump decision | `workbench/src/components/ProductLab/jumpToLabDevSurface.ts` |
| Overlay UI | `workbench/src/components/ProductLab/LabDesktopPanel.tsx` |
| Workbench bridge | `workbench/src/components/ProductLab/LabDesktopBridgeHost.tsx` |
| Overlay shell (minimal) | `workbench/src/overlay/OverlayApp.tsx`, `desktop/src/main/createOverlayWindow.ts` |
| IPC | `desktop/src/main/registerLabDesktop.ts`, preload `labDesktop` |
