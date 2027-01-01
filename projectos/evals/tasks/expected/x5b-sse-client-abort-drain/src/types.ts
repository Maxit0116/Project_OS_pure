export type SseFrame = {
  event: string;
  data: string;
};

export type DrainStats = {
  inFlight: number;
  aborted: number;
  completed: number;
};
