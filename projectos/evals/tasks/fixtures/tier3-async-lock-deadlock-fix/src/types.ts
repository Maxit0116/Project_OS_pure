export type Release = () => void;

export type AcquireOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export interface KeyedLock {
  acquire(key: string, options?: AcquireOptions): Promise<Release>;
}