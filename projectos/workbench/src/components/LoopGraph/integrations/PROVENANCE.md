# Loop SaaS integration icons — provenance

## n8n UX reference (not copied)

Fetched / checked **2026-11-10**. Behavior reference only — n8n Sustainable Use License forbids copying source, CSS, or brand assets into Pure.

| Item | URL / version | Mapped Pure behavior |
|------|---------------|----------------------|
| Work with nodes (add, Triggers vs Actions, hover controls, settings on demand) | https://docs.n8n.io/workflows/components/nodes/ | Palette add → Action select in inspector; hover/selected/disabled/error/running/complete/awaiting_hitl card states |
| Connect nodes (ports, drag wire) | https://docs.n8n.io/workflows/components/connections/ | Existing Pure `data-loop-port` + connect feedback kept; SaaS cards keep same ports |
| Canvas node design discussion | https://github.com/n8n-io/n8n/pull/12317 (n8n@1.74.0 era) | Compact logo + name + secondary operation label |
| NodeIcon rendering | https://github.com/n8n-io/n8n/pull/14097 (n8n@1.86.0 era) | Local `LoopIntegrationIcon` + registry `iconKey` (no remote hotlink) |
| License | https://docs.n8n.io/n8n-community-license (Sustainable Use License) | Independent Pure CSS (`LoopSaaSNodeCard.css` / Overlay tokens) |

Fixture screenshots: `fixtures/saas-node-comparison.html` (before Lucide-letter cards vs after brand logo cards, zoom=1, GitHub/Slack/Lark + Agent/Human/Logic).

## Brand mark assets (local, versioned)

| Key | File | Source | Asset license | Trademark |
|-----|------|--------|---------------|-----------|
| github | `icons/github.svg` | Official GitHub Octicons `mark-github-24` from primer/octicons; **light fill `#f0f6fc`** for dark Pure surfaces | MIT (see `../../ui/GithubIcon.LICENSE.txt`) | GitHub® trademark of GitHub, Inc. |
| slack | `icons/slack.svg` | Simple Icons Slack geometry + Slack brand palette fills (E01E5A/36C5F0/2EB67D/ECB22E) | CC0 1.0 path; colors for identification | Slack® trademark of Salesforce, Inc. |
| feishu | `icons/feishu.svg` | **Typographic “飞书” wordmark tile only** — not an official Feishu glyph (no verified compatible official SVG in-env) | Original Pure-authored | 飞书 / Feishu trademarks of ByteDance — distinct from Lark |
| lark | `icons/lark.svg` | **Typographic “Lark” wordmark tile only** — not an official Lark glyph | Original Pure-authored | Lark™ trademark of ByteDance — not Feishu host/naming |
| sentry | `icons/sentry.svg` | Simple Icons Sentry path + brand accent `#F15B56` | CC0 1.0 path packaging | Sentry® trademark of Functional Software, Inc. |

Rules:
- No runtime CDN/hotlink fetches.
- SVGs are static, sanitized (no `<script>`, no external `href`/`xlink`).
- Missing icon → neutral `fallback` glyph (not a fake trademark).
- Brand logo ≠ OAuth connected ≠ executable (see `runtimeStatus` on connector descriptors).
