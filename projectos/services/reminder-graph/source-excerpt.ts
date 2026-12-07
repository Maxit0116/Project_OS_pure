import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ReminderSourceExcerptRequestSchema,
  type ReminderSourceExcerptRequest,
  type ReminderSourceExcerptResult,
} from "../../contracts/reminder-graph.js";

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\w\s\u4e00-\u9fff-]/g, "")
    .replace(/\s+/g, "-");
}

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+/.exec(line);
  return match ? match[1]!.length : null;
}

function extractSection(
  content: string,
  heading: string | undefined,
  maxChars: number,
): { text: string; truncated: boolean; resolvedHeading: string | null } {
  const lines = content.split(/\r?\n/);
  if (!heading) {
    const joined = lines.join("\n").trim();
    if (joined.length <= maxChars) {
      return { text: joined, truncated: false, resolvedHeading: null };
    }
    return {
      text: joined.slice(0, maxChars).trimEnd(),
      truncated: true,
      resolvedHeading: null,
    };
  }

  const targetSlug = slugifyHeading(heading);
  let start = -1;
  let startLevel = 2;
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(lines[i]!);
    if (!match) continue;
    const title = match[2]!;
    if (
      slugifyHeading(title) === targetSlug ||
      title.trim() === heading.trim()
    ) {
      start = i;
      startLevel = match[1]!.length;
      break;
    }
  }

  if (start < 0) {
    const joined = content.trim();
    const text =
      joined.length <= maxChars
        ? joined
        : joined.slice(0, maxChars).trimEnd();
    return {
      text,
      truncated: joined.length > maxChars,
      resolvedHeading: null,
    };
  }

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const level = headingLevel(lines[i]!);
    if (level !== null && level <= startLevel) {
      end = i;
      break;
    }
  }

  const section = lines.slice(start, end).join("\n").trim();
  if (section.length <= maxChars) {
    return { text: section, truncated: false, resolvedHeading: heading };
  }
  return {
    text: section.slice(0, maxChars).trimEnd(),
    truncated: true,
    resolvedHeading: heading,
  };
}

export function readReminderSourceExcerpt(
  workspaceRoot: string,
  raw: ReminderSourceExcerptRequest | unknown,
): ReminderSourceExcerptResult {
  const request = ReminderSourceExcerptRequestSchema.parse(raw);
  const abs = join(workspaceRoot, request.path);
  if (!existsSync(abs)) {
    return {
      path: request.path,
      heading: request.heading ?? null,
      content: "",
      truncated: false,
      missing: true,
    };
  }

  let fileText = "";
  try {
    fileText = readFileSync(abs, "utf8");
  } catch {
    return {
      path: request.path,
      heading: request.heading ?? null,
      content: "",
      truncated: false,
      missing: true,
    };
  }

  const extracted = extractSection(
    fileText,
    request.heading,
    request.maxChars ?? 8_000,
  );
  return {
    path: request.path,
    heading: extracted.resolvedHeading,
    content: extracted.text,
    truncated: extracted.truncated,
    missing: false,
  };
}
