import { useEffect, useRef, useState } from "react";
import { SaveError, SessionExpired, pendingBatch, submitWrite, type LocalWrite } from "./local-writes";

type Entry = { write: LocalWrite; confirmed?: () => void };
type SaveState = "idle" | "saving" | "saved" | SaveError;

function describe(write: LocalWrite) {
  if (write.patch.subscriptions) return "关注列表";
  if (write.patch.states) return "文章状态和快照";
  if (write.patch.translations) return "译文";
  if (write.patch.scholarProfiles) return "学者档案";
  return "更新缓存";
}

export function useLocalWrites(
  headers: () => Promise<HeadersInit>,
  acknowledge: (revision: number) => void,
  resetSession: () => void,
) {
  const pending = useRef<Entry[]>([]);
  const feedToken = useRef<string | null>(null);
  const sending = useRef(false);
  const held = useRef(false);
  const reloadAfterSave = useRef(false);
  const [state, setState] = useState<SaveState>("idle");
  const [stale, setStale] = useState(false);

  useEffect(() => {
    function guard(event: BeforeUnloadEvent) {
      if (pending.current.length) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);

  async function drain() {
    if (sending.current || held.current) return;
    sending.current = true;
    setState("saving");
    try {
      while (pending.current.length) {
        const entry = pending.current[0];
        if ("feed" in entry.write.patch && feedToken.current) {
          entry.write.base.feedToken = feedToken.current;
        }
        const { write, count } = pendingBatch(pending.current);
        const session = await headers();
        let result;
        let completed = count;
        try {
          result = await submitWrite(write, session);
        } catch (error) {
          if (write.uncertain || !(error instanceof SaveError)) {
            // Lost ACK: every edit in this group could have been committed.
            for (const item of pending.current.slice(0, count)) item.write.uncertain = true;
          }
          if (count === 1 || !(error instanceof SaveError && error.conflict)) throw error;
          // The transaction was rejected. Locate the conflict in original
          // order so discarding one operation cannot discard its neighbours.
          completed = 1;
          result = await submitWrite(entry.write, session);
        }
        const saved = pending.current.splice(0, completed);
        if (result === "stale") {
          // A newer check or list won. Leave it in place and continue with
          // unrelated edits. The user can refresh this view from disk.
          setStale(true);
        } else {
          if ("feed" in entry.write.patch) feedToken.current = result.feedToken;
          acknowledge(result.revision);
          for (const item of saved) item.confirmed?.();
        }
      }
      setState("saved");
      if (reloadAfterSave.current) window.location.reload();
    } catch (error) {
      held.current = true;
      const first = pending.current[0];
      if (first && !(error instanceof SaveError)) first.write.uncertain = true;
      if (error instanceof SessionExpired) resetSession();
      setState(error instanceof SaveError ? error : new SaveError("未收到保存确认，请检查程序是否仍在运行。"));
    } finally {
      sending.current = false;
    }
  }

  function enqueue(write: LocalWrite, confirmed?: () => void) {
    pending.current.push({ write, confirmed });
    void drain();
  }

  function retry() {
    held.current = false;
    void drain();
  }

  function reload() {
    if (sending.current) return;
    if (!pending.current.length) {
      window.location.reload();
      return;
    }
    // Only an explicit user choice may drop a conflicting edit. Never clear
    // the rest of the queue, even if a second edit conflicts too.
    const first = pending.current[0];
    if (!held.current || !(state instanceof SaveError && state.conflict)) return;
    if (!window.confirm("重新读取将采用磁盘中的“" + describe(first.write) +
      "”，放弃本次冲突的修改。其余修改会继续尝试保存。确定继续吗？")) return;
    pending.current.shift();
    reloadAfterSave.current = true;
    retry();
  }

  function observeFeed(token: string | null) {
    feedToken.current = token;
  }

  return { state, stale, enqueue, retry, reload, observeFeed };
}
