/**
 * Organization v2 push / pub-sub event bus (Phase A4).
 *
 * Frontend (graph track) and LocalApi/HTTP subscribers use this for
 * clone.tool_log, clone.status, steering.ack, decision.upsert, etc.
 */
import type {
  IsoTimestamp,
  OrgV2PushEvent,
  OrgV2PushEventType,
} from "../../contracts/organization-v2.js";

export type OrgV2EventListener = (event: OrgV2PushEvent) => void;
export type Unsubscribe = () => void;

export type OrgV2EventBusOptions = {
  now?: () => IsoTimestamp;
  /** Max retained events for late subscribers / tests (0 = none). */
  historyLimit?: number;
};

export class OrgV2EventBus {
  private readonly listeners = new Set<OrgV2EventListener>();
  private readonly typed = new Map<
    OrgV2PushEventType,
    Set<OrgV2EventListener>
  >();
  private readonly history: OrgV2PushEvent[] = [];
  private readonly historyLimit: number;
  private readonly now: () => IsoTimestamp;

  constructor(options: OrgV2EventBusOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.historyLimit = options.historyLimit ?? 64;
  }

  subscribe(listener: OrgV2EventListener): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeType(
    type: OrgV2PushEventType,
    listener: OrgV2EventListener,
  ): Unsubscribe {
    let set = this.typed.get(type);
    if (!set) {
      set = new Set();
      this.typed.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  publish(event: OrgV2PushEvent): void {
    if (this.historyLimit > 0) {
      this.history.push(event);
      while (this.history.length > this.historyLimit) {
        this.history.shift();
      }
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Subscriber errors must not break the bus.
      }
    }
    const typed = this.typed.get(event.type);
    if (typed) {
      for (const listener of typed) {
        try {
          listener(event);
        } catch {
          // ignore
        }
      }
    }
  }

  /** Emit a twin alias event (e.g. blackboard.update alongside upsert). */
  publishWithAlias(
    primary: OrgV2PushEvent,
    aliasType: OrgV2PushEvent["type"],
  ): void {
    this.publish(primary);
    if (aliasType === primary.type) return;
    this.publish({ ...primary, type: aliasType } as OrgV2PushEvent);
  }

  recent(limit = 20): OrgV2PushEvent[] {
    return this.history.slice(-limit);
  }

  clearHistory(): void {
    this.history.length = 0;
  }

  listenerCount(): number {
    let typedCount = 0;
    for (const set of this.typed.values()) typedCount += set.size;
    return this.listeners.size + typedCount;
  }

  stamp(): IsoTimestamp {
    return this.now();
  }
}

export function createOrgV2EventBus(
  options?: OrgV2EventBusOptions,
): OrgV2EventBus {
  return new OrgV2EventBus(options);
}
