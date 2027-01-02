export class LruList<K> {
  private readonly map = new Map<K, { prev: K | null; next: K | null }>();
  private head: K | null = null;
  private tail: K | null = null;

  get size(): number {
    return this.map.size;
  }

  touch(key: K): void {
    if (this.map.has(key)) this.remove(key);
    // insert at head
    const next = this.head;
    this.map.set(key, { prev: null, next });
    if (next !== null) {
      const n = this.map.get(next)!;
      n.prev = key;
    }
    this.head = key;
    if (this.tail === null) this.tail = key;
  }

  remove(key: K): void {
    const node = this.map.get(key);
    if (!node) return;
    if (node.prev !== null) this.map.get(node.prev)!.next = node.next;
    else this.head = node.next;
    if (node.next !== null) this.map.get(node.next)!.prev = node.prev;
    else this.tail = node.prev;
    this.map.delete(key);
  }

  evictTail(): K | null {
    if (this.tail === null) return null;
    const key = this.tail;
    this.remove(key);
    return key;
  }
}
