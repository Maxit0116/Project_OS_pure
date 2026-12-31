import type { Item, ItemRepository, RepoOpts } from "./types.ts";

const delayMs = 15;

function abortError(): Error {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

async function delay(signal?: AbortSignal, ms = delayMs): Promise<void> {
  checkAborted(signal);
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(t);
        reject(abortError());
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(abortError());
        },
        { once: true },
      );
    }
  });
}

export function createInMemoryRepository(): ItemRepository {
  const map = new Map<string, Item>();

  return {
    async get(id: string, opts?: RepoOpts): Promise<Item | null> {
      await delay(opts?.signal);
      checkAborted(opts?.signal);
      return map.get(id) ?? null;
    },
    async put(item: Item, opts?: RepoOpts): Promise<void> {
      checkAborted(opts?.signal);
      await delay(opts?.signal);
      checkAborted(opts?.signal);
      map.set(item.id, item);
    },
    async delete(id: string, opts?: RepoOpts): Promise<void> {
      checkAborted(opts?.signal);
      await delay(opts?.signal);
      checkAborted(opts?.signal);
      map.delete(id);
    },
  };
}