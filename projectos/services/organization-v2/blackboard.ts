/**
 * Organization v2 — Shared Blackboard pub/sub state bus (Phase A3).
 *
 * O(N) async shared state entries (milestones, interface contracts, blockers,
 * known pitfalls) with typed subscriptions and persistence under
 * `.projectos/organization-v2/blackboard/`.
 */
import {
  createBlackboardEntryId,
  type BlackboardEntry,
  type BlackboardEntryId,
  type IsoTimestamp,
  type OrgId,
  type PodId,
} from "../../contracts/organization-v2.js";
import type { OrganizationV2Store } from "./store.js";
import type { OrgV2EventBus } from "./ws-events.js";

export type BlackboardPublishInput = Omit<
  BlackboardEntry,
  "id" | "createdAt" | "updatedAt" | "schemaVersion"
> & {
  id?: BlackboardEntryId;
  schemaVersion?: 1;
  createdAt?: IsoTimestamp;
  updatedAt?: IsoTimestamp;
};

export type BlackboardFilter = {
  orgId: OrgId;
  podId?: PodId;
  keyPrefix?: string;
  contentType?: BlackboardEntry["contentType"];
};

export type BlackboardSubscriber = (entry: BlackboardEntry) => void;
export type Unsubscribe = () => void;

export type SharedBlackboardOptions = {
  store: OrganizationV2Store;
  events?: OrgV2EventBus;
  now?: () => IsoTimestamp;
  createEntryId?: () => BlackboardEntryId;
};

export class SharedBlackboard {
  private readonly store: OrganizationV2Store;
  private readonly events: OrgV2EventBus | undefined;
  private readonly now: () => IsoTimestamp;
  private readonly newId: () => BlackboardEntryId;
  private readonly subscribers = new Set<{
    filter: BlackboardFilter;
    cb: BlackboardSubscriber;
  }>();

  constructor(options: SharedBlackboardOptions) {
    this.store = options.store;
    this.events = options.events;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.createEntryId ?? (() => createBlackboardEntryId());
  }

  /**
   * Publish (create or last-write-wins update by key within org/pod).
   * Same key → overwrite with newer updatedAt; journal via event bus.
   */
  async publish(input: BlackboardPublishInput): Promise<BlackboardEntry> {
    const timestamp = this.now();
    const existingSameKey = this.store
      .listBlackboardEntries({
        orgId: input.orgId,
        ...(input.podId ? { podId: input.podId } : {}),
      })
      .find((entry) => entry.key === input.key);

    const entry: BlackboardEntry = {
      schemaVersion: 1,
      id: input.id ?? existingSameKey?.id ?? this.newId(),
      orgId: input.orgId,
      ...(input.podId ? { podId: input.podId } : {}),
      key: input.key,
      value: input.value,
      contentType: input.contentType,
      ...(input.authorCloneId ? { authorCloneId: input.authorCloneId } : {}),
      ...(input.authorBlueprintId
        ? { authorBlueprintId: input.authorBlueprintId }
        : {}),
      ...(input.ttlSeconds !== undefined
        ? { ttlSeconds: input.ttlSeconds }
        : {}),
      createdAt: existingSameKey?.createdAt ?? input.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    const written = this.store.writeBlackboardEntry(entry);
    this.notify(written);
    this.events?.publishWithAlias(
      {
        type: "blackboard.upsert",
        entry: written,
        ts: timestamp,
      },
      "blackboard.update",
    );
    return written;
  }

  subscribe(
    filter: BlackboardFilter,
    cb: BlackboardSubscriber,
  ): Unsubscribe {
    const record = { filter, cb };
    this.subscribers.add(record);
    return () => {
      this.subscribers.delete(record);
    };
  }

  list(filter: BlackboardFilter): BlackboardEntry[] {
    return this.store
      .listBlackboardEntries({
        orgId: filter.orgId,
        ...(filter.podId ? { podId: filter.podId } : {}),
        ...(filter.keyPrefix ? { keyPrefix: filter.keyPrefix } : {}),
      })
      .filter((entry) =>
        filter.contentType ? entry.contentType === filter.contentType : true,
      )
      .filter((entry) => !this.isExpired(entry));
  }

  /**
   * Drop TTL-expired entries. Called by BudgetDeadlineGovernor scan.
   */
  sweepExpired(orgId?: OrgId): BlackboardEntryId[] {
    const removed: BlackboardEntryId[] = [];
    const entries = this.store.listBlackboardEntries(
      orgId ? { orgId } : undefined,
    );
    for (const entry of entries) {
      if (this.isExpired(entry)) {
        if (this.store.deleteBlackboardEntry(entry.id)) {
          removed.push(entry.id);
        }
      }
    }
    return removed;
  }

  private isExpired(entry: BlackboardEntry, now = Date.parse(this.now())): boolean {
    if (!entry.ttlSeconds) return false;
    const updated = Date.parse(entry.updatedAt);
    if (Number.isNaN(updated)) return false;
    return now >= updated + entry.ttlSeconds * 1000;
  }

  private notify(entry: BlackboardEntry): void {
    for (const { filter, cb } of this.subscribers) {
      if (filter.orgId !== entry.orgId) continue;
      if (filter.podId && entry.podId !== filter.podId) continue;
      if (filter.keyPrefix && !entry.key.startsWith(filter.keyPrefix)) continue;
      if (filter.contentType && entry.contentType !== filter.contentType) {
        continue;
      }
      try {
        cb(entry);
      } catch {
        // ignore subscriber errors
      }
    }
  }
}

export function createSharedBlackboard(
  options: SharedBlackboardOptions,
): SharedBlackboard {
  return new SharedBlackboard(options);
}
