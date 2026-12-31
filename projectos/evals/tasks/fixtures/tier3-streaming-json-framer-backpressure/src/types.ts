export type FrameMode = "ndjson" | "length-prefixed";

export type DecodedFrame = {
  raw: string;
  value: unknown;
};

export type FramerError = {
  code: "incomplete_eof" | "invalid_json" | "invalid_length";
  message: string;
};

export type BackpressureConfig = {
  highWater: number;
  lowWater: number;
};
