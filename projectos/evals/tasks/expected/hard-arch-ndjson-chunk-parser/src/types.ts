export type Frame =
  | { type: "json"; value: unknown; byteOffset: number; byteLength: number }
  | { type: "malformed"; raw: string; byteOffset: number; byteLength: number };

export type SinkStats = {
  accepted: number;
  pending: number;
  paused: boolean;
};
