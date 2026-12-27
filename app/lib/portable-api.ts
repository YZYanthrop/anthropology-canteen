import type { LocalData, Subscriptions } from "./local-data";
import { readSnapshot, safeFeed } from "./local-snapshot";

let portableSessionTokenPromise: Promise<string> | null = null;

export async function portableSessionToken() {
  if (!portableSessionTokenPromise) {
    portableSessionTokenPromise = fetch("/api/runtime-status", {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("portable runtime unavailable");
        const value = (await response.json()) as { sessionToken?: string };
        if (!value.sessionToken) throw new Error("portable session unavailable");
        return value.sessionToken;
      })
      .catch((error) => {
        portableSessionTokenPromise = null;
        throw error;
      });
  }
  return portableSessionTokenPromise;
}

export async function localApiHeaders() {
  return {
    "content-type": "application/json",
    "x-anthropology-canteen-session": await portableSessionToken(),
  };
}

export async function writeLocalData(data: LocalData) {
  const response = await fetch("/api/local-data", {
    method: "PUT",
    headers: await localApiHeaders(),
    cache: "no-store",
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("local data unavailable");
  return { data: readSnapshot(await response.json()), feedToken: response.headers.get("x-canteen-feed") };
}

export function resetPortableSession() {
  portableSessionTokenPromise = null;
}

export async function readLocalData() {
  const response = await fetch("/api/local-data", {
    headers: await localApiHeaders(),
    cache: "no-store",
  });
  if (response.status === 409) return { blocked: true as const };
  if (!response.ok) throw new Error("local data unavailable");
  return {
    blocked: false as const,
    data: readSnapshot(await response.json()),
    feedToken: response.headers.get("x-canteen-feed"),
  };
}

export async function requestFeed(
  subscriptions: Subscriptions,
  historyScholar: string | undefined,
  force: boolean,
  signal: AbortSignal,
) {
  const response = await fetch(force ? "/api/feed?refresh=1" : "/api/feed", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ subscriptions, historyScholar }),
    signal,
  });
  return { ok: response.ok, data: safeFeed(await response.json()) };
}
