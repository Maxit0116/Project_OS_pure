export type Release = () => void;

export type AcquireOptions = {
  timeoutMs?: number;
};

export type KeyedLock = {
  acquire(key: string, options?: AcquireOptions): Promise<Release>;
};
