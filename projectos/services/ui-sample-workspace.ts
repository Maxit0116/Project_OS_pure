import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Marker filename inside `.projectos/` (not readable via getFileContent). */
export const UI_SAMPLE_MANIFEST_FILE = "ui-sample-manifest.json";

export const SAMPLE_UI_WORKBENCH_ID = "sample-ui-workbench";

/**
 * Internally read the sample-ui-workbench marker from a projectOS root.
 * Does not go through getFileContent / protected-path APIs.
 */
export function readUiSampleWorkspaceFlag(projectOSRoot: string): boolean {
  const manifestPath = join(projectOSRoot, UI_SAMPLE_MANIFEST_FILE);
  if (!existsSync(manifestPath)) return false;
  try {
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const value = raw as Record<string, unknown>;
    return (
      value.version === 1 &&
      value.id === SAMPLE_UI_WORKBENCH_ID &&
      typeof value.name === "string" &&
      value.name.trim().length > 0 &&
      value.hydrateAllModules === true
    );
  } catch {
    return false;
  }
}
