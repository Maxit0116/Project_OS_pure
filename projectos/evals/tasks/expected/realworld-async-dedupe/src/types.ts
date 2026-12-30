export type FetchFn = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<string>;

export type Clock = {
  now(): number;
};
