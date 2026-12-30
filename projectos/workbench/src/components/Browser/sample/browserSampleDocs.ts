/**
 * DEV-ONLY Browser HTML document bodies (PRD / Dev Plan / standard).
 * Delete with `sample/` before shipping.
 */
import { chip, tocLink, wrapBrowserDoc } from './browserDocShell'

export function sampleStandardDevDocHtml(): string {
  return wrapBrowserDoc({
    title: 'Browser HTML Docs · Standard guide',
    kindLabel: 'Standard doc',
    lede:
      'How Project OS uses self-contained HTML in the Browser Docs rail instead of Markdown — components, chips, TOC, and callouts for higher readability.',
    chipsHtml: [
      chip('Kind', 'Standard'),
      chip('Surface', 'Browser · Docs'),
      chip('Status', 'Sample', 'accent'),
      chip('Renderer', 'iframe srcDoc'),
    ].join(''),
    tocHtml: [
      tocLink('#why', 'Why HTML'),
      tocLink('#anatomy', 'Document anatomy'),
      tocLink('#patterns', 'UI patterns'),
      tocLink('#patterns-chips', 'Chips & metrics', true),
      tocLink('#patterns-tables', 'Tables & locks', true),
      tocLink('#agent', 'Agent contract'),
      tocLink('#checklist', 'Author checklist'),
    ].join(''),
    bodyHtml: `
      <section id="why">
        <h2>Why HTML instead of Markdown</h2>
        <p class="ink">Markdown is great for source control. It is weak for <strong>reading</strong> product and engineering intent inside the IDE.</p>
        <div class="grid-2">
          <div class="card">
            <h3>Markdown limits</h3>
            <p>Flat headings, plain tables, no sticky TOC, no status chips, no timeline affordances. Long PRDs become walls of text.</p>
          </div>
          <div class="card">
            <h3>HTML Docs gains</h3>
            <p>Self-contained <code>srcDoc</code> pages with tech-theme components: TOC, callouts, locked decisions, milestones — still sandboxed in Browser.</p>
          </div>
        </div>
        <div class="callout">
          <p class="label">Product rule</p>
          <p>Agent-generated development docs default to HTML Docs in Browser. Markdown remains for git-facing notes when needed.</p>
        </div>
      </section>

      <section id="anatomy">
        <h2>Document anatomy</h2>
        <ol>
          <li><strong>Hero</strong> — title, one-sentence lede, status chips</li>
          <li><strong>TOC</strong> — sticky left rail for long docs</li>
          <li><strong>Sections</strong> — one job each; prefer cards over prose walls</li>
          <li><strong>Footer</strong> — provenance / sample marker</li>
        </ol>
        <pre class="diagram">Browser Overlay
  ├─ Sidebar · Docs mode
  │    └─ HTML document list (title + close)
  └─ Center · BrowserHtmlDocView
       └─ iframe[sandbox] srcDoc={html}</pre>
      </section>

      <section id="patterns">
        <h2>UI patterns this sample demonstrates</h2>
        <h3 id="patterns-chips">Chips &amp; metrics</h3>
        <div class="metrics">
          <div class="metric"><div class="v">3</div><div class="k">Sample doc kinds</div></div>
          <div class="metric"><div class="v">1</div><div class="k">Sandbox iframe</div></div>
          <div class="metric"><div class="v">0</div><div class="k">Backend required</div></div>
        </div>
        <h3 id="patterns-tables">Tables &amp; locks</h3>
        <table>
          <thead><tr><th>Pattern</th><th>Use when</th><th>Avoid</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>Lock chip</strong></td>
              <td>Decision is fixed for the milestone</td>
              <td>Open questions masquerading as locks</td>
            </tr>
            <tr>
              <td><strong>Callout</strong></td>
              <td>One critical rule the reader must not miss</td>
              <td>Repeating every paragraph as a callout</td>
            </tr>
            <tr>
              <td><strong>Timeline</strong></td>
              <td>Ordered delivery / status narrative</td>
              <td>Fake progress without evidence</td>
            </tr>
          </tbody>
        </table>
        <p>Example lock: <span class="lock">D2 · srcDoc iframe</span></p>
      </section>

      <section id="agent">
        <h2>Agent contract (how docs get here)</h2>
        <ul>
          <li>Emit one self-contained HTML document (inline CSS OK).</li>
          <li>Use Project OS tech tokens (dark paper, hairline borders, no purple glow).</li>
          <li>Call <code>upsertHtmlDoc</code> / Browser Docs rail — do not dump Markdown into Chat as the primary artifact.</li>
          <li>Prefer PRD / Dev Plan templates when the task is product or delivery planning.</li>
        </ul>
      </section>

      <section id="checklist">
        <h2>Author checklist</h2>
        <details open>
          <summary>Before marking a doc “ready”</summary>
          <div class="body">
            <ul>
              <li>Hero chips answer status / owner / audience in under 2 seconds</li>
              <li>TOC covers every <code>h2</code></li>
              <li>At least one visual component (table, timeline, metrics, or diagram)</li>
              <li>No external scripts/fonts required for first paint</li>
            </ul>
          </div>
        </details>
      </section>
    `,
  })
}

export function samplePrdHtml(): string {
  return wrapBrowserDoc({
    title: 'Pulse Inbox · PRD',
    kindLabel: 'PRD',
    lede:
      'Sample product requirements for a team inbox surface — written as an HTML doc so status, goals, and acceptance stay scannable inside Browser.',
    chipsHtml: [
      chip('Kind', 'PRD'),
      chip('Status', 'Draft', 'warn'),
      chip('Audience', 'Product + Eng'),
      chip('Horizon', 'MVP'),
      chip('Sample', 'DEV', 'accent'),
    ].join(''),
    tocHtml: [
      tocLink('#overview', '1. Overview'),
      tocLink('#problem', '2. Problem'),
      tocLink('#goals', '3. Goals'),
      tocLink('#users', '4. Users'),
      tocLink('#scope', '5. Scope'),
      tocLink('#stories', '6. Stories'),
      tocLink('#acceptance', '7. Acceptance'),
      tocLink('#metrics', '8. Metrics'),
      tocLink('#open', '9. Open questions'),
    ].join(''),
    bodyHtml: `
      <section id="overview">
        <h2>1. Overview</h2>
        <div class="callout">
          <p class="label">One-liner</p>
          <p>A shared inbox where teammates triage threads, reply in context, and never lose empty / error states.</p>
        </div>
        <p>This PRD is a <strong>Browser HTML Doc sample</strong>. It shows how product intent should look when Markdown is replaced by componentized HTML.</p>
      </section>

      <section id="problem">
        <h2>2. Problem</h2>
        <table>
          <thead><tr><th>Pain</th><th>Today</th><th>Impact</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>Context loss</strong></td>
              <td>Long chat + email fragments</td>
              <td>Missed replies, duplicate asks</td>
            </tr>
            <tr>
              <td><strong>No empty/error UX</strong></td>
              <td>Blank screens</td>
              <td>Users think the product is broken</td>
            </tr>
            <tr>
              <td><strong>Unclear ownership</strong></td>
              <td>No assignee on thread</td>
              <td>Work stalls across teammates</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="goals">
        <h2>3. Goals / Non-goals</h2>
        <div class="grid-2">
          <div class="card">
            <h3>Goals</h3>
            <p>List → thread → reply loop. Empty and error states. Assign + unread filters. Ship as L1 wireframe first.</p>
          </div>
          <div class="card">
            <h3>Non-goals</h3>
            <p>Realtime presence cursors, mobile-native layouts, marketing site, or replacing email servers.</p>
          </div>
        </div>
      </section>

      <section id="users">
        <h2>4. Users</h2>
        <ul>
          <li><strong>IC engineer</strong> — triage review comments and agent asks</li>
          <li><strong>Tech lead</strong> — assign threads and watch SLA-ish unread</li>
          <li><strong>PM</strong> — track product questions without leaving Project OS</li>
        </ul>
      </section>

      <section id="scope">
        <h2>5. MVP scope</h2>
        <div class="metrics">
          <div class="metric"><div class="v">3</div><div class="k">Screens (list / thread / empty)</div></div>
          <div class="metric"><div class="v">1</div><div class="k">Error state</div></div>
          <div class="metric"><div class="v">L1</div><div class="k">Wireframe fidelity first</div></div>
        </div>
        <p>Delivery path: Diagram Graph · ui-wireframe pack → freeze → implement. Do not treat architecture HTML as UI acceptance truth.</p>
      </section>

      <section id="stories">
        <h2>6. User stories</h2>
        <table>
          <thead><tr><th>ID</th><th>Story</th><th>Priority</th></tr></thead>
          <tbody>
            <tr><td><span class="lock">US-1</span></td><td><strong>As an IC</strong>, I open Inbox and see unread threads with preview.</td><td>P0</td></tr>
            <tr><td><span class="lock">US-2</span></td><td><strong>As an IC</strong>, I open a thread and reply without losing scroll context.</td><td>P0</td></tr>
            <tr><td><span class="lock">US-3</span></td><td><strong>As a lead</strong>, I assign a thread so ownership is visible.</td><td>P1</td></tr>
            <tr><td><span class="lock">US-4</span></td><td><strong>As any user</strong>, empty and load-error states explain next action.</td><td>P0</td></tr>
          </tbody>
        </table>
      </section>

      <section id="acceptance">
        <h2>7. Acceptance</h2>
        <ul>
          <li>List renders ≥20 mock threads without layout jump</li>
          <li>Thread view shows header + message stack + composer</li>
          <li>Empty state CTA creates first compose path</li>
          <li>Error state offers Retry and does not blank the chrome</li>
          <li>PRD HTML opens in Browser Docs without external assets</li>
        </ul>
      </section>

      <section id="metrics">
        <h2>8. Success metrics (directional)</h2>
        <ul>
          <li>Time-to-first-reply in lab sessions ↓ vs chat-only baseline</li>
          <li>≥90% of recorded empty/error encounters show intentional copy</li>
        </ul>
      </section>

      <section id="open">
        <h2>9. Open questions</h2>
        <div class="callout warn">
          <p class="label">Not locked</p>
          <p>Do we bind Inbox to GitHub notifications in MVP, or keep it agent/session messages only?</p>
        </div>
      </section>
    `,
  })
}

export function sampleDevPlanHtml(): string {
  return wrapBrowserDoc({
    title: 'Pulse Inbox · Dev Plan',
    kindLabel: 'Dev Plan',
    lede:
      'Sample engineering delivery plan paired with the PRD — locked decisions, milestones, architecture sketch, and out-of-scope. HTML so locks and status stay visual.',
    chipsHtml: [
      chip('Kind', 'Dev Plan'),
      chip('Status', 'M1 in progress', 'ok'),
      chip('Pairs with', 'PRD sample'),
      chip('Host', 'Browser Docs'),
      chip('Sample', 'DEV', 'accent'),
    ].join(''),
    tocHtml: [
      tocLink('#status', 'Status'),
      tocLink('#locks', 'Locked decisions'),
      tocLink('#architecture', 'Architecture'),
      tocLink('#milestones', 'Milestones'),
      tocLink('#nongoals', 'Non-goals'),
      tocLink('#risks', 'Risks'),
      tocLink('#acceptance', 'Plan acceptance'),
    ].join(''),
    bodyHtml: `
      <section id="status">
        <h2>Status</h2>
        <p class="ink">MVP wireframe + Browser HTML Docs sample path. Implementation follows Diagram Graph · ui-wireframe freeze rules.</p>
        <ul class="timeline">
          <li class="done">
            <div class="when">M0</div>
            <div class="what">PRD + Dev Plan HTML samples</div>
            <p class="why">Readable docs in Browser Docs rail without Markdown walls.</p>
          </li>
          <li class="active">
            <div class="when">M1</div>
            <div class="what">L1 wireframe pack (list / thread / empty / error)</div>
            <p class="why">Hosted in Diagram Graph; freeze before implement.</p>
          </li>
          <li>
            <div class="when">M2</div>
            <div class="what">Implement against pack + gap notebook</div>
            <p class="why">Agent handoff; acceptance checkboxes in Product Lab.</p>
          </li>
        </ul>
      </section>

      <section id="locks">
        <h2>Locked decisions</h2>
        <table>
          <thead><tr><th>#</th><th>Decision</th><th>Lock</th><th>Since</th></tr></thead>
          <tbody>
            <tr>
              <td><span class="lock">D1</span></td>
              <td><strong>Doc format</strong></td>
              <td>HTML Docs in Browser (not Markdown primary)</td>
              <td>2026-11-08</td>
            </tr>
            <tr>
              <td><span class="lock">D2</span></td>
              <td><strong>UI truth</strong></td>
              <td>ui-wireframe pack; architecture HTML is not acceptance</td>
              <td>2026-11-06</td>
            </tr>
            <tr>
              <td><span class="lock">D3</span></td>
              <td><strong>Host surface</strong></td>
              <td>Diagram Graph for wireframes; Browser for PRD/Dev Plan HTML</td>
              <td>2026-11-08</td>
            </tr>
            <tr>
              <td><span class="lock">D4</span></td>
              <td><strong>Style</strong></td>
              <td>Project OS tech tokens; no glass / purple gradients</td>
              <td>2026-11-06</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="architecture">
        <h2>Architecture (sketch)</h2>
        <pre class="diagram">Chat / Agent
  └─ upsertHtmlDoc(PRD | Dev Plan | Standard)
       └─ BrowserStore.htmlDocs
            └─ BrowserHtmlDocView (sandbox iframe)

Wireframe path (separate):
  DiagramGraph · typeHint=ui-wireframe
    └─ WireframePackWorkspace</pre>
        <div class="callout">
          <p class="label">Boundary</p>
          <p>Dev Plan describes delivery. It does not replace Function Map or GitHub Graph as sources of structural truth.</p>
        </div>
      </section>

      <section id="milestones">
        <h2>Milestones</h2>
        <div class="grid-2">
          <div class="card">
            <h3>M1 — Wireframe</h3>
            <p>Generate Inbox pack, annotate regions, freeze main path, record open gaps.</p>
          </div>
          <div class="card">
            <h3>M2 — Implement</h3>
            <p>Realize screens, keep gap notebook honest, verify via Product Lab checklist.</p>
          </div>
        </div>
      </section>

      <section id="nongoals">
        <h2>Non-goals</h2>
        <ul>
          <li>Building a second Docs product outside Browser</li>
          <li>Auto-syncing every Markdown file in <code>docs/</code> into HTML</li>
          <li>Interactive editing of HTML Docs in MVP (view + regenerate)</li>
        </ul>
      </section>

      <section id="risks">
        <h2>Risks</h2>
        <table>
          <thead><tr><th>Risk</th><th>Mitigation</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>Agents emit weak HTML</strong></td>
              <td>Ship templates (this sample) + style shell; reject bare Markdown dumps</td>
            </tr>
            <tr>
              <td><strong>Docs drift from wireframes</strong></td>
              <td>PRD links pack id; Dev Plan acceptance requires freeze checksum</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section id="acceptance">
        <h2>Plan acceptance</h2>
        <details open>
          <summary>M0 sample gate (this doc)</summary>
          <div class="body">
            <ul>
              <li>Opens from Browser Sample in any repo</li>
              <li>Shows locks, timeline, architecture sketch without network</li>
              <li>Pairs with PRD sample via chips / TOC language</li>
            </ul>
          </div>
        </details>
      </section>
    `,
  })
}
