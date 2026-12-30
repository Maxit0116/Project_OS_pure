import {
  hydrateCollaborationDirectory,
  resetCollaborationDirectory,
} from './collaborationDirectory'

/** Shared roster + agents for collaboration unit tests (replaces former MOCK_PEOPLE). */
export function installTestCollaborationDirectory(): void {
  resetCollaborationDirectory()
  hydrateCollaborationDirectory({
    people: [
      {
        id: 'person_me',
        displayName: 'You',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'you',
        isSelf: true,
      },
      {
        id: 'person_carol',
        displayName: 'Carol',
        roleTags: ['manager'],
        departmentId: 'dept_platform',
        githubLogin: 'carol',
      },
      {
        id: 'person_alice',
        displayName: 'Alice',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'alice',
      },
      {
        id: 'person_bob',
        displayName: 'Bob',
        roleTags: ['backend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'bob',
      },
      {
        id: 'person_agent',
        displayName: 'Loop Agent',
        roleTags: ['agent'],
        departmentId: 'dept_platform',
        githubLogin: 'loop-agent',
        isAgent: true,
      },
      {
        id: 'person_dave',
        displayName: 'Dave',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: 'person_me',
        githubLogin: 'dave',
      },
    ],
    departments: [{ id: 'dept_platform', name: 'Platform' }],
    repos: [
      { key: 'acme/app-web', current: true },
      { key: 'acme/api-core' },
    ],
    agents: [
      {
        id: 'agent_fe_specialist',
        displayName: 'Frontend Specialist',
        roleLabel: 'Frontend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities:
          'Workbench UI, notification surfaces, Reminder Graph chrome, design-token hygiene.',
        boundaries: 'Does not own API contracts or infra deploy.',
        capabilities: 'React · CSS Modules · a11y review',
        taskTypes: 'UI implementation · polish',
        installed: true,
      },
      {
        id: 'agent_be_specialist',
        displayName: 'Backend Specialist',
        roleLabel: 'Backend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities: 'Session/API contracts, graph sync endpoints.',
        boundaries: 'Does not change workbench chrome.',
        capabilities: 'HTTP APIs · schema design',
        taskTypes: 'API design · endpoint fixes',
        installed: true,
      },
      {
        id: 'agent_qa_specialist',
        displayName: 'QA Specialist',
        roleLabel: 'QA',
        departmentId: 'quality_infrastructure',
        departmentLabel: 'Quality & Infrastructure',
        responsibilities: 'Acceptance criteria, regression plans.',
        boundaries: 'Does not implement features.',
        capabilities: 'Test plans · edge-case matrices',
        taskTypes: 'Acceptance review · regression plan',
        installed: true,
      },
      {
        id: 'agent_arch_specialist',
        displayName: 'Architecture Specialist',
        roleLabel: 'Architecture',
        departmentId: 'product_architecture',
        departmentLabel: 'Product & Architecture',
        responsibilities: 'Cross-cutting design, module boundaries.',
        boundaries: 'Advisory unless assigned.',
        capabilities: 'System design · ADR drafts',
        taskTypes: 'Design review · ADR',
        installed: true,
      },
    ],
  })
}
