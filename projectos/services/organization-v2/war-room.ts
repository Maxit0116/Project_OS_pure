/**
 * Organization v2 — Ephemeral War Room lifecycle (Phase A3).
 *
 * create on-demand multi-bot room → capture structured resolution & spawned
 * clone references → auto-archive upon completion / TTL.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  createBlackboardEntryId,
  createWarRoomId,
  type BlackboardEntry,
  type CloneId,
  type EphemeralWarRoom,
  type IsoTimestamp,
  type PodId,
  type WarRoomId,
} from "../../contracts/organization-v2.js";
import type { SharedBlackboard } from "./blackboard.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";

export type CreateWarRoomInput = {
  podId: PodId;
  title: string;
  participantCloneIds?: CloneId[];
  participantBlueprintIds?: EphemeralWarRoom["participantBlueprintIds"];
  /** ISO timestamp or duration like PT2H / PT6H from now (default PT4H). */
  autoArchiveAt?: IsoTimestamp | string;
  threadId?: string;
};

export type SummarizeWarRoomInput = {
  warRoomId: WarRoomId;
  summary: string;
  summaryArtifactUri?: string;
  spawnedCloneIds?: CloneId[];
  resolution?: Record<string, unknown>;
};

export type WarRoomLifecycleOptions = {
  store: OrganizationV2Store;
  blackboard?: SharedBlackboard;
  events?: OrgV2EventBus;
  now?: () => IsoTimestamp;
  createWarRoomId?: () => WarRoomId;
};

function parseDurationToMs(spec: string): number | null {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/iu.exec(spec.trim());
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function resolveAutoArchiveAt(
  input: string | undefined,
  now: IsoTimestamp,
): IsoTimestamp {
  if (!input) {
    const base = Date.parse(now);
    return new Date(base + 4 * 60 * 60 * 1000).toISOString();
  }
  if (!Number.isNaN(Date.parse(input)) && !input.startsWith("PT")) {
    return new Date(input).toISOString();
  }
  const ms = parseDurationToMs(input);
  if (ms === null) {
    throw new Error(`Invalid autoArchiveAt: ${input}`);
  }
  return new Date(Date.parse(now) + ms).toISOString();
}

export class WarRoomLifecycle {
  private readonly store: OrganizationV2Store;
  private readonly blackboard: SharedBlackboard | undefined;
  private readonly events: OrgV2EventBus | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly newId: () => WarRoomId;

  constructor(options: WarRoomLifecycleOptions) {
    this.store = options.store;
    this.blackboard = options.blackboard;
    this.events = options.events;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.createWarRoomId ?? (() => createWarRoomId());
  }

  async createWarRoom(input: CreateWarRoomInput): Promise<EphemeralWarRoom> {
    const org = this.store.requireOrganization();
    const pod = this.store.readPod(input.podId);
    if (!pod) {
      throw new Error(`Unknown pod: ${input.podId}`);
    }
    const timestamp = this.now();
    const room: EphemeralWarRoom = {
      schemaVersion: 1,
      id: this.newId(),
      orgId: org.id,
      podId: input.podId,
      title: input.title,
      participantCloneIds: input.participantCloneIds ?? [],
      participantBlueprintIds: input.participantBlueprintIds ?? [
        pod.leadBotId,
      ],
      threadId: input.threadId ?? `thread_${timestamp.replace(/[:.]/gu, "-")}`,
      status: "open",
      autoArchiveAt: resolveAutoArchiveAt(input.autoArchiveAt, timestamp),
      createdAt: timestamp,
    };
    const written = this.store.writeWarRoom(room);
    for (const cloneId of written.participantCloneIds) {
      const clone = this.store.readClone(cloneId);
      if (clone && clone.warRoomId !== written.id) {
        this.store.writeClone({
          ...clone,
          warRoomId: written.id,
          updatedAt: timestamp,
        });
      }
    }
    this.emit(written);
    return written;
  }

  async summarizeAndArchive(
    input: SummarizeWarRoomInput,
  ): Promise<{ room: EphemeralWarRoom; blackboardEntry?: BlackboardEntry }> {
    const existing = this.store.readWarRoom(input.warRoomId);
    if (!existing) {
      throw new Error(`Unknown war room: ${input.warRoomId}`);
    }
    if (existing.status === "archived") {
      return { room: existing };
    }

    const timestamp = this.now();
    const summarizing = this.store.writeWarRoom({
      ...existing,
      status: "summarizing",
    });
    this.emit(summarizing);

    const artifactRel =
      input.summaryArtifactUri ??
      `.projectos/organization-v2/war-rooms/${existing.id}.summary.json`;
    const artifactUri = artifactRel;
    const artifactAbs = join(this.store.workspaceRoot, artifactRel);
    mkdirSync(dirname(artifactAbs), { recursive: true });
    writeFileSync(
      artifactAbs,
      `${JSON.stringify(
        {
          warRoomId: existing.id,
          title: existing.title,
          summary: input.summary,
          spawnedCloneIds: input.spawnedCloneIds ?? [],
          resolution: input.resolution ?? {},
          archivedAt: timestamp,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    let blackboardEntry: BlackboardEntry | undefined;
    const entryValue = {
      warRoomId: existing.id,
      title: existing.title,
      summary: input.summary,
      spawnedCloneIds: input.spawnedCloneIds ?? [],
      resolution: input.resolution ?? {},
      summaryArtifactUri: artifactUri,
    };

    if (this.blackboard) {
      blackboardEntry = await this.blackboard.publish({
        orgId: existing.orgId,
        podId: existing.podId,
        key: `war_room.${existing.id}.summary`,
        value: entryValue,
        contentType: "note",
      });
    } else {
      blackboardEntry = this.store.writeBlackboardEntry({
        schemaVersion: 1,
        id: createBlackboardEntryId(),
        orgId: existing.orgId,
        podId: existing.podId,
        key: `war_room.${existing.id}.summary`,
        value: entryValue,
        contentType: "note",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      this.events?.publishWithAlias(
        {
          type: "blackboard.upsert",
          entry: blackboardEntry,
          ts: timestamp,
        },
        "blackboard.update",
      );
    }

    const archived = this.store.writeWarRoom({
      ...summarizing,
      status: "archived",
      summaryArtifactUri: artifactUri,
      archivedAt: timestamp,
    });
    this.emit(archived);
    return { room: archived, blackboardEntry };
  }

  /**
   * Archive any open rooms whose autoArchiveAt has elapsed.
   */
  async autoArchiveDue(now = this.now()): Promise<EphemeralWarRoom[]> {
    const due = this.store
      .listWarRooms({ status: "open" })
      .filter((room) => Date.parse(room.autoArchiveAt) <= Date.parse(now));
    const archived: EphemeralWarRoom[] = [];
    for (const room of due) {
      const result = await this.summarizeAndArchive({
        warRoomId: room.id,
        summary: `Auto-archived at ${now} (TTL elapsed).`,
      });
      archived.push(result.room);
    }
    return archived;
  }

  private emit(room: EphemeralWarRoom): void {
    this.events?.publish({
      type: "war_room.status",
      room,
      ts: this.now(),
    });
  }
}

export function createWarRoomLifecycle(
  options: WarRoomLifecycleOptions,
): WarRoomLifecycle {
  return new WarRoomLifecycle(options);
}
