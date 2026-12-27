// The limits are per process, including overlapping page and reminder requests.
// Reserve independent lanes so a provider's timeout cannot take every slot.
export type FeedProvider = "openalex" | "semanticScholar" | "crossref";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const maxPause = 3_000;
const ttl = 15 * 60 * 1_000;
const maxCharacters = 8 * 1024 * 1024;
const maxEntries = 512;

// A long Retry-After is respected without holding a whole feed open.
export class DeferredProvider extends Error {}

class RequestLane {
  private active = 0;
  private queue: Array<() => void> = [];
  private nextStart = 0;
  private retryAt = 0;

  constructor(private readonly concurrency: number, private readonly interval: number) {}

  async run<T>(action: () => Promise<T>): Promise<T> {
    if (this.active < this.concurrency) this.active++;
    else await new Promise<void>((resume) => this.queue.push(resume));
    try {
      // Check again on waking, because another request may have received 429.
      while (true) {
        const wait = Math.max(this.nextStart, this.retryAt) - Date.now();
        if (wait > maxPause) throw new DeferredProvider();
        if (wait <= 0) break;
        await sleep(wait);
      }
      this.nextStart = Date.now() + this.interval;
      return await action();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  defer(retryAfter: string | null) {
    const now = Date.now();
    const specified = retryAfter && /^\d+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1000
      : Date.parse(retryAfter || "");
    const earliest = Number.isFinite(specified) ? specified : now + 500;
    this.retryAt = Math.max(this.retryAt, earliest);
  }
}

const lanes = {
  openalex: new RequestLane(4, 25),
  semanticScholar: new RequestLane(1, 250),
  crossref: new RequestLane(3, 50),
};

type Entry = {
  generation: number;
  expiresAt: number;
  promise: Promise<unknown[]>;
  size: number;
};
const cache = new Map<string, Entry>();
let characters = 0;
let generation = 0;

function remove(key: string) {
  characters -= cache.get(key)?.size || 0;
  cache.delete(key);
}

function trimCache() {
  while (characters > maxCharacters || cache.size > maxEntries) {
    const first = cache.keys().next();
    if (first.done) break;
    remove(first.value);
  }
}

class ProviderError extends Error {
  constructor(readonly status: number) {
    super("Provider HTTP " + status);
  }
}

function retryable(error: unknown) {
  if (error instanceof ProviderError) {
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError");
}

async function requestRows(provider: FeedProvider, url: URL, headers: HeadersInit) {
  const lane = lanes[provider];
  let attempted = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await lane.run(async () => {
        attempted = true;
        const response = await fetch(url, {
          headers, cache: "no-store", signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          if (response.status === 429 || (response.status === 503 && response.headers.has("Retry-After"))) {
            lane.defer(response.headers.get("Retry-After"));
          }
          await response.body?.cancel().catch(() => undefined);
          throw new ProviderError(response.status);
        }
        const text = await response.text();
        const data = JSON.parse(text);
        const rows: unknown = provider === "openalex" ? data?.results
          : provider === "crossref" ? data?.message?.items : data?.data;
        if (!Array.isArray(rows)) throw new Error("Incomplete provider response");
        return { rows, size: text.length };
      });
    } catch (error) {
      if (attempted && error instanceof DeferredProvider) throw new ProviderError(429);
      if (attempt || !retryable(error)) throw error;
      await sleep(150);
    }
  }
}

export function createFeedReader(force: boolean, userAgent: string) {
  const current = ++generation;
  const openAlexKey = typeof process === "undefined" ? "" : process.env.OPENALEX_API_KEY?.trim();
  const semanticKey = typeof process === "undefined" ? "" : process.env.SEMANTIC_SCHOLAR_API_KEY?.trim();
  return async function read<T>(provider: FeedProvider, url: URL): Promise<T[]> {
    const headers: Record<string, string> = { accept: "application/json", "user-agent": userAgent };
    if (provider === "openalex" && openAlexKey) url.searchParams.set("api_key", openAlexKey);
    if (provider === "semanticScholar" && semanticKey) headers["x-api-key"] = semanticKey;
    const key = JSON.stringify([url.toString(), headers["x-api-key"]]);
    const old = cache.get(key);
    if (old && old.expiresAt > Date.now() && (!force || old.generation >= current)) {
      cache.delete(key);
      cache.set(key, old);
      return old.promise as Promise<T[]>;
    }
    // An older request must not overwrite a forced refresh that finished first.
    remove(key);
    const promise = requestRows(provider, url, headers).then(({ rows, size }) => {
      const entry = cache.get(key);
      if (entry?.promise === promise) {
        entry.expiresAt = Date.now() + ttl;
        entry.size = key.length + size;
        characters += entry.size;
        trimCache();
      }
      return rows;
    }).catch((error) => {
      if (cache.get(key)?.promise === promise) remove(key);
      throw error;
    });
    cache.set(key, { generation: current, promise, size: 0, expiresAt: Infinity });
    trimCache();
    return promise as Promise<T[]>;
  };
}

export type FeedReader = ReturnType<typeof createFeedReader>;

// Keep each result at its input index, including rejected and deferred requests.
export async function runTasks<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 4,
) {
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = {
          status: "fulfilled",
          value: await tasks[index](),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.max(tasks.length, 1)) },
      () => worker(),
    ),
  );
  return results;
}
