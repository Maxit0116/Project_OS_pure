/**
 * Canonical Diagram Graph style guide: diagram-design structure + Project OS tech tokens.
 * Written into community.diagram-design/references/style-guide.md on every ensure/generate.
 */

export const UNIFIED_DIAGRAM_STYLE_PROFILE = "project-os-tech" as const;

export const UNIFIED_DIAGRAM_STYLE_GUIDE = `# Project OS · Diagram Graph style guide

**Profile:** \`project-os-tech\` (unified — the only skin in Project OS).

This file is the single source of truth for colors, typography, and tokens for every diagram
drawn inside Project OS. It keeps the semantic-role system from diagram-design, but replaces
the upstream editorial (tangerine / white-smoke) brand with the Project OS **tech** theme
used by the workbench (\`--tech-*\` tokens).

Do **not** ask the user to pick a style, run onboarding, or restore upstream defaults.
Do **not** emit watermarks, “Diagram Design” credits, author signatures, or third-party logos.

---

## Tokens

### Semantic roles

Every token is referred to by **semantic role**, not by hex inlined elsewhere. Type references
and SKILL.md say \`accent\`, not a raw color.

| Role | Purpose | Default (dark — primary) | Default (light) |
|---|---|---|---|
| \`paper\` | Page background, default node fill | \`#181818\` | \`#f5f5f7\` |
| \`paper-2\` | Elevated / secondary fill | \`#1c1c1c\` | \`#ffffff\` |
| \`ink\` | Primary text, primary stroke | \`#ebebeb\` | \`#111113\` |
| \`ink-strong\` | High-contrast text on accent fills | \`#111111\` | \`#111111\` |
| \`muted\` | Secondary text, default arrow stroke | \`#a0a0a0\` | \`#6e6e73\` |
| \`soft\` | Sublabels, boundary labels | \`#8a8a8a\` | \`#636366\` |
| \`rule\` | Hairline borders | \`rgba(255,255,255,0.08)\` | \`rgba(0,0,0,0.08)\` |
| \`rule-solid\` | Stronger borders, baselines | \`#3a3a3a\` | \`rgba(0,0,0,0.16)\` |
| \`accent\` | Focal / 1–2 max per diagram | \`#d3a76a\` | \`#9a6b2f\` |
| \`accent-tint\` | Fill for accent-bordered boxes | \`rgba(211,167,106,0.12)\` | \`rgba(154,107,47,0.08)\` |
| \`link\` | HTTP/API calls, external arrows | \`#8cb4ff\` | \`#2e5aa8\` |

> **Brand source:** Project OS tech theme (Cursor-like IDE neutrals). Dark is the primary skin
> for diagrams hosted in the workbench. Light exists only for export / print when explicitly
> requested. \`accent\` is a restrained muted amber-sand (\`#d3a76a\` dark / \`#9a6b2f\` light) so
> focal nodes and primary paths stand out clearly from \`ink\` (\`#ebebeb\`) without neon or glow.
> There is no tangerine accent, no white-smoke paper, and no upstream brand palette.

### Contrast contract

Every text token (\`ink\`, \`muted\`, \`soft\`, \`link\`, \`accent\`) must clear **4.5:1** on the
\`paper\` it sits on. Essential non-text marks clear **3:1**. Translucent colors are measured
after compositing over \`paper\`.

### Inversion rule (dark ↔ light)

Flip RGB of ink/paper families; keep opacities. Accent shifts from muted amber-sand (\`#d3a76a\`)
on dark paper to deep bronze-amber (\`#9a6b2f\`) on light paper to preserve focal separation and
4.5:1 contrast.

### Series palette (multi-series chart types only)

\`accent\` remains the focal series. Opt-in series colors (radar etc. only):

| Token | Dark | Light |
|---|---|---|
| \`series-1\` | \`#9caf8f\` | \`#7c8f6f\` |
| \`series-2\` | \`#82a0c0\` | \`#5e7a9b\` |
| \`series-3\` | \`#d3ad7a\` | \`#b8915a\` |
| \`series-4\` | \`#b88670\` | \`#9c6b50\` |
| \`series-5\` | \`#8d8298\` | \`#6e6479\` |

Fills at ~0.22 opacity dark / ~0.18 light. Do not backfill these into architecture / swimlane.

### Terminal skin (opt-in)

Matches Project OS chrome (\`#141414\` window body). Same 1-accent rule; accent = \`#ececec\`.

| Token | Hex |
|---|---|
| \`terminal-page\` | \`#0a0a0a\` |
| \`terminal-paper\` | \`#141414\` |
| \`terminal-bar\` | \`#1b1b1b\` |
| \`terminal-border\` | \`#2b2b2b\` |
| \`terminal-ink\` | \`#f5f5f5\` |
| \`terminal-muted\` | \`#9a9a9a\` |
| \`terminal-soft\` | \`#5c5c5c\` |
| \`terminal-accent\` | \`#ececec\` |
| \`terminal-accent-tint\` | \`rgba(236,236,236,0.10)\` |

---

## Typography

| Role | Family | Size | Weight | Usage |
|---|---|---|---|---|
| \`title\` | Instrument Serif | 1.75rem | 400 | Page H1 (optional; Geist 600 also acceptable) |
| \`node-name\` | Geist (sans) | 12px | 600 | Human-readable labels |
| \`sublabel\` | Geist Mono | 9px | 400 | Port, protocol, URL, field type |
| \`eyebrow\` | Geist Mono | 7–8px | 500, tracked 0.18em, uppercase | Type tags, axis labels |
| \`arrow-label\` | Geist Mono | 8px | 400, tracked 0.06em | Arrow annotations |
| \`callout\` | Instrument Serif *italic* | 14px | 400 | Editorial asides only |

### Font stack

\`\`\`html
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&family=Noto+Serif:ital@0;1&family=Noto+Sans+SC:wght@400;500;600&family=Noto+Sans+TC:wght@400;500;600&family=Noto+Sans+KR:wght@400;500;600&display=swap" rel="stylesheet">
\`\`\`

Font source: \`web\` by default. Use \`system\` when the user asks for offline / no Google Fonts
(omit the \`<link>\`; keep family stacks ending in \`serif\` / \`system-ui, sans-serif\` / \`monospace\`).

**Non-Latin:** extend stacks with Noto Sans SC / TC / KR as in diagram-design references.
Floor 12px for CJK names; sublabels stay Latin mono; arrow/eyebrow CJK switch to 12px sans.

### Text-width & padding budget (prevents clipping in SVG boxes)

- Estimate Latin sans (\`12px\`) at \`~7.2px/char\`, Latin mono (\`9px\`) at \`~5.6px/char\`, uppercase tracked eyebrow (\`8px\`) at \`~6.8px/char\`, and CJK full-width glyphs (\`12px\`) at \`~12.5px/char\`.
- Always leave at least \`16px\` horizontal padding on **each** side inside a node box (\`boxWidth >= maxLineWidth + 32\`), rounded up to the 4px grid.
- For arrow-label mask rects, size \`maskWidth >= labelWidth + 12\` and keep at least \`6px\` clear of any connector line and any node painted later.

**Load-bearing:** Mono is for technical content only. Names → Geist sans. Never JetBrains Mono
as a blanket “dev” font. Never cyan/purple glow dark-mode slop.

---

## Stroke, radius, spacing

| Token | Value | Use |
|---|---|---|
| \`stroke-thin\` | \`0.8\` | Tag-box outlines, leaf nodes |
| \`stroke-default\` | \`1\` | Most strokes |
| \`stroke-strong\` | \`1.2\` | Emphasis strokes |
| \`radius-sm\` | \`4\` | Small tags |
| \`radius-md\` | \`6\` | Node boxes |
| \`radius-lg\` | \`8\` | Containers, rings (max) |
| \`grid\` | \`4\` | Every coord, size, and gap divisible by 4 |

**Shadows: none.** No drop shadows, no glow, no neon.

---

## Node type → treatment (dark primary)

| Type | Fill | Stroke |
|---|---|---|
| \`focal\` (1–2 max) | \`accent-tint\` | \`accent\` (\`stroke-width="1.4"\`) |
| \`backend\` | \`paper-2\` | \`ink @ 0.62\` |
| \`store\` | \`ink @ 0.05\` | \`muted\` |
| \`external\` | \`ink @ 0.03\` | \`ink @ 0.30\` |
| \`input\` | \`muted @ 0.10\` | \`soft\` |
| \`optional\` | \`ink @ 0.02\` | \`ink @ 0.20\` dashed \`4,3\` |
| \`security\` | \`accent @ 0.05\` | \`accent @ 0.50\` dashed \`4,4\` |

---

## Project OS hard rules

1. **One skin.** Always this guide. Do not pause for style onboarding, URL brand scrape,
   “keep diagram-design default”, or client profiles.
2. **No upstream brand residue.** Ban burnt-tangerine accents, white-smoke paper defaults,
   decorative watermark numerals that advertise a tool, footer credits, “Made with Diagram
   Design”, author signatures, and logo badges unless the user explicitly asks for a logo
   that belongs to *their* product.
3. **Clean chrome.** Default background is solid \`paper\` — no dotted paper pattern unless
   requested. No secondary framed container unless requested.
4. **Density ~4/10.** Focal accent on 1–2 nodes max. Prefer deletion over decoration.
5. **Self-contained HTML + inline SVG only** for Diagram Graph artifacts.
`;

/** Marker stamped into SKILL.md so we can re-patch idempotently. */
export const PROJECT_OS_SKILL_PATCH_MARKER = "<!-- project-os-unified-style -->";

export const PROJECT_OS_SKILL_OVERRIDE = `${PROJECT_OS_SKILL_PATCH_MARKER}
## Project OS runtime overrides (do not remove)

The style guide in this pack is the **Project OS unified tech skin**. It is already customized.

- **Skip §0 style-guide gate.** Never ask the user to customize, keep defaults, paste tokens,
  load a URL, or choose between Project OS and diagram-design default.
- **Always** resolve colors/fonts from \`references/style-guide.md\` (Project OS tokens).
- **Never** emit watermarks, tool credits, “Diagram Design” branding, author signatures,
  or decorative numerals that function as brand marks.
- Prefer dark \`paper\` \`#181818\` unless the user explicitly requests a light export.
`;

const UPSTREAM_TO_PROJECT_OS_HEX: Array<[RegExp, string]> = [
  [/#2d3142\b/gi, "#181818"],
  [/#393e53\b/gi, "#1c1c1c"],
  [/#f5f5f5\b/gi, "#ebebeb"],
  [/#bfc0c0\b/gi, "#a0a0a0"],
  [/#949eb2\b/gi, "#8a8a8a"],
  [/#f08a59\b/gi, "#d3a76a"],
  [/#bf4520\b/gi, "#9a6b2f"],
  [/#739fdf\b/gi, "#8cb4ff"],
];

const UPSTREAM_TO_PROJECT_OS_RGB: Array<[RegExp, string]> = [
  [/rgba\(\s*245\s*,\s*245\s*,\s*245\s*,/gi, "rgba(235,235,235,"],
  [/rgba\(\s*240\s*,\s*138\s*,\s*89\s*,/gi, "rgba(211,167,106,"],
  [/rgba\(\s*191\s*,\s*192\s*,\s*192\s*,/gi, "rgba(160,160,160,"],
  [/rgba\(\s*45\s*,\s*49\s*,\s*66\s*,/gi, "rgba(24,24,24,"],
  [/rgba\(\s*142\s*,\s*140\s*,\s*131\s*,/gi, "rgba(138,138,138,"],
];

/**
 * Deterministically remap upstream diagram-design dark/default palette & brand
 * labels to the unified Project OS tech skin. Used when feeding an upstream
 * reference example into the model prompt so no upstream palette leaks in.
 */
export function reskinUpstreamDiagramHtml(html: string): string {
  let out = html;
  for (const [pattern, replacement] of UPSTREAM_TO_PROJECT_OS_HEX) {
    out = out.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of UPSTREAM_TO_PROJECT_OS_RGB) {
    out = out.replace(pattern, replacement);
  }
  out = out
    .replace(/\s*·\s*Diagram Design/gi, "")
    .replace(/Diagram Design\s*·\s*/gi, "")
    .replace(/\bDiagram Design\b/gi, "Diagram");
  return out;
}
