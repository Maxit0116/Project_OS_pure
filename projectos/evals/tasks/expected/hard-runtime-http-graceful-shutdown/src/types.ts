export type DrainStats = {
  inFlight: number;
  completed: number;
  aborted: number;
  accepting: boolean;
};

export type FakeRequest = {
  id: string;
  signal?: AbortSignal;
};

export type FakeResponse = {
  ended: boolean;
  status: number;
  body: string;
  writeHead(status: number): void;
  end(body?: string): void;
};
