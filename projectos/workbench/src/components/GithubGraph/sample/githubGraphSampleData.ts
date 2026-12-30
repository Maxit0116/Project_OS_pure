/**
 * DEV-ONLY GitHub Graph sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 *
 * Design intent baked into the fixture:
 * - Partition tree = working partitions (slash paths, PRs, worktrees)
 * - Feature tree = "what we are building" (Project OS features ≠ git refs)
 * - Git history = real parent SHAs (merge topology, not a fake timeline)
 * - Typed relations connect layers; focus jumps do not invent links
 */
import type {
  GithubFeature,
  GithubGraphActiveMode,
  GithubGraphNavState,
  GithubHistoryScope,
  GithubRelation,
  WorkspaceGitCheckRun,
  WorkspaceGitCommit,
  WorkspaceGitCommitDetail,
} from '@contracts/index'
import { DEFAULT_GITHUB_GRAPH_NAV } from '@contracts/index'
import type { BuildGithubGraphBranch } from '../buildGithubGraphModel'

export const GITHUB_GRAPH_SAMPLE_MARK = 'dev-github-graph-sample'

export type GithubGraphSampleScenario =
  | 'partition'
  | 'features'
  | 'history'
  | 'dirty'

/** Stable 40-char hex SHAs — real-looking, deterministic. */
export const SAMPLE_SHA = {
  root: 'a100000000000000000000000000000000000001',
  main1: 'a200000000000000000000000000000000000002',
  main2: 'a300000000000000000000000000000000000003',
  auth1: 'b100000000000000000000000000000000000001',
  auth2: 'b200000000000000000000000000000000000002',
  login1: 'b300000000000000000000000000000000000003',
  bill1: 'c100000000000000000000000000000000000001',
  bill2: 'c200000000000000000000000000000000000002',
  merge: 'd100000000000000000000000000000000000001',
} as const

export type GithubGraphSampleModelInput = {
  repoLabel: string
  defaultBranch: string | null
  currentBranch: string | null
  remoteUrl?: string
  dirty: boolean
  branches: BuildGithubGraphBranch[]
  pullRequests: Array<{
    number: number
    title: string
    url: string
    headRef: string
    baseRef: string
    state: 'open' | 'closed' | 'merged'
  }>
  worktrees: Array<{ id: string; branch?: string | null }>
  parentByBranchName: Record<string, string>
  commits: WorkspaceGitCommit[]
  commitsTruncated: boolean
  features: GithubFeature[]
  relations: GithubRelation[]
}

export interface GithubGraphSampleSnapshot {
  scenario: GithubGraphSampleScenario
  modelInput: GithubGraphSampleModelInput
  /** Applied after assembleGithubDomainModel so swimlane / focus get tip SHAs. */
  branchHeadShas: Record<string, string>
  prHeadShas: Record<number, string>
  githubConnected: boolean
  navSeed: GithubGraphNavState
  selectedId: string | null
  commitDetails: Record<string, WorkspaceGitCommitDetail>
  checkRunsBySha: Record<string, WorkspaceGitCheckRun[]>
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

const T0 = Date.parse('2026-11-01T10:00:00.000Z')

function branch(
  name: string,
  opts: Partial<BuildGithubGraphBranch> & { current?: boolean } = {},
): BuildGithubGraphBranch {
  return {
    id: `branch:${name}`,
    name,
    current: Boolean(opts.current),
    remote: Boolean(opts.remote),
    ...(opts.upstream ? { upstream: opts.upstream } : {}),
    ...(opts.ahead !== undefined ? { ahead: opts.ahead } : {}),
    ...(opts.behind !== undefined ? { behind: opts.behind } : {}),
    ...(opts.pending ? { pending: true } : {}),
  }
}

function baseFeatures(): GithubFeature[] {
  return [
    {
      id: 'feat:auth',
      title: 'Auth',
      description:
        'Sign-in surface for Pulse. Feature Tree answers “what we are building”; branches/PRs hang off typed relations.',
      status: 'active',
      assigneeIds: ['alice'],
      updatedAt: iso(T0 + 86_400_000 * 5),
      issueRef: {
        number: 18,
        url: 'https://github.com/acme/pulse/issues/18',
        state: 'open',
      },
    },
    {
      id: 'feat:auth-login',
      title: 'Login form',
      description: 'Email + password path under Auth.',
      status: 'active',
      parentFeatureId: 'feat:auth',
      assigneeIds: ['alice'],
      updatedAt: iso(T0 + 86_400_000 * 6),
    },
    {
      id: 'feat:auth-oauth',
      title: 'OAuth providers',
      description: 'Planned Google / GitHub OAuth — no branch yet (honest empty link).',
      status: 'planned',
      parentFeatureId: 'feat:auth',
      updatedAt: iso(T0 + 86_400_000 * 4),
    },
    {
      id: 'feat:billing',
      title: 'Billing',
      description: 'Checkout + invoices. Depends on Auth; blocked until login lands.',
      status: 'blocked',
      assigneeIds: ['bob'],
      updatedAt: iso(T0 + 86_400_000 * 7),
      issueRef: {
        number: 31,
        url: 'https://github.com/acme/pulse/issues/31',
        state: 'open',
      },
    },
  ]
}

function baseRelations(): GithubRelation[] {
  return [
    {
      id: 'rel:auth-branch',
      kind: 'feature-implemented-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'branch',
      toKey: 'alice/auth',
      source: 'user',
      createdAt: iso(T0 + 86_400_000 * 3),
      stale: false,
    },
    {
      id: 'rel:login-branch',
      kind: 'feature-implemented-by',
      fromType: 'feature',
      fromKey: 'feat:auth-login',
      toType: 'branch',
      toKey: 'alice/auth/login',
      source: 'user',
      createdAt: iso(T0 + 86_400_000 * 4),
      stale: false,
    },
    {
      id: 'rel:auth-pr',
      kind: 'feature-reviewed-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'pr',
      toKey: '42',
      source: 'user',
      createdAt: iso(T0 + 86_400_000 * 5),
      stale: false,
    },
    {
      id: 'rel:billing-depends',
      kind: 'feature-depends',
      fromType: 'feature',
      fromKey: 'feat:billing',
      toType: 'feature',
      toKey: 'feat:auth',
      source: 'user',
      createdAt: iso(T0 + 86_400_000 * 2),
      stale: false,
    },
    {
      id: 'rel:billing-branch',
      kind: 'feature-implemented-by',
      fromType: 'feature',
      fromKey: 'feat:billing',
      toType: 'branch',
      toKey: 'bob/billing',
      source: 'user',
      createdAt: iso(T0 + 86_400_000 * 5),
      stale: false,
    },
    {
      id: 'rel:billing-pr',
      kind: 'feature-reviewed-by',
      fromType: 'feature',
      fromKey: 'feat:billing',
      toType: 'pr',
      toKey: '55',
      source: 'heuristic',
      createdAt: iso(T0 + 86_400_000 * 6),
      stale: false,
    },
  ]
}

function baseCommits(): WorkspaceGitCommit[] {
  return [
    {
      sha: SAMPLE_SHA.root,
      parentShas: [],
      message: 'chore: initial commit',
      authorName: 'Ada',
      authorEmail: 'ada@acme.dev',
      authoredAt: iso(T0),
      additions: 42,
      deletions: 0,
    },
    {
      sha: SAMPLE_SHA.main1,
      parentShas: [SAMPLE_SHA.root],
      message: 'feat: project scaffold',
      authorName: 'Ada',
      authorEmail: 'ada@acme.dev',
      authoredAt: iso(T0 + 86_400_000),
      additions: 128,
      deletions: 4,
    },
    {
      sha: SAMPLE_SHA.main2,
      parentShas: [SAMPLE_SHA.main1],
      message: 'chore: ci baseline',
      authorName: 'Ada',
      authorEmail: 'ada@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 2),
      additions: 36,
      deletions: 2,
    },
    {
      sha: SAMPLE_SHA.auth1,
      parentShas: [SAMPLE_SHA.main1],
      message: 'feat(auth): session cookie',
      authorName: 'Alice',
      authorEmail: 'alice@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 3),
      additions: 54,
      deletions: 6,
    },
    {
      sha: SAMPLE_SHA.auth2,
      parentShas: [SAMPLE_SHA.auth1],
      message: 'feat(auth): login API',
      authorName: 'Alice',
      authorEmail: 'alice@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 4),
      additions: 60,
      deletions: 3,
    },
    {
      sha: SAMPLE_SHA.login1,
      parentShas: [SAMPLE_SHA.auth2],
      message: 'feat(auth): login form polish',
      authorName: 'Alice',
      authorEmail: 'alice@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 5),
      additions: 22,
      deletions: 8,
    },
    {
      sha: SAMPLE_SHA.bill1,
      parentShas: [SAMPLE_SHA.main2],
      message: 'feat(billing): price table',
      authorName: 'Bob',
      authorEmail: 'bob@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 4),
      additions: 80,
      deletions: 0,
    },
    {
      sha: SAMPLE_SHA.bill2,
      parentShas: [SAMPLE_SHA.bill1],
      message: 'feat(billing): checkout draft',
      authorName: 'Bob',
      authorEmail: 'bob@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 6),
      additions: 64,
      deletions: 0,
    },
    {
      sha: SAMPLE_SHA.merge,
      parentShas: [SAMPLE_SHA.main2, SAMPLE_SHA.auth2],
      message: 'Merge pull request #41 from alice/auth',
      authorName: 'Ada',
      authorEmail: 'ada@acme.dev',
      authoredAt: iso(T0 + 86_400_000 * 7),
      additions: 60,
      deletions: 3,
    },
  ]
}

function baseBranches(current = 'alice/auth'): BuildGithubGraphBranch[] {
  return [
    branch('main', {
      current: current === 'main',
      remote: false,
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
    }),
    branch('alice/auth', {
      current: current === 'alice/auth',
      remote: false,
      upstream: 'origin/alice/auth',
      ahead: 2,
      behind: 1,
    }),
    branch('alice/auth/login', {
      current: current === 'alice/auth/login',
      remote: false,
      ahead: 1,
      behind: 0,
    }),
    branch('bob/billing', {
      current: current === 'bob/billing',
      remote: false,
      upstream: 'origin/bob/billing',
      ahead: 2,
      behind: 0,
    }),
    branch('release/1.2', {
      current: false,
      remote: true,
      ahead: 0,
      behind: 3,
    }),
  ]
}

function basePullRequests() {
  return [
    {
      number: 42,
      title: 'Auth login polish',
      url: 'https://github.com/acme/pulse/pull/42',
      headRef: 'alice/auth',
      baseRef: 'main',
      state: 'open' as const,
    },
    {
      number: 55,
      title: 'Billing checkout draft',
      url: 'https://github.com/acme/pulse/pull/55',
      headRef: 'bob/billing',
      baseRef: 'main',
      state: 'open' as const,
    },
  ]
}

function branchHeadShas(): Record<string, string> {
  return {
    main: SAMPLE_SHA.merge,
    'alice/auth': SAMPLE_SHA.auth2,
    'alice/auth/login': SAMPLE_SHA.login1,
    'bob/billing': SAMPLE_SHA.bill2,
    'release/1.2': SAMPLE_SHA.main2,
  }
}

function prHeadShas(): Record<number, string> {
  return {
    42: SAMPLE_SHA.auth2,
    55: SAMPLE_SHA.bill2,
  }
}

function commitDetail(
  sha: string,
  files: WorkspaceGitCommitDetail['files'],
  patch: string,
): WorkspaceGitCommitDetail {
  const commit = baseCommits().find((item) => item.sha === sha)
  return {
    ok: true,
    message: '',
    ...(commit ? { commit } : {}),
    files,
    patch,
    patchTruncated: false,
  }
}

function baseCommitDetails(): Record<string, WorkspaceGitCommitDetail> {
  return {
    [SAMPLE_SHA.auth2]: commitDetail(
      SAMPLE_SHA.auth2,
      [
        { path: 'app/api/auth/login/route.ts', status: 'added', additions: 48, deletions: 0 },
        { path: 'lib/session.ts', status: 'modified', additions: 12, deletions: 3 },
      ],
      [
        'diff --git a/app/api/auth/login/route.ts b/app/api/auth/login/route.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/app/api/auth/login/route.ts',
        '@@ -0,0 +1,3 @@',
        "+export async function POST() { return Response.json({ ok: true }) }",
        '',
        'diff --git a/lib/session.ts b/lib/session.ts',
        '--- a/lib/session.ts',
        '+++ b/lib/session.ts',
        '@@ -1,3 +1,4 @@',
        "+export function readSession() { return null }",
      ].join('\n'),
    ),
    [SAMPLE_SHA.login1]: commitDetail(
      SAMPLE_SHA.login1,
      [
        {
          path: 'components/LoginForm.tsx',
          status: 'modified',
          additions: 22,
          deletions: 8,
        },
      ],
      [
        'diff --git a/components/LoginForm.tsx b/components/LoginForm.tsx',
        '--- a/components/LoginForm.tsx',
        '+++ b/components/LoginForm.tsx',
        '@@ -10,6 +10,8 @@',
        '+  <button type="submit">Sign in</button>',
      ].join('\n'),
    ),
    [SAMPLE_SHA.merge]: commitDetail(
      SAMPLE_SHA.merge,
      [
        { path: 'app/api/auth/login/route.ts', status: 'added', additions: 48, deletions: 0 },
        { path: 'lib/session.ts', status: 'modified', additions: 12, deletions: 3 },
      ],
      'Merge commit — see parents for file-level diffs.\n',
    ),
    [SAMPLE_SHA.bill2]: commitDetail(
      SAMPLE_SHA.bill2,
      [
        {
          path: 'app/checkout/page.tsx',
          status: 'added',
          additions: 64,
          deletions: 0,
        },
      ],
      [
        'diff --git a/app/checkout/page.tsx b/app/checkout/page.tsx',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/app/checkout/page.tsx',
        '@@ -0,0 +1,2 @@',
        "+export default function Checkout() { return <main>Checkout</main> }",
      ].join('\n'),
    ),
  }
}

function baseCheckRuns(): Record<string, WorkspaceGitCheckRun[]> {
  return {
    [SAMPLE_SHA.auth2]: [
      {
        id: 1001,
        name: 'CI',
        status: 'completed',
        conclusion: 'success',
        htmlUrl: 'https://github.com/acme/pulse/actions/runs/1001',
      },
      {
        id: 1002,
        name: 'Lint',
        status: 'completed',
        conclusion: 'success',
        htmlUrl: 'https://github.com/acme/pulse/actions/runs/1002',
      },
    ],
    [SAMPLE_SHA.bill2]: [
      {
        id: 1003,
        name: 'CI',
        status: 'in_progress',
        conclusion: null,
        htmlUrl: 'https://github.com/acme/pulse/actions/runs/1003',
      },
    ],
  }
}

function repoHistoryScope(): GithubHistoryScope {
  return {
    sourceKind: 'default',
    sourceId: 'default:main',
    branchRefs: ['main', 'alice/auth', 'alice/auth/login', 'bob/billing'],
    highlightBranchRefs: ['main'],
    window: { kind: 'commit-cap', commitCap: 200 },
    firstParentOnly: false,
    returnMode: 'partition',
  }
}

function featureHistoryScope(): GithubHistoryScope {
  return {
    sourceKind: 'feature',
    sourceId: 'feat:auth',
    branchRefs: ['alice/auth', 'alice/auth/login'],
    highlightFeatureId: 'feat:auth',
    highlightBranchRefs: ['alice/auth'],
    window: { kind: 'commit-cap', commitCap: 200 },
    firstParentOnly: false,
    returnMode: 'feature-tree',
  }
}

function buildModelInput(opts: {
  dirty: boolean
  currentBranch: string
}): GithubGraphSampleModelInput {
  return {
    repoLabel: 'acme/pulse',
    defaultBranch: 'main',
    currentBranch: opts.currentBranch,
    remoteUrl: 'https://github.com/acme/pulse.git',
    dirty: opts.dirty,
    branches: baseBranches(opts.currentBranch),
    pullRequests: basePullRequests(),
    worktrees: [{ id: 'wt-agent-auth', branch: 'alice/auth' }],
    parentByBranchName: {
      'alice/auth/login': 'branch:alice/auth',
    },
    commits: baseCommits(),
    commitsTruncated: false,
    features: baseFeatures(),
    relations: baseRelations(),
  }
}

function navForMode(
  mode: GithubGraphActiveMode,
  extra: Partial<GithubGraphNavState> = {},
): GithubGraphNavState {
  return {
    ...DEFAULT_GITHUB_GRAPH_NAV,
    activeMode: mode,
    expandedFeatureIds: ['feat:auth'],
    visibleOverlays: {
      pullRequests: true,
      ciChecks: true,
      fileBadges: false,
    },
    ...extra,
  }
}

export function buildGithubGraphSampleSnapshot(
  scenario: GithubGraphSampleScenario,
): GithubGraphSampleSnapshot {
  const shared = {
    branchHeadShas: branchHeadShas(),
    prHeadShas: prHeadShas(),
    commitDetails: baseCommitDetails(),
    checkRunsBySha: baseCheckRuns(),
  }

  if (scenario === 'dirty') {
    return {
      scenario,
      ...shared,
      modelInput: buildModelInput({ dirty: true, currentBranch: 'alice/auth' }),
      githubConnected: true,
      navSeed: navForMode('partition'),
      selectedId: 'branch:alice/auth',
    }
  }

  if (scenario === 'features') {
    return {
      scenario,
      ...shared,
      modelInput: buildModelInput({ dirty: false, currentBranch: 'alice/auth' }),
      githubConnected: true,
      navSeed: navForMode('feature-tree', {
        focusedFeatureId: 'feat:auth',
        selectedEntityId: 'feature:feat:auth',
      }),
      selectedId: 'feature:feat:auth',
    }
  }

  if (scenario === 'history') {
    return {
      scenario,
      ...shared,
      modelInput: buildModelInput({ dirty: false, currentBranch: 'main' }),
      githubConnected: true,
      navSeed: navForMode('git-history', {
        historyScope: repoHistoryScope(),
        focusedBranchRef: 'main',
        selectedCommitSha: SAMPLE_SHA.merge,
      }),
      selectedId: null,
    }
  }

  // partition (default showcase)
  return {
    scenario: 'partition',
    ...shared,
    modelInput: buildModelInput({ dirty: false, currentBranch: 'alice/auth' }),
    githubConnected: true,
    navSeed: navForMode('partition', {
      focusedBranchRef: 'alice/auth',
      selectedEntityId: 'branch:alice/auth',
    }),
    selectedId: 'branch:alice/auth',
  }
}

/** Feature-scoped history seed for toolbar “jump to auth history” demos. */
export function sampleFeatureHistoryScope(): GithubHistoryScope {
  return featureHistoryScope()
}
