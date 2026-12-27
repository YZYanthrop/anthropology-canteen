// An optional PATCH envelope. Never store its edit bases or queue on disk.
const maps = ["states", "articleArchive", "translations", "scholarProfiles"] as const;
type Snapshot = Record<(typeof maps)[number], Record<string, unknown>> & {
  subscriptions: unknown;
  revision: number;
  feed: { updatedAt: string } | null;
};

export type LocalWrite = {
  base: Record<string, unknown> & { revision: number };
  patch: Record<string, unknown>;
  delta: true;
  uncertain?: boolean;
};

function pick(map: Record<string, unknown>, ids: string[]) {
  return Object.fromEntries(ids.filter((id) => Object.hasOwn(map, id)).map((id) => [id, map[id]]));
}

// Capture the base at edit time, not when a preceding save eventually finishes.
// Absence on one side denotes addition/removal. Untouched entries occur on neither.
export function localWrite(before: Snapshot, edit: Partial<Snapshot>, ids?: string[]): LocalWrite {
  const base: LocalWrite["base"] = { revision: before.revision };
  const patch: LocalWrite["patch"] = {};
  if (edit.subscriptions) {
    base.subscriptions = before.subscriptions;
    patch.subscriptions = edit.subscriptions;
  }
  if ("feed" in edit) {
    base.subscriptions = before.subscriptions;
    base.feed = before.feed && { updatedAt: before.feed.updatedAt };
    patch.feed = edit.feed;
    // The service reconciles snapshots against its current flags and feed.
    // A browser may not know what was saved or removed by another page.
  }
  for (const field of maps) {
    const after = edit[field];
    if (!after || (field === "articleArchive" && "feed" in edit)) continue;
    const original = before[field];
    const keys = ids ?? [...new Set([...Object.keys(original), ...Object.keys(after)])]
      .filter((key) => original[key] !== after[key]);
    base[field] = pick(original, keys);
    patch[field] = pick(after, keys);
  }
  return { base, patch, delta: true };
}

export class SaveError extends Error {
  constructor(message: string, readonly conflict = false) {
    super(message);
  }
}

export class SessionExpired extends SaveError {}

export async function submitWrite(write: LocalWrite, headers: HeadersInit) {
  const response = await fetch("/api/local-data", {
    method: "PATCH",
    headers,
    cache: "no-store",
    body: JSON.stringify(write),
  });
  if (response.status === 409) {
    const error = await response.json().catch(() => null);
    if (error?.code === "STALE_FEED" && "feed" in write.patch) return "stale" as const;
    if (error?.code === "DATA_CONFLICT") {
      throw new SaveError("同一项资料有其他修改，请核对最新内容。", true);
    }
    throw new SaveError("资料可能正在迁移或等待恢复，请保留原文件及备份。");
  }
  if (response.status === 403) {
    throw new SessionExpired("本地会话已失效。请确认原文件夹的程序正在运行，再重试保存。");
  }
  if (response.status === 413) throw new SaveError("单次保存的内容过大，请保留本页。");
  if (!response.ok) throw new SaveError("请确认文件夹可写且未被其他程序占用。");
  const saved = await response.json();
  if (!Number.isSafeInteger(saved?.revision) || saved.revision < write.base.revision) {
    write.uncertain = true;
    throw new SaveError("未收到有效的本地保存确认。");
  }
  return { revision: saved.revision as number, feedToken: response.headers.get("x-canteen-feed") };
}

// Only batch edits to different articles that accumulated during an earlier
// save. A repeated ID is a barrier (save/undo, new read status, etc.).
export function pendingBatch(entries: readonly { write: LocalWrite }[]) {
  const first = entries[0].write;
  const single = { write: first, count: 1 };
  if (entries.length < 2) return single;
  const ids = new Set<string>();
  const write: LocalWrite = { delta: true, base: { revision: first.base.revision }, patch: {} };
  let size = 0, count = 0;
  for (const { write: item } of entries) {
    if (count === 16 || item.uncertain || item.base.revision !== first.base.revision ||
        !item.patch.states || Object.keys(item.patch).some(key => key !== "states" && key !== "articleArchive")) break;
    const keys = new Set([item.base.states, item.patch.states, item.base.articleArchive, item.patch.articleArchive]
      .flatMap(map => Object.keys(map || {})));
    if (!keys.size || [...keys].some(key => ids.has(key))) break;
    size += JSON.stringify(item).length;
    if (size > 256 * 1024) break;
    keys.forEach(id => ids.add(id));
    for (const field of ["states", "articleArchive"]) {
      if (!(field in item.patch)) continue;
      for (const side of ["base", "patch"] as const) {
        write[side][field] = {
          ...(write[side][field] as object),
          ...(item[side][field] as object),
        };
      }
    }
    count++;
  }
  return count < 2 ? single : { write, count };
}
