let nextId = 0;

export function newNodeId(prefix: string): string {
  nextId += 1;
  return `${prefix}${nextId}`;
}

export type DepNode = {
  id: string;
  subscribers: Set<DepNode>;
};

export function subscribe(dep: DepNode, subscriber: DepNode): void {
  dep.subscribers.add(subscriber);
}

export function unsubscribe(dep: DepNode, subscriber: DepNode): void {
  dep.subscribers.delete(subscriber);
}