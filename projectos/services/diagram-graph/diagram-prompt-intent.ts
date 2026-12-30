/**
 * Cheap, deterministic helpers for Diagram Prompt authoring (PSC-D).
 * Language detection only — no model calls.
 */

const NEW_DIAGRAM_EN =
  /\b(?:new\s+diagram|draw\s+another|another\s+diagram|create\s+(?:a\s+)?new(?:\s+diagram)?|from\s+scratch(?:\s+new)?|start\s+(?:a\s+)?new(?:\s+diagram)?)\b/i;

const NEW_DIAGRAM_ZH =
  /(?:再画一张|再畫一張|另画一张|另畫一張|重新画一张|重新畫一張|从头(?:再)?画|從頭(?:再)?畫|新建(?:一张|一個|一个)?(?:图|圖|示意图|示意圖)?|新建图|新建圖)/;

/**
 * True when the user explicitly asked to create a new diagram instead of
 * modifying the one currently open.
 */
export function looksLikeNewDiagramRequest(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  return NEW_DIAGRAM_EN.test(text) || NEW_DIAGRAM_ZH.test(text);
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

/** Visible SVG/HTML labels that can be named in a refine prompt. */
export function extractDiagramNodeTitles(html: string): string[] {
  const found = new Set<string>();
  const pattern = /<text\b[^>]*>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const raw = decodeBasicEntities(match[1]!.replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ")
      .trim();
    if (raw.length >= 2 && raw.length <= 80) found.add(raw);
  }
  return [...found];
}

/**
 * Node titles from the current diagram that the user actually named.
 * Longer titles win so "Local API" is preferred over a nested "API".
 */
export function namedNodeTitlesMentionedInPrompt(
  prompt: string,
  html: string,
): string[] {
  const haystack = prompt.trim().toLowerCase();
  if (!haystack) return [];
  const titles = extractDiagramNodeTitles(html)
    .filter((title) => haystack.includes(title.toLowerCase()))
    .sort((a, b) => b.length - a.length);
  const kept: string[] = [];
  for (const title of titles) {
    const lower = title.toLowerCase();
    if (kept.some((item) => item.toLowerCase().includes(lower))) continue;
    kept.push(title);
  }
  return kept;
}
