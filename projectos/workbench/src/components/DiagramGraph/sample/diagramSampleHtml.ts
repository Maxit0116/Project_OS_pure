/**
 * DEV-ONLY Diagram Graph HTML fixtures (Project OS tech skin).
 * Delete with `sample/` before shipping.
 */

import {
  SAMPLE_ARCHITECTURE_HTML,
  SAMPLE_DATA_FLOW_HTML,
  SAMPLE_FLOWCHART_HTML,
  SAMPLE_SEQUENCE_HTML,
  SAMPLE_STATE_HTML,
} from './sampleDiagramFixtures'

export function sampleArchitectureHtml(): string {
  return SAMPLE_ARCHITECTURE_HTML
}

export function sampleSequenceHtml(): string {
  return SAMPLE_SEQUENCE_HTML
}

export function sampleFlowchartHtml(): string {
  return SAMPLE_FLOWCHART_HTML
}

export function sampleDataFlowHtml(): string {
  return SAMPLE_DATA_FLOW_HTML
}

export function sampleStateHtml(): string {
  return SAMPLE_STATE_HTML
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
