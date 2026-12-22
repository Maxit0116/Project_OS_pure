import {
  CreateDecisionInputSchema,
  CreateIdeaInputObjectSchema,
  EndWorkInputSchema,
  LOCAL_SELF_PERSON_ID,
  UpdateDecisionInputSchema,
  UpsertTeamPersonInputSchema,
  emptyTeamCooperationDocument,
  teamSnapshotFromDocument,
  type CollaborationDirectory,
  type CollaborationDirectoryAgent,
  type ContinueHandoffResult,
  type CreateDecisionInput,
  type CreateIdeaInput,
  type EndWorkInput,
  type ImportMeetingNotesResult,
  type TeamAcceptance,
  type TeamCooperationDocument,
  type TeamIdea,
  type TeamMeeting,
  type TeamPerson,
  type TeamSnapshot,
  type UpdateDecisionInput,
  type UpsertTeamPersonInput,
} from "../../contracts/team-cooperation.js";
import {
  readTeamCooperation,
  writeTeamCooperation,
} from "./team-cooperation-store.js";

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function persist(
  workspaceRoot: string,
  document: TeamCooperationDocument,
): TeamSnapshot {
  return teamSnapshotFromDocument(writeTeamCooperation(workspaceRoot, document));
}

export function getTeamSnapshot(
  workspaceRoot: string,
  projectId?: string,
): TeamSnapshot {
  return teamSnapshotFromDocument(readTeamCooperation(workspaceRoot, projectId));
}

export function setActivePerson(
  workspaceRoot: string,
  personId: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  if (!doc.roster.some((person) => person.id === personId)) {
    throw new Error(`Unknown team person '${personId}'`);
  }
  return persist(workspaceRoot, { ...doc, activePersonId: personId });
}

export function upsertRosterPerson(
  workspaceRoot: string,
  input: UpsertTeamPersonInput,
  projectId?: string,
): TeamSnapshot {
  const parsed = UpsertTeamPersonInputSchema.parse(input);
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const id = parsed.id ?? newId("person");
  const existing = doc.roster.find((person) => person.id === id);
  const nextPerson: TeamPerson = {
    id,
    displayName: parsed.displayName,
    emails: parsed.emails ?? existing?.emails ?? [],
    gitAuthors: parsed.gitAuthors ?? existing?.gitAuthors ?? [],
    roleTags: parsed.roleTags ?? existing?.roleTags ?? [],
    departmentId: parsed.departmentId ?? existing?.departmentId,
    managerId: parsed.managerId ?? existing?.managerId,
    githubLogin: parsed.githubLogin ?? existing?.githubLogin,
    isSelf: existing?.isSelf ?? id === LOCAL_SELF_PERSON_ID,
    isAgent: parsed.isAgent ?? existing?.isAgent,
  };
  const roster = existing
    ? doc.roster.map((person) => (person.id === id ? nextPerson : person))
    : [...doc.roster, nextPerson];
  return persist(workspaceRoot, { ...doc, roster });
}

export function removeRosterPerson(
  workspaceRoot: string,
  personId: string,
  projectId?: string,
): TeamSnapshot {
  if (personId === LOCAL_SELF_PERSON_ID) {
    throw new Error("Cannot remove the local self person");
  }
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const roster = doc.roster.filter((person) => person.id !== personId);
  const activePersonId =
    doc.activePersonId === personId ? LOCAL_SELF_PERSON_ID : doc.activePersonId;
  return persist(workspaceRoot, { ...doc, roster, activePersonId });
}

function upsertCollab(
  doc: TeamCooperationDocument,
  nodeId: string,
  patch: {
    ownerPersonId?: string | null;
    collabStatus?: TeamCooperationDocument["collab"][number]["collabStatus"];
    relatedDecisionIds?: string[];
  },
): TeamCooperationDocument {
  const existing = doc.collab.find((entry) => entry.nodeId === nodeId);
  const ownerPersonId =
    patch.ownerPersonId === null
      ? undefined
      : patch.ownerPersonId !== undefined
        ? patch.ownerPersonId
        : existing?.ownerPersonId;
  const next = {
    nodeId,
    ownerPersonId,
    collabStatus: patch.collabStatus ?? existing?.collabStatus ?? "unclaimed",
    relatedArtifactIds: existing?.relatedArtifactIds ?? [],
    relatedDecisionIds:
      patch.relatedDecisionIds ?? existing?.relatedDecisionIds ?? [],
  };
  const collab = existing
    ? doc.collab.map((entry) => (entry.nodeId === nodeId ? next : entry))
    : [...doc.collab, next];
  return { ...doc, collab };
}

export function claimNode(
  workspaceRoot: string,
  nodeId: string,
  personId?: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const ownerId = personId ?? doc.activePersonId;
  if (!doc.roster.some((person) => person.id === ownerId)) {
    throw new Error(`Unknown team person '${ownerId}'`);
  }
  const existing = doc.collab.find((entry) => entry.nodeId === nodeId);
  if (
    existing?.ownerPersonId &&
    existing.ownerPersonId !== ownerId &&
    existing.collabStatus !== "unclaimed" &&
    existing.collabStatus !== "accepted"
  ) {
    throw new Error(`Node '${nodeId}' is already claimed by ${existing.ownerPersonId}`);
  }
  return persist(
    workspaceRoot,
    upsertCollab(doc, nodeId, {
      ownerPersonId: ownerId,
      collabStatus: "in_progress",
    }),
  );
}

export function markNodePlanned(
  workspaceRoot: string,
  nodeId: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  return persist(
    workspaceRoot,
    upsertCollab(doc, nodeId, { collabStatus: "planned" }),
  );
}

export function completeFeature(
  workspaceRoot: string,
  nodeId: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  return persist(
    workspaceRoot,
    upsertCollab(doc, nodeId, { collabStatus: "ai_review" }),
  );
}

export function submitAcceptance(
  workspaceRoot: string,
  nodeId: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const withStatus = upsertCollab(doc, nodeId, {
    collabStatus: "waiting_acceptance",
  });
  const open = withStatus.acceptances.find(
    (item) => item.nodeId === nodeId && item.status === "open",
  );
  if (open) {
    return persist(workspaceRoot, withStatus);
  }
  const acceptance: TeamAcceptance = {
    id: newId("acc"),
    nodeId,
    requestedBy: withStatus.activePersonId,
    status: "open",
    checklist: [
      {
        id: newId("chk"),
        requirement: `Acceptance for ${nodeId}`,
        result: "unverifiable",
        evidence: [],
        must: true,
      },
    ],
    createdAt: new Date().toISOString(),
  };
  return persist(workspaceRoot, {
    ...withStatus,
    acceptances: [...withStatus.acceptances, acceptance],
  });
}

export function resolveAcceptance(
  workspaceRoot: string,
  input: {
    acceptanceId?: string;
    nodeId?: string;
    action: "accept" | "reject";
    reviewerNote?: string;
    acceptWithGap?: boolean;
  },
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const target =
    (input.acceptanceId
      ? doc.acceptances.find((item) => item.id === input.acceptanceId)
      : undefined) ??
    doc.acceptances.find(
      (item) =>
        item.nodeId === input.nodeId &&
        (item.status === "open" || !input.nodeId),
    ) ??
    doc.acceptances.find((item) => item.nodeId === input.nodeId);

  if (!target) {
    throw new Error("No open acceptance found");
  }

  const status: TeamAcceptance["status"] =
    input.action === "reject"
      ? "rejected"
      : input.acceptWithGap
        ? "accepted_with_gap"
        : "accepted";

  const acceptances: TeamAcceptance[] = doc.acceptances.map((item) =>
    item.id === target.id
      ? {
          ...item,
          status,
          reviewerNote: input.reviewerNote,
          reviewerPersonId: doc.activePersonId,
          resolvedAt: new Date().toISOString(),
        }
      : item,
  );

  let next: TeamCooperationDocument = { ...doc, acceptances };
  if (status === "accepted" || status === "accepted_with_gap") {
    next = upsertCollab(next, target.nodeId, { collabStatus: "accepted" });
  } else {
    next = upsertCollab(next, target.nodeId, { collabStatus: "in_progress" });
  }
  return persist(workspaceRoot, next);
}

export function endWork(
  workspaceRoot: string,
  input: EndWorkInput = {},
  projectId?: string,
): TeamSnapshot {
  const parsed = EndWorkInputSchema.parse(input);
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const toPersonId =
    parsed.toPersonId ??
    doc.roster.find((person) => !person.isSelf && person.id !== doc.activePersonId)
      ?.id ??
    doc.activePersonId;

  const focusedNodeId =
    parsed.nodeId ??
    doc.collab.find(
      (entry) =>
        entry.ownerPersonId === doc.activePersonId &&
        entry.collabStatus === "in_progress",
    )?.nodeId;

  const handoff = {
    id: newId("handoff"),
    fromPersonId: doc.activePersonId,
    toPersonId,
    createdAt: new Date().toISOString(),
    currentWorkSnapshot: {
      version: "0.1.0",
      projectId: doc.projectId ?? projectId,
      focusedNodeId: focusedNodeId ?? null,
      recentChanges: [],
      unresolvedErrors: [],
    },
    completedNodeIds: [],
    currentSummary: parsed.summary?.trim() || "Work paused; handoff recorded.",
    blocked: parsed.blocked ?? [],
    nextSteps: parsed.nextSteps ?? [],
    importantContext: parsed.importantContext,
    uncommittedPaths: [],
    suggestedOwnerPersonId: toPersonId,
  };

  let next: TeamCooperationDocument = {
    ...doc,
    handoffs: [handoff, ...doc.handoffs],
  };
  if (focusedNodeId) {
    next = upsertCollab(next, focusedNodeId, {
      ownerPersonId: null,
      collabStatus: "unclaimed",
    });
  }
  return persist(workspaceRoot, next);
}

export function continueHandoff(
  workspaceRoot: string,
  handoffId: string,
  confirmOverwrite = false,
  projectId?: string,
): ContinueHandoffResult {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const handoff = doc.handoffs.find((item) => item.id === handoffId);
  if (!handoff) {
    throw new Error(`Unknown handoff '${handoffId}'`);
  }

  const activeOwned = doc.collab.filter(
    (entry) =>
      entry.ownerPersonId === doc.activePersonId &&
      (entry.collabStatus === "in_progress" || entry.collabStatus === "ai_review"),
  );
  if (activeOwned.length > 0 && !confirmOverwrite) {
    return {
      kind: "needs_overwrite_confirm",
      handoffId,
      snapshot: teamSnapshotFromDocument(doc),
    };
  }

  const focusedNodeId =
    typeof handoff.currentWorkSnapshot.focusedNodeId === "string"
      ? handoff.currentWorkSnapshot.focusedNodeId
      : undefined;

  let next: TeamCooperationDocument = {
    ...doc,
    activePersonId: handoff.toPersonId,
    handoffs: doc.handoffs.map((item) =>
      item.id === handoffId
        ? { ...item, continuedAt: new Date().toISOString() }
        : item,
    ),
  };

  if (focusedNodeId) {
    next = upsertCollab(next, focusedNodeId, {
      ownerPersonId: handoff.toPersonId,
      collabStatus: "in_progress",
    });
  }

  const snapshot = persist(workspaceRoot, next);
  return { kind: "ok", snapshot };
}

export function saveDecision(
  workspaceRoot: string,
  input: CreateDecisionInput,
  projectId?: string,
): TeamSnapshot {
  const parsed = CreateDecisionInputSchema.parse(input);
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const decision = {
    id: newId("decision"),
    title: parsed.title,
    date: parsed.date,
    participantPersonIds: parsed.participantPersonIds,
    choice: parsed.choice,
    reasons: parsed.reasons,
    alternativesConsidered: parsed.alternativesConsidered,
    rejectedBecause: parsed.rejectedBecause,
    relatedNodeIds: parsed.relatedNodeIds,
  };
  return persist(workspaceRoot, {
    ...doc,
    decisions: [decision, ...doc.decisions],
  });
}

export function updateDecision(
  workspaceRoot: string,
  input: UpdateDecisionInput,
  projectId?: string,
): TeamSnapshot {
  const parsed = UpdateDecisionInputSchema.parse(input);
  const doc = readTeamCooperation(workspaceRoot, projectId);
  if (!doc.decisions.some((item) => item.id === parsed.id)) {
    throw new Error(`Unknown decision '${parsed.id}'`);
  }
  const decisions = doc.decisions.map((item) =>
    item.id === parsed.id
      ? {
          ...item,
          ...(parsed.title !== undefined ? { title: parsed.title } : {}),
          ...(parsed.date !== undefined ? { date: parsed.date } : {}),
          ...(parsed.participantPersonIds !== undefined
            ? { participantPersonIds: parsed.participantPersonIds }
            : {}),
          ...(parsed.choice !== undefined ? { choice: parsed.choice } : {}),
          ...(parsed.reasons !== undefined ? { reasons: parsed.reasons } : {}),
          ...(parsed.alternativesConsidered !== undefined
            ? { alternativesConsidered: parsed.alternativesConsidered }
            : {}),
          ...(parsed.rejectedBecause !== undefined
            ? { rejectedBecause: parsed.rejectedBecause }
            : {}),
          ...(parsed.relatedNodeIds !== undefined
            ? { relatedNodeIds: parsed.relatedNodeIds }
            : {}),
        }
      : item,
  );
  return persist(workspaceRoot, { ...doc, decisions });
}

export function deleteDecision(
  workspaceRoot: string,
  decisionId: string,
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  return persist(workspaceRoot, {
    ...doc,
    decisions: doc.decisions.filter((item) => item.id !== decisionId),
  });
}

export function createQuickIdea(
  workspaceRoot: string,
  input: CreateIdeaInput,
  projectId?: string,
): TeamSnapshot {
  const object =
    typeof input === "string"
      ? CreateIdeaInputObjectSchema.parse({ rawText: input })
      : CreateIdeaInputObjectSchema.parse(input);
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const idea: TeamIdea = {
    id: newId("idea"),
    rawText: object.rawText,
    problem: object.problem,
    proposedSolution: object.proposedSolution,
    potentialBenefit: object.potentialBenefit,
    relatedNodeIds: object.relatedNodeIds ?? [],
    createdBy: doc.activePersonId,
    createdAt: new Date().toISOString(),
  };
  return persist(workspaceRoot, {
    ...doc,
    ideas: [idea, ...doc.ideas],
  });
}

/** Heuristic extraction of decisions / action items from meeting notes. */
export function importMeetingNotes(
  workspaceRoot: string,
  title: string,
  text: string,
  projectId?: string,
): ImportMeetingNotesResult {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const proposedDecisions: TeamMeeting["proposedDecisions"] = [];
  const proposedNodes: TeamMeeting["proposedNodes"] = [];

  for (const line of lines) {
    const decisionMatch = line.match(
      /(?:decided|decision|we (?:will|should)|keep)\s*[:\-]?\s*(.+)/i,
    );
    if (decisionMatch?.[1]) {
      proposedDecisions.push({
        tempRef: newId("meet_dec"),
        title: decisionMatch[1].slice(0, 120),
        choice: decisionMatch[1].slice(0, 500),
        reasons: ["Extracted from imported meeting transcript"],
        relatedNodeIds: [],
      });
      continue;
    }
    const actionMatch = line.match(
      /(?:action|todo|feature|new feature|follow[- ]?up)\s*[:\-]?\s*(.+)/i,
    );
    if (actionMatch?.[1]) {
      proposedNodes.push({
        tempRef: newId("meet_node"),
        name: actionMatch[1].slice(0, 120),
        summary: "Proposed from imported meeting transcript; create only after human confirm.",
      });
    }
  }

  if (proposedDecisions.length === 0 && proposedNodes.length === 0 && text.trim()) {
    proposedDecisions.push({
      tempRef: newId("meet_dec"),
      title: title.trim() || "Meeting note",
      choice: text.trim().slice(0, 500),
      reasons: ["Imported meeting transcript"],
      relatedNodeIds: [],
    });
  }

  const meeting: TeamMeeting = {
    id: newId("meeting"),
    title: title.trim() || "Imported meeting",
    rawTranscript: text,
    proposedDecisions,
    proposedNodes,
    status: "draft",
    createdAt: new Date().toISOString(),
  };

  const snapshot = persist(workspaceRoot, {
    ...doc,
    meetings: [meeting, ...doc.meetings],
  });
  return { snapshot, meetingDraft: meeting };
}

export function applyMeetingDraft(
  workspaceRoot: string,
  meetingId: string,
  acceptDecisionIds: string[],
  acceptNodeTempRefs: string[],
  projectId?: string,
): TeamSnapshot {
  const doc = readTeamCooperation(workspaceRoot, projectId);
  const meeting = doc.meetings.find((item) => item.id === meetingId);
  if (!meeting) {
    throw new Error(`Unknown meeting '${meetingId}'`);
  }

  const acceptDecisions = new Set(acceptDecisionIds);
  const acceptNodes = new Set(acceptNodeTempRefs);
  const newDecisions = meeting.proposedDecisions
    .filter((item) => acceptDecisions.has(item.tempRef))
    .map((item) => ({
      id: newId("decision"),
      title: item.title,
      date: new Date().toISOString(),
      participantPersonIds: [doc.activePersonId],
      choice: item.choice,
      reasons: item.reasons,
      alternativesConsidered: [] as string[],
      relatedNodeIds: item.relatedNodeIds,
    }));

  const newIdeas = meeting.proposedNodes
    .filter((item) => acceptNodes.has(item.tempRef))
    .map((item) => ({
      id: newId("idea"),
      rawText: item.name,
      proposedSolution: item.summary,
      relatedNodeIds: item.suggestedParentId ? [item.suggestedParentId] : [],
      createdBy: doc.activePersonId,
      createdAt: new Date().toISOString(),
    }));

  const meetings = doc.meetings.map((item) =>
    item.id === meetingId ? { ...item, status: "applied" as const } : item,
  );

  return persist(workspaceRoot, {
    ...doc,
    decisions: [...newDecisions, ...doc.decisions],
    ideas: [...newIdeas, ...doc.ideas],
    meetings,
  });
}

export function buildCollaborationDirectory(input: {
  snapshot: TeamSnapshot;
  agents?: CollaborationDirectoryAgent[];
  repoKey?: string;
}): CollaborationDirectory {
  const people = input.snapshot.roster.map((person) =>
    person.isSelf || person.id === LOCAL_SELF_PERSON_ID
      ? { ...person, isSelf: true }
      : person,
  );
  const self = people.find((person) => person.isSelf) ?? people[0];
  const departmentIds = new Set(
    people.map((person) => person.departmentId).filter(Boolean) as string[],
  );
  const departments = [...departmentIds].map((id) => ({
    id,
    name: id.replace(/^dept_/, "").replace(/_/g, " ") || id,
  }));
  const repoKey = input.repoKey ?? "workspace";
  const memberIds = people.map((person) => person.id);
  const channels: CollaborationDirectory["channels"] = [
    {
      id: "ch_workspace_general",
      title: "general",
      kind: "general",
      repoKey,
      memberIds,
    },
  ];
  for (const dept of departments) {
    channels.push({
      id: `ch_dept_${dept.id}`,
      title: dept.name,
      kind: "dept",
      departmentId: dept.id,
      memberIds: people
        .filter((person) => person.departmentId === dept.id)
        .map((person) => person.id),
    });
  }

  return {
    selfPersonId: self?.id ?? LOCAL_SELF_PERSON_ID,
    people,
    agents: input.agents ?? [],
    departments,
    repos: [{ key: repoKey, current: true }],
    channels,
  };
}

export function resetTeamCooperationForTests(
  workspaceRoot: string,
  projectId?: string,
): TeamSnapshot {
  return persist(workspaceRoot, emptyTeamCooperationDocument(projectId));
}
