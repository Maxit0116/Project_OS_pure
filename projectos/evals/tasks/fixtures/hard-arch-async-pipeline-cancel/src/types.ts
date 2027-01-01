export type Job = { id: string; payload: string };

export type PipelineStats = {
  produced: number;
  consumed: number;
  dropped: number;
  aborted: boolean;
  queueSize: number;
};
