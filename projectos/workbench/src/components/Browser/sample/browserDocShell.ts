/**
 * DEV-ONLY shared HTML shell for Browser document samples.
 * Demonstrates why HTML docs beat Markdown: components, chips, TOC, callouts, timelines.
 * Delete with `sample/` before shipping.
 */

export const BROWSER_DOC_SHELL_CSS = `
  :root {
    --paper: #181818;
    --paper-2: #1c1c1c;
    --paper-3: #222222;
    --ink: rgba(255,255,255,0.92);
    --muted: rgba(255,255,255,0.62);
    --soft: rgba(255,255,255,0.42);
    --rule: rgba(255,255,255,0.08);
    --rule-strong: rgba(255,255,255,0.16);
    --accent: #ececec;
    --ok: #9caf8f;
    --warn: #d3ad7a;
    --link: #8cb4ff;
    --radius: 8px;
    --font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.55;
  }
  a { color: var(--link); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .layout {
    display: grid;
    grid-template-columns: minmax(180px, 220px) minmax(0, 1fr);
    gap: 0;
    min-height: 100vh;
  }
  @media (max-width: 840px) {
    .layout { grid-template-columns: 1fr; }
    .toc { display: none; }
  }
  .toc {
    position: sticky;
    top: 0;
    align-self: start;
    height: 100vh;
    overflow: auto;
    padding: 24px 16px 32px 20px;
    border-right: 1px solid var(--rule);
    background: var(--paper);
  }
  .toc .eyebrow {
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--soft);
    margin: 0 0 12px;
  }
  .toc a {
    display: block;
    padding: 6px 8px;
    border-radius: 4px;
    color: var(--muted);
    font-size: 12px;
    transition: background 150ms ease-out, color 150ms ease-out;
  }
  .toc a:hover { background: var(--paper-3); color: var(--ink); text-decoration: none; }
  .toc a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .toc a.active,
  .toc a[aria-current="location"] {
    background: var(--paper-3);
    color: var(--ink);
    font-weight: 600;
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .toc a.sub { padding-left: 16px; font-size: 11px; color: var(--soft); }
  .toc a.sub.active,
  .toc a.sub[aria-current="location"] { color: var(--ink); }
  .main { padding: 28px 36px 64px; max-width: 880px; }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-bottom: 28px;
    padding-bottom: 20px;
    border-bottom: 1px solid var(--rule);
  }
  .hero h1 {
    margin: 0;
    font-size: 28px;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.2;
  }
  .hero .lede {
    margin: 0;
    color: var(--muted);
    font-size: 15px;
    max-width: 42rem;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--rule-strong);
    background: var(--paper-2);
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;
  }
  .chip strong { color: var(--ink); font-weight: 600; }
  .chip.ok { border-color: rgba(156,175,143,0.45); color: var(--ok); }
  .chip.warn { border-color: rgba(211,173,122,0.45); color: var(--warn); }
  .chip.accent { border-color: var(--accent); color: var(--ink); background: #2a2a2a; }
  h2 {
    margin: 32px 0 12px;
    font-size: 18px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  h3 {
    margin: 22px 0 8px;
    font-size: 14px;
    font-weight: 650;
  }
  p { margin: 0 0 12px; color: var(--muted); }
  p.ink { color: var(--ink); }
  ul, ol { margin: 0 0 14px; padding-left: 1.25rem; color: var(--muted); }
  li { margin: 4px 0; }
  .callout {
    margin: 16px 0;
    padding: 14px 16px;
    border-radius: var(--radius);
    border: 1px solid var(--rule-strong);
    background: var(--paper-2);
  }
  .callout .label {
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--soft);
    margin: 0 0 6px;
  }
  .callout p { margin: 0; color: var(--ink); }
  .callout.warn { border-color: rgba(211,173,122,0.35); }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin: 14px 0;
  }
  @media (max-width: 720px) { .grid-2 { grid-template-columns: 1fr; } }
  .card {
    padding: 14px;
    border-radius: var(--radius);
    border: 1px solid var(--rule);
    background: var(--paper-2);
  }
  .card h3 { margin: 0 0 6px; }
  .card p { margin: 0; font-size: 13px; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 12px 0 18px;
    font-size: 13px;
  }
  th, td {
    text-align: left;
    padding: 10px 12px;
    border-bottom: 1px solid var(--rule);
    vertical-align: top;
  }
  th {
    color: var(--soft);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  td { color: var(--muted); }
  td strong { color: var(--ink); font-weight: 600; }
  .lock {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 4px;
    border: 1px solid var(--rule-strong);
    background: #2a2a2a;
    color: var(--ink);
    font-size: 11px;
    font-family: var(--mono);
  }
  .timeline {
    margin: 16px 0 24px;
    padding: 0;
    list-style: none;
    border-left: 1px solid var(--rule-strong);
  }
  .timeline li {
    position: relative;
    margin: 0 0 16px;
    padding: 0 0 0 18px;
  }
  .timeline li::before {
    content: "";
    position: absolute;
    left: -5px;
    top: 6px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--paper-3);
    border: 1px solid var(--rule-strong);
  }
  .timeline li.done::before { background: var(--ok); border-color: var(--ok); }
  .timeline li.active::before { background: var(--accent); border-color: var(--accent); }
  .timeline .when {
    font-size: 11px;
    color: var(--soft);
    font-family: var(--mono);
  }
  .timeline .what { color: var(--ink); font-weight: 600; margin: 2px 0; }
  .timeline .why { margin: 0; font-size: 13px; }
  .metrics {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    margin: 14px 0 20px;
  }
  @media (max-width: 720px) { .metrics { grid-template-columns: 1fr; } }
  .metric {
    padding: 12px 14px;
    border-radius: var(--radius);
    border: 1px solid var(--rule);
    background: var(--paper-2);
  }
  .metric .v {
    font-size: 22px;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .metric .k { font-size: 11px; color: var(--soft); margin-top: 2px; }
  details {
    margin: 10px 0;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--paper-2);
    overflow: hidden;
  }
  summary {
    cursor: pointer;
    padding: 10px 14px;
    color: var(--ink);
    font-weight: 600;
    list-style: none;
  }
  summary::-webkit-details-marker { display: none; }
  details[open] summary { border-bottom: 1px solid var(--rule); }
  details .body { padding: 12px 14px; }
  pre.diagram {
    margin: 12px 0;
    padding: 14px 16px;
    border-radius: var(--radius);
    border: 1px solid var(--rule);
    background: #141414;
    color: var(--muted);
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.45;
    overflow: auto;
  }
  section[id], h2[id], h3[id], h4[id] {
    scroll-margin-top: 24px;
  }
  .footer-note {
    margin-top: 40px;
    padding-top: 16px;
    border-top: 1px solid var(--rule);
    font-size: 12px;
    color: var(--soft);
  }
  @media (prefers-reduced-motion: reduce) {
    html { scroll-behavior: auto; }
    .toc a { transition: none; }
  }
`

export function wrapBrowserDoc(input: {
  title: string
  kindLabel: string
  lede: string
  chipsHtml: string
  tocHtml: string
  bodyHtml: string
}): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${input.title}</title>
  <style>${BROWSER_DOC_SHELL_CSS}</style>
</head>
<body>
  <div class="layout">
    <aside class="toc" aria-label="Table of contents">
      <p class="eyebrow">${input.kindLabel}</p>
      ${input.tocHtml}
    </aside>
    <main class="main">
      <header class="hero">
        <div class="chips">${input.chipsHtml}</div>
        <h1>${input.title}</h1>
        <p class="lede">${input.lede}</p>
      </header>
      ${input.bodyHtml}
      <p class="footer-note">DEV sample · Browser HTML Docs · replace Markdown for readable product/engineering docs. Delete before ship.</p>
    </main>
  </div>
</body>
</html>`
}

export function chip(label: string, value?: string, kind?: 'ok' | 'warn' | 'accent'): string {
  const cls = kind ? ` chip ${kind}` : ' chip'
  if (value === undefined) return `<span class="${cls.trim()}">${label}</span>`
  return `<span class="${cls.trim()}">${label} <strong>${value}</strong></span>`
}

export function tocLink(href: string, label: string, sub = false): string {
  return `<a class="${sub ? 'sub' : ''}" href="${href}">${label}</a>`
}
