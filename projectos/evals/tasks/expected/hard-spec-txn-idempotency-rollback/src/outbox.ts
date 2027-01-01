export type OutboxMessage = { transferId: string; body: string };

export class Outbox {
  #msgs: OutboxMessage[] = [];

  enqueue(msg: OutboxMessage): void {
    this.#msgs.push({ ...msg });
  }

  snapshot(): OutboxMessage[] {
    return this.#msgs.map((m) => ({ ...m }));
  }

  restore(msgs: OutboxMessage[]): void {
    this.#msgs = msgs.map((m) => ({ ...m }));
  }

  pending(): OutboxMessage[] {
    return [...this.#msgs];
  }
}
