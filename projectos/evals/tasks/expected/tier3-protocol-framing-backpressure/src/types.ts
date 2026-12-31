export type ParsedFrame = {
  channel: number;
  body: string;
};

export type FrameHandler = (frame: ParsedFrame) => void;

export type Framer = {
  push(chunk: Uint8Array): void;
};

export type Multiplexer = {
  onFrame(channel: number, handler: FrameHandler): void;
  ingest(chunk: Uint8Array): void;
  setPaused(paused: boolean): void;
  readonly paused: boolean;
};