export type OutboxMessage = { transferId: string; body: string };

export class Outbox {
  #msgs: OutboxMessage[] = [];

  enqueue(msg: OutboxMessage): void {
    this.#msgs.push({ ...msg });
  }

  pending(): OutboxMessage[] {
    return [...this.#msgs];
  }
}
