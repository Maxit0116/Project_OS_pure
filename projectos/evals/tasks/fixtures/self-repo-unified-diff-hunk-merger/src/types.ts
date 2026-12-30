export type HunkLine =
  | { type: "context"; text: string }
  | { type: "delete"; text: string }
  | { type: "add"; text: string };

export type Hunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: HunkLine[];
};

export type ParsedPatch = { hunks: Hunk[] };

export type ApplyResult =
  | { ok: true; text: string }
  | { ok: false; error: string; text: string };
