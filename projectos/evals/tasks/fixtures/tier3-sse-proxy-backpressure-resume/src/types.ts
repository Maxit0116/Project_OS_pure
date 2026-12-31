export type SseEvent = {
  id: string;
  event?: string;
  data: string;
};

export type ProxyOptions = {
  /** Max buffered events before pausing upstream. */
  highWater: number;
  /** Resume upstream when buffer drains to this size. */
  lowWater: number;
};
