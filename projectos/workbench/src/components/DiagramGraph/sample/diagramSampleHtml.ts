/**
 * DEV-ONLY Diagram Graph HTML fixtures (Project OS tech skin).
 * Delete with `sample/` before shipping.
 */

const SHELL_CSS = `
  :root {
    --paper: #181818;
    --paper-2: #1c1c1c;
    --ink: #ebebeb;
    --muted: #a0a0a0;
    --soft: #6e6e6e;
    --rule: rgba(255,255,255,0.08);
    --rule-solid: #3a3a3a;
    --accent: #ececec;
    --accent-tint: #2a2a2a;
    --link: #8cb4ff;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  }
  .diagram-container {
    width: 100%;
    overflow-x: auto;
    padding: 28px 24px 36px;
  }
  svg { display: block; width: 100%; min-width: 720px; height: auto; }
  .caption {
    margin: 0 24px 20px;
    max-width: 52rem;
    font-size: 12px;
    line-height: 1.5;
    color: var(--muted);
  }
  .caption strong { color: var(--ink); font-weight: 600; }
`

function wrap(title: string, aria: string, svg: string, caption: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>${SHELL_CSS}</style>
</head>
<body>
  <p class="caption"><strong>${title}</strong> — ${caption}</p>
  <div class="diagram-container">
    <svg viewBox="0 0 880 440" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${aria}">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#6e6e6e" />
        </marker>
        <marker id="arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#ececec" />
        </marker>
        <marker id="arrow-link" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="#8cb4ff" />
        </marker>
      </defs>
      ${svg}
    </svg>
  </div>
</body>
</html>`
}

function box(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  opts?: { accent?: boolean; sub?: string },
): string {
  const stroke = opts?.accent ? '#ececec' : '#3a3a3a'
  const sw = opts?.accent ? 2 : 1
  const fill = opts?.accent ? '#2a2a2a' : '#1c1c1c'
  const sub = opts?.sub
    ? `<text x="${x + w / 2}" y="${y + h / 2 + 14}" text-anchor="middle" fill="#6e6e6e" font-size="11">${opts.sub}</text>`
    : ''
  const ty = opts?.sub ? y + h / 2 - 2 : y + h / 2 + 5
  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />
    <text x="${x + w / 2}" y="${ty}" text-anchor="middle" fill="#ebebeb" font-size="13" font-weight="600">${label}</text>
    ${sub}
  `
}

export function sampleArchitectureHtml(): string {
  return wrap(
    'Sample · Architecture',
    'Pulse SaaS architecture',
    `
      <text x="440" y="28" text-anchor="middle" fill="#ebebeb" font-size="18" font-weight="600">Pulse · system context</text>
      <text x="440" y="48" text-anchor="middle" fill="#6e6e6e" font-size="11">Descriptive diagram — not Function Map / C4 source of truth</text>
      ${box(40, 100, 150, 70, 'Web App', { sub: 'Next.js' })}
      ${box(240, 100, 150, 70, 'API Gateway', { accent: true, sub: 'Local API' })}
      ${box(440, 100, 150, 70, 'Agents', { sub: 'Harness' })}
      ${box(640, 100, 150, 70, 'GitHub', { sub: 'remote' })}
      ${box(140, 260, 160, 70, 'Postgres', { sub: 'app data' })}
      ${box(360, 260, 160, 70, 'Object store', { sub: 'artifacts' })}
      ${box(580, 260, 160, 70, 'Skills pack', { sub: 'diagram-design' })}
      <path d="M190 135 H240" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M390 135 H440" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <path d="M590 135 H640" stroke="#8cb4ff" stroke-width="1.5" marker-end="url(#arrow-link)" />
      <path d="M315 170 V260" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M515 170 V260" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M515 135 C560 200 600 220 640 260" fill="none" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="215" y="124" fill="#6e6e6e" font-size="10">HTTPS</text>
      <text x="405" y="124" fill="#a0a0a0" font-size="10">IPC</text>
      <text x="605" y="124" fill="#8cb4ff" font-size="10">REST</text>
    `,
    'Architecture hint: boxes + typed links. Accent marks the focal system; link color for external calls.',
  )
}

export function sampleSequenceHtml(): string {
  return wrap(
    'Sample · Sequence',
    'Bearer token refresh on 401',
    `
      <text x="440" y="28" text-anchor="middle" fill="#ebebeb" font-size="18" font-weight="600">Bearer refresh on 401</text>
      <text x="440" y="48" text-anchor="middle" fill="#6e6e6e" font-size="11">Sequence — lifelines + ordered messages</text>
      ${['Client', 'API', 'Auth', 'Store'].map((name, i) => {
        const x = 120 + i * 200
        return `
          <text x="${x}" y="86" text-anchor="middle" fill="#ebebeb" font-size="13" font-weight="600">${name}</text>
          <line x1="${x}" y1="96" x2="${x}" y2="400" stroke="#3a3a3a" stroke-width="1" stroke-dasharray="4 4" />
        `
      }).join('')}
      <line x1="120" y1="130" x2="320" y2="130" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="220" y="122" text-anchor="middle" fill="#a0a0a0" font-size="11">GET /me</text>
      <line x1="320" y1="170" x2="120" y2="170" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="220" y="162" text-anchor="middle" fill="#a0a0a0" font-size="11">401 Unauthorized</text>
      <line x1="120" y1="210" x2="520" y2="210" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <text x="320" y="202" text-anchor="middle" fill="#ebebeb" font-size="11">POST /oauth/token (refresh)</text>
      <line x1="520" y1="250" x2="120" y2="250" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <text x="320" y="242" text-anchor="middle" fill="#a0a0a0" font-size="11">200 · new access token</text>
      <line x1="120" y1="290" x2="720" y2="290" stroke="#8cb4ff" stroke-width="1.5" marker-end="url(#arrow-link)" />
      <text x="420" y="282" text-anchor="middle" fill="#8cb4ff" font-size="11">persist session</text>
      <line x1="120" y1="330" x2="320" y2="330" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="220" y="322" text-anchor="middle" fill="#a0a0a0" font-size="11">GET /me (retry)</text>
      <line x1="320" y1="370" x2="120" y2="370" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="220" y="362" text-anchor="middle" fill="#a0a0a0" font-size="11">200 · profile</text>
    `,
    'Sequence hint: time flows top→bottom. Accent messages are the focal retry path.',
  )
}

export function sampleFlowchartHtml(): string {
  return wrap(
    'Sample · Flowchart',
    'Dirty-tree repair decision flow',
    `
      <text x="440" y="28" text-anchor="middle" fill="#ebebeb" font-size="18" font-weight="600">Dirty-tree repair</text>
      <text x="440" y="48" text-anchor="middle" fill="#6e6e6e" font-size="11">Flowchart — decisions + actions</text>
      ${box(340, 70, 200, 52, 'Mutation blocked', { sub: 'working tree dirty' })}
      <path d="M440 122 V150" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <polygon points="440,150 540,200 440,250 340,200" fill="#1c1c1c" stroke="#ececec" stroke-width="2" />
      <text x="440" y="204" text-anchor="middle" fill="#ebebeb" font-size="12" font-weight="600">Confirm plan?</text>
      <path d="M340 200 H220" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="280" y="192" fill="#6e6e6e" font-size="10">No</text>
      ${box(120, 174, 100, 52, 'Cancel')}
      <path d="M540 200 H660" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <text x="590" y="192" fill="#a0a0a0" font-size="10">Yes</text>
      <polygon points="710,150 790,200 710,250 630,200" fill="#2a2a2a" stroke="#3a3a3a" stroke-width="1" />
      <text x="710" y="204" text-anchor="middle" fill="#ebebeb" font-size="12" font-weight="600">Stash?</text>
      <path d="M710 250 V290" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      ${box(610, 290, 200, 52, 'Stash changes', { accent: true })}
      <path d="M790 200 C860 200 860 316 810 316" fill="none" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="830" y="248" fill="#6e6e6e" font-size="10">Commit</text>
      ${box(610, 370, 200, 52, 'Commit WIP')}
      <path d="M710 342 V370" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M610 316 H440 V370" fill="none" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      ${box(340, 370, 200, 52, 'Retry mutation')}
    `,
    'Flowchart hint: diamonds for decisions, rectangles for actions. One accent path only.',
  )
}

export function sampleDataFlowHtml(): string {
  return wrap(
    'Sample · Data flow',
    'Diagram generation pipeline',
    `
      <text x="440" y="28" text-anchor="middle" fill="#ebebeb" font-size="18" font-weight="600">Diagram generate pipeline</text>
      <text x="440" y="48" text-anchor="middle" fill="#6e6e6e" font-size="11">Data flow — producers → transforms → sinks</text>
      ${box(40, 160, 140, 64, 'Prompt', { sub: 'composer / chat' })}
      ${box(220, 160, 140, 64, 'Type hint', { sub: 'auto|…' })}
      ${box(400, 100, 160, 64, 'Skill pack', { sub: 'SKILL.md' })}
      ${box(400, 220, 160, 64, 'Style guide', { accent: true, sub: 'project-os-tech' })}
      ${box(620, 160, 160, 64, 'Model gateway', { sub: 'complete()' })}
      ${box(360, 340, 180, 64, 'HTML artifact', { sub: '.projectos/diagrams' })}
      <path d="M180 192 H220" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M360 192 H400" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <path d="M480 164 V164" stroke="transparent" />
      <path d="M480 164 C520 164 560 180 620 180" fill="none" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <path d="M480 252 C520 252 560 204 620 204" fill="none" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <path d="M700 224 V340 H540" fill="none" stroke="#8cb4ff" stroke-width="1.5" marker-end="url(#arrow-link)" />
      <text x="720" y="280" fill="#8cb4ff" font-size="10">extract HTML</text>
      <text x="300" y="140" fill="#6e6e6e" font-size="10">context</text>
    `,
    'Data-flow hint: emphasize movement of data, not control UI. Accent = style injection path.',
  )
}

export function sampleStateHtml(): string {
  return wrap(
    'Sample · State',
    'Wireframe pack lifecycle',
    `
      <text x="440" y="28" text-anchor="middle" fill="#ebebeb" font-size="18" font-weight="600">Wireframe pack states</text>
      <text x="440" y="48" text-anchor="middle" fill="#6e6e6e" font-size="11">State machine — statuses from ui-wireframe contract</text>
      ${box(80, 160, 140, 70, 'draft', { accent: true, sub: 'editable' })}
      ${box(300, 160, 140, 70, 'frozen', { sub: 'acceptance' })}
      ${box(520, 160, 140, 70, 'realized', { sub: 'implemented' })}
      ${box(740, 160, 100, 70, 'archived')}
      <path d="M220 195 H300" stroke="#ececec" stroke-width="1.5" marker-end="url(#arrow-accent)" />
      <text x="250" y="186" fill="#a0a0a0" font-size="10">freeze</text>
      <path d="M440 195 H520" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="470" y="186" fill="#6e6e6e" font-size="10">realize</text>
      <path d="M660 195 H740" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
      <text x="690" y="186" fill="#6e6e6e" font-size="10">archive</text>
      <path d="M370 230 C370 300 150 300 150 230" fill="none" stroke="#8cb4ff" stroke-width="1.5" marker-end="url(#arrow-link)" />
      <text x="250" y="292" fill="#8cb4ff" font-size="10">unfreeze / edit</text>
      ${box(300, 340, 280, 60, 'Gap notebook', { sub: 'open · fixing · closed · accepted' })}
      <path d="M370 230 V340" stroke="#6e6e6e" stroke-width="1.5" marker-end="url(#arrow)" />
    `,
    'State hint: named states + transitions. Accent marks the default authoring state.',
  )
}

/** Minimal L1 wireframe screen HTML (in-memory sample; no disk). */
export function sampleWireframeScreenHtml(input: {
  title: string
  role: string
  regions: Array<{ label: string; brief: string; cta?: string }>
}): string {
  const cards = input.regions
    .map(
      (region) => `
      <section class="region">
        <header>
          <span class="label">${region.label}</span>
          ${region.cta ? `<span class="cta">${region.cta}</span>` : ''}
        </header>
        <p>${region.brief}</p>
      </section>`,
    )
    .join('')
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${input.title}</title>
<style>
  html,body{margin:0;min-height:100%;font-family:ui-sans-serif,system-ui,sans-serif;background:#f4f4f5;color:#18181b}
  .frame{padding:20px;display:flex;flex-direction:column;gap:12px;min-height:100%;box-sizing:border-box}
  .bar{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid #d4d4d8;border-radius:8px;background:#fff}
  .role{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#71717a}
  .title{font-size:15px;font-weight:650;margin:0}
  .region{border:1px dashed #a1a1aa;border-radius:8px;padding:12px;background:rgba(255,255,255,.7)}
  .region header{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px}
  .label{font-size:12px;font-weight:600}
  .cta{font-size:11px;padding:2px 8px;border-radius:999px;border:1px solid #d4d4d8;background:#fff}
  p{margin:0;font-size:12px;line-height:1.45;color:#3f3f46}
</style>
</head>
<body>
  <div class="frame">
    <div class="bar">
      <div>
        <div class="role">${input.role}</div>
        <h1 class="title">${input.title}</h1>
      </div>
      <span class="role">L1 sample</span>
    </div>
    ${cards}
  </div>
</body>
</html>`
}

export function sampleWireframeCoverHtml(title: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${title}</title>
<style>
  html,body{margin:0;height:100%;font-family:ui-sans-serif,system-ui,sans-serif;background:#f4f4f5;color:#18181b}
  .cover{min-height:100%;display:flex;flex-direction:column;justify-content:center;padding:48px 40px;box-sizing:border-box;background:linear-gradient(165deg,#fafafa 0%,#e4e4e7 100%)}
  .eyebrow{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#71717a;margin:0 0 12px}
  h1{margin:0 0 12px;font-size:28px;font-weight:650;letter-spacing:-.02em}
  p{margin:0;max-width:36rem;font-size:14px;line-height:1.55;color:#3f3f46}
  .meta{margin-top:28px;display:flex;flex-wrap:wrap;gap:8px}
  .chip{padding:4px 10px;border:1px solid #d4d4d8;border-radius:999px;font-size:11px;color:#52525b;background:#fff}
</style>
</head>
<body>
  <div class="cover">
    <p class="eyebrow">UI Wireframe Pack · Cover · DEV sample</p>
    <h1>${title}</h1>
    <p>In-memory sample hosted in Diagram Graph. Expand screens in the left rail — no backend generate required.</p>
    <div class="meta">
      <span class="chip">3 screens</span>
      <span class="chip">List → Detail</span>
      <span class="chip">ui-wireframe</span>
    </div>
  </div>
</body>
</html>`
}
