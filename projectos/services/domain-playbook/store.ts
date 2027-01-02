import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_SPECIALIST_AUTONOMY,
  SpecialistStateFileSchema,
  type DecisionRecord,
  type SpecialistAutonomy,
  type SpecialistPlaybookState,
  type SpecialistStateFile,
} from "../../contracts/domain-playbook.js";
import {
  createDurableFilePersistencePrimitives,
  writeDurableTextReplacing,
} from "../../persistence/durable-file.js";

const durable = createDurableFilePersistencePrimitives();

export function specialistStatePath(projectOSRoot: string): string {
  return join(projectOSRoot, "specialist", "state.json");
}

export function emptySpecialistState(): SpecialistStateFile {
  return {
    version: "0.1.0",
    settings: { autonomy: DEFAULT_SPECIALIST_AUTONOMY },
    playbooks: {},
  };
}

/** Missing or corrupt files read as an empty state; the next write repairs them. */
export function readSpecialistState(projectOSRoot: string): SpecialistStateFile {
  const path = specialistStatePath(projectOSRoot);
  if (!existsSync(path)) return emptySpecialistState();
  try {
    return SpecialistStateFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return emptySpecialistState();
  }
}

export function writeSpecialistState(
  projectOSRoot: string,
  state: SpecialistStateFile,
): SpecialistStateFile {
  const parsed = SpecialistStateFileSchema.parse(state);
  mkdirSync(join(projectOSRoot, "specialist"), { recursive: true });
  writeDurableTextReplacing(
    specialistStatePath(projectOSRoot),
    `${JSON.stringify(parsed, null, 2)}\n`,
    durable,
  );
  return parsed;
}

export function playbookStateOf(
  file: SpecialistStateFile,
  playbookId: string,
): SpecialistPlaybookState {
  return file.playbooks[playbookId] ?? { decisions: {}, ignoreCounts: {} };
}

/** Read-modify-write helper; `mutate` receives a deep copy it may change in place. */
export function updateSpecialistState(
  projectOSRoot: string,
  mutate: (draft: SpecialistStateFile) => void,
): SpecialistStateFile {
  const draft = structuredClone(readSpecialistState(projectOSRoot));
  mutate(draft);
  return writeSpecialistState(projectOSRoot, draft);
}

function ensurePlaybookState(
  draft: SpecialistStateFile,
  playbookId: string,
): SpecialistPlaybookState {
  const existing = draft.playbooks[playbookId];
  if (existing) return existing;
  const created: SpecialistPlaybookState = { decisions: {}, ignoreCounts: {} };
  draft.playbooks[playbookId] = created;
  return created;
}

export function setDecision(
  projectOSRoot: string,
  playbookId: string,
  record: DecisionRecord,
): SpecialistStateFile {
  return updateSpecialistState(projectOSRoot, (draft) => {
    const state = ensurePlaybookState(draft, playbookId);
    state.decisions[record.topicId] = record;
    delete state.ignoreCounts[record.topicId];
  });
}

export function clearDecision(
  projectOSRoot: string,
  playbookId: string,
  topicId: string,
): SpecialistStateFile {
  return updateSpecialistState(projectOSRoot, (draft) => {
    const state = ensurePlaybookState(draft, playbookId);
    delete state.decisions[topicId];
    delete state.ignoreCounts[topicId];
  });
}

export function bumpIgnore(
  projectOSRoot: string,
  playbookId: string,
  topicId: string,
  by = 1,
): SpecialistStateFile {
  return updateSpecialistState(projectOSRoot, (draft) => {
    const state = ensurePlaybookState(draft, playbookId);
    state.ignoreCounts[topicId] = (state.ignoreCounts[topicId] ?? 0) + by;
  });
}

export function setAutonomy(
  projectOSRoot: string,
  autonomy: SpecialistAutonomy,
): SpecialistStateFile {
  return updateSpecialistState(projectOSRoot, (draft) => {
    draft.settings.autonomy = autonomy;
  });
}

export function setPlaybookReviewed(
  projectOSRoot: string,
  playbookId: string,
  reviewed: boolean,
  now: () => string = () => new Date().toISOString(),
): SpecialistStateFile {
  return updateSpecialistState(projectOSRoot, (draft) => {
    const state = ensurePlaybookState(draft, playbookId);
    if (reviewed) state.review = { reviewedAt: now() };
    else delete state.review;
  });
}
