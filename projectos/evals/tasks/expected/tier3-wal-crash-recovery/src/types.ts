export type WalRecord = {
  seq: number;
  payload: string;
};

export type Checkpoint = {
  throughSeq: number;
  snapshot: string;
};
