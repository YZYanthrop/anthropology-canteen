import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  cleanReminderConfig,
  readReminderState,
  readReminderSecret,
  sanitizeArticle,
  withDirectoryLock,
  withReminderLock,
  writeReminderState,
} from "./reminder-utils.mjs";
import { getSchedulerStatus, schedulerRecoveryPending } from "./reminder-scheduler.mjs";
import { renderDigest, sendMail } from "./reminder-mail.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));

function nowIso() {
  return new Date().toISOString();
}

function articleKey(article) {
  const doi = String(article.doi || "").replace(/^https?:\/\/doi\.org\//i, "").trim().toLowerCase();
  if (doi) return `doi:${doi}`;
  const title = String(article.title || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const year = String(article.publishedAt || "").slice(0, 4);
  const author = String(article.authors?.[0]?.name || article.authors?.[0] || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!title) {
    const stable = String(article.id || "").trim();
    if (stable) return `id:${stable}`;
  }
  return `hash:${createHash("sha256").update(`${title}|${year}|${author}`).digest("hex")}`;
}

function legacyScopeKey(kind, label) {
  return `${kind}:${String(label || "").trim().toLowerCase()}`;
}

function scopeId(kind, value) {
  const id = String(value || "").trim();
  if (kind === "scholar") return id;
  if (kind === "journal") {
    return id.toLowerCase().replace(/^issn\s*:?\s*/, "").replace(/^(\d{4})[\s-]?(\d{3}[\dx])$/, "$1-$2");
  }
  return id.toLowerCase();
}

function subscriptionScopes(subscriptions) {
  return ["scholar", "journal", "keyword"].flatMap((kind) =>
    (subscriptions?.[kind] || []).map((item) => {
      const raw = kind === "scholar" ? item.subscriptionId : kind === "journal" ? item.issn : item.root;
      const id = scopeId(kind, raw);
      return {
        kind, id, key: kind + ":" + id, followedAt: item.followedAt, subscription: item,
        legacyKey: legacyScopeKey(kind, item.label || item.root),
        storedKey: kind === "journal" ? legacyScopeKey(kind, raw) : kind + ":" + id,
      };
    }),
  );
}

// Older callers may omit provider detail. When present it must confirm the full lookup.
function checkedScopes(subscriptions, requested, feed) {
  const scopes = subscriptionScopes(subscriptions);
  const queried = new Map(subscriptionScopes(requested).map((scope) => [scope.key, scope]));
  const reported = new Map();
  if (feed.source === "live" && !feed.historyScholar && Array.isArray(feed.items) && Array.isArray(feed.coverage)) {
    for (const row of feed.coverage) {
      if (!row || !["journal", "scholar"].includes(row.kind)) continue;
      const key = row.kind + ":" + scopeId(row.kind, row.subscriptionId);
      const providersOK = row.providers === undefined || (
        Array.isArray(row.providers) && row.providers.length > 0 &&
        row.providers.every((provider) => provider?.status === "success")
      );
      // A duplicate row cannot account for a missing scope or undo a failure.
      reported.set(key, !reported.has(key) && row.status === "success" && providersOK);
    }
  }
  // A lookup can expand to additional provider IDs while retaining the same
  // subscription ID and follow time. Only baseline the exact scope checked.
  const eligible = (scope) => scope.id && queried.has(scope.key) &&
    isDeepStrictEqual(queried.get(scope.key).subscription, scope.subscription);
  const sources = scopes.filter((scope) => scope.kind !== "keyword");
  const checked = new Set(sources
    .filter((scope) => eligible(scope) && reported.get(scope.key))
    .map((scope) => scope.key));
  // Keywords are annotations on the source results, never an independent
  // reason to establish a baseline from an unchecked collection.
  if (sources.length && sources.every((scope) => checked.has(scope.key))) {
    for (const scope of scopes) {
      if (scope.kind === "keyword" && eligible(scope)) checked.add(scope.key);
    }
  }
  return { scopes, checked, complete: scopes.every((scope) => checked.has(scope.key)) };
}

function articleScopes(article) {
  return (article.matches || [])
    .filter((match) => ["scholar", "journal", "keyword"].includes(match.kind))
    .map((match) => {
      const label = match.kind === "keyword"
        ? String(match.label || "").split(" /")[0]
        : match.label;
      if (match.subscriptionId) return match.kind + ":" + scopeId(match.kind, match.subscriptionId);
      return legacyScopeKey(match.kind, label);
    });
}

function nextDueAt(config, from = new Date()) {
  const [hour, minute] = config.schedule.time.split(":").map(Number);
  const candidate = new Date(from);
  candidate.setHours(hour, minute, 0, 0);
  if (candidate <= from) candidate.setDate(candidate.getDate() + 1);
  if (config.schedule.cadence === "weekly") {
    const offset = (config.schedule.weekday - candidate.getDay() + 7) % 7;
    candidate.setDate(candidate.getDate() + offset);
    if (candidate <= from) candidate.setDate(candidate.getDate() + 7);
  } else if (config.schedule.cadence === "monthly") {
    candidate.setDate(config.schedule.monthDay);
    if (candidate <= from) {
      candidate.setMonth(candidate.getMonth() + 1, config.schedule.monthDay);
    }
  }
  return candidate.toISOString();
}

function dueNow(config, state, force) {
  if (force) return true;
  if (!state.nextDueAt) return true;
  const due = Date.parse(state.nextDueAt);
  return !Number.isFinite(due) || Date.now() >= due;
}

function digestId(itemKeys) {
  return `ac-${createHash("sha256").update(itemKeys.join("|")).digest("hex").slice(0, 24)}`;
}

export function reconcileReminderState(state, subscriptions, feed, startedAt) {
  return reconcileCheckedState(state, feed, startedAt, checkedScopes(subscriptions, subscriptions, feed));
}

function matchingSourceKeys(article, scopes, names) {
  const result = new Set();
  for (const match of article.matches || []) {
    if (match.kind !== "journal" && match.kind !== "scholar") continue;
    const key = match.subscriptionId
      ? match.kind + ":" + scopeId(match.kind, match.subscriptionId)
      : names.get(legacyScopeKey(match.kind, match.label));
    if (key && scopes.has(key)) result.add(key);
  }
  return result;
}

function indexScopes(scopes) {
  const current = new Map();
  const names = new Map();
  for (const scope of scopes) {
    current.set(scope.key, scope);
    names.set(scope.legacyKey, names.has(scope.legacyKey) ? null : scope.key);
  }
  return { current, names };
}

function newFollow(scope, baseline) {
  return Boolean(baseline?.followedAt && scope.followedAt &&
    Date.parse(scope.followedAt) > Date.parse(baseline.followedAt));
}

function pendingReminderItems(state, subscriptions) {
  const { current, names } = indexScopes(subscriptionScopes(subscriptions));
  const pending = [];
  for (const [key, entry] of Object.entries(state.items)) {
    if (entry.baseline || entry.sentAt || !entry.article) continue;
    for (const source of matchingSourceKeys(entry.article, current, names)) {
      const scope = current.get(source);
      if (newFollow(scope, state.baselines[source]) ||
          Date.parse(scope.followedAt) > Date.parse(entry.firstSeenAt)) continue;
      pending.push({ key, article: entry.article });
      break;
    }
  }
  return pending.sort((a, b) => Date.parse(b.article.publishedAt) - Date.parse(a.article.publishedAt));
}

function ledgerKey(article, items) {
  const key = articleKey(article);
  if (article.doi || Object.hasOwn(items, key)) return key;
  // r1 normalized bylines to strings, then hashed an empty author. Reuse
  // the original key only when its own snapshot identifies this work.
  const legacy = articleKey({ ...article, authors: [] });
  const original = items[legacy]?.article;
  if (original && (articleKey(original) === key ||
      (original.id && original.id !== original.title.toLowerCase() && original.id === article.id))) return legacy;
  return key;
}

function combineMatches(previous, current) {
  const matches = new Map();
  for (const match of [...previous, ...current]) {
    const key = match.kind + ":" + (match.subscriptionId || match.label);
    matches.set(key, match);
  }
  return [...matches.values()];
}

function reconcileCheckedState(state, feed, startedAt, { scopes, checked }) {
  const { current, names } = indexScopes(scopes);
  const byScope = new Map();
  const works = new Map();
  for (const row of checked.size ? feed.items : []) {
    const article = sanitizeArticle(row);
    const sources = [...matchingSourceKeys(article, current, names)].filter(key => checked.has(key));
    if (!sources.length) continue;
    const key = ledgerKey(article, state.items);
    const record = works.get(key) || { article, sources: new Set() };
    if (record.article !== article) record.article.matches = combineMatches(record.article.matches, article.matches);
    works.set(key, record);
    for (const source of [...sources, ...articleScopes(article).filter(id => id.startsWith("keyword:") && checked.has(id))]) {
      if (!byScope.has(source)) byScope.set(source, new Set());
      byScope.get(source).add(key);
    }
    for (const source of sources) record.sources.add(source);
  }
  const baselineKeys = new Map();
  for (const scope of scopes) {
    if (!checked.has(scope.key)) continue;
    let baseline = state.baselines[scope.key];
    if (!baseline) {
      const oldKey = state.baselines[scope.storedKey] ? scope.storedKey :
        names.get(scope.legacyKey) === scope.key ? scope.legacyKey : null;
      if (oldKey && oldKey !== scope.key && state.baselines[oldKey]) {
        baseline = state.baselines[scope.key] = state.baselines[oldKey];
        delete state.baselines[oldKey];
      }
    }
    if (!baseline?.ready || newFollow(scope, baseline)) {
      baseline = state.baselines[scope.key] = {
        followedAt: scope.followedAt || startedAt,
        itemKeys: [...(byScope.get(scope.key) || [])],
        ready: true,
      };
    }
    baselineKeys.set(scope.key, new Set(baseline.itemKeys));
  }
  for (const [key, { article, sources }] of works) {
    const old = state.items[key];
    if (old) {
      // A baseline entry uses firstSeenAt as a synthetic sentAt. Only an
      // older, independently checked source can turn it into a late sighting.
      if (old.baseline && old.article && old.firstSeenAt && old.sentAt === old.firstSeenAt &&
          [...sources].some(source => !baselineKeys.get(source)?.has(key) &&
            Date.parse(current.get(source).followedAt) < Date.parse(old.firstSeenAt) &&
            !matchingSourceKeys(old.article, current, names).has(source))) {
        old.baseline = false;
        old.sentAt = "";
      }
      if (!old.baseline && !old.sentAt) {
        article.matches = combineMatches(old.article?.matches || [], article.matches);
        old.article = article;
      }
      continue;
    }
    // A new source cannot suppress late indexing on an existing one.
    const baseline = [...sources].every(source => baselineKeys.get(source)?.has(key));
    state.items[key] = {
      firstSeenAt: startedAt, baseline, sentAt: baseline ? startedAt : "", article,
    };
  }
  state.baselineComplete = scopes.every(scope =>
    state.baselines[scope.key]?.ready && !newFollow(scope, state.baselines[scope.key]));
  return pendingReminderItems(state, {
    scholar: scopes.filter(s => s.kind === "scholar").map(s => s.subscription),
    journal: scopes.filter(s => s.kind === "journal").map(s => s.subscription),
  });
}

const operationLock = resolve(ROOT, "data", ".reminder-operation.lock");

async function withDeliveryAccess(operationLocked, callback) {
  if (operationLocked) return callback();
  // Activation and manual recovery own the operation lock first. Never
  // wait for that lock while holding the ledger lock in the opposite order.
  let entered = false;
  try {
    return await withDirectoryLock(operationLock, () => { entered = true; return callback(); }, 0);
  } catch (error) {
    if (entered || error.code !== "LOCK_BUSY") throw error;
    return { skipped: true, reason: "operation-in-progress" };
  }
}

async function deliverPending(state, config, startedAt, warnings, subscriptions) {
  const { readLocalDataFile, readLocalSettingsFile } = await import("./portable-server.mjs");
  const pending = pendingReminderItems(state, subscriptions);
  const selected = pending.slice(0, 50);
  const keys = selected.map(item => item.key);
  const digest = state.pendingDigest && isDeepStrictEqual(state.pendingDigest.itemKeys, keys)
    ? state.pendingDigest.digestId : digestId(keys);
  state.pendingDigest = { digestId: digest, itemKeys: keys, createdAt: startedAt };
  const scheduler = await getSchedulerStatus(ROOT, config);
  if (!scheduler.installed || scheduler.status !== "current") {
    state.lastResult = "task-unverified";
    state.lastError = "无法确认当前文件夹的后台任务仍在运行，本次未发送。请核对提醒设置。";
    await writeReminderState(ROOT, state);
    return { skipped: true, reason: "task-unverified" };
  }
  const message = renderDigest({
    items: selected.map(item => item.article), format: config.format, warnings, omitted: pending.length - selected.length,
  });
  const password = await readReminderSecret(ROOT, config);
  if (!password) {
    state.lastResult = "credential-failed";
    state.lastError = "邮箱授权码未配置或无法从系统安全存储读取。";
    await writeReminderState(ROOT, state);
    throw new Error(state.lastError);
  }

  // Persist the uncertain interval before submitting. A crash after SMTP
  // acceptance cannot safely be distinguished from a crash during submission.
  state.lastResult = "sending";
  state.lastError = "上次邮件的投递结果尚未确认。请先核对收件箱及垃圾邮件，再选择是否重试。";
  await writeReminderState(ROOT, state);
  const latest = await readLocalDataFile();
  if (await schedulerRecoveryPending(ROOT) ||
      !isDeepStrictEqual(config, (await readLocalSettingsFile()).reminders) ||
      !isDeepStrictEqual(subscriptions, latest.subscriptions)) {
    state.lastResult = "changed";
    state.lastError = "关注或提醒设置已改变，本次未投递。";
    await writeReminderState(ROOT, state);
    return { skipped: true, reason: "changed" };
  }
  try {
    await sendMail({
      root: ROOT, config, password,
      message: { ...message, messageId: "<" + digest + "@anthropology-canteen.local>" },
    });
  } catch (error) {
    state.lastError = "邮件发送失败，请检查邮箱设置后重试。";
    state.lastResult = "send-failed";
    await writeReminderState(ROOT, state);
    throw error;
  }
  const sentAt = nowIso();
  for (const key of keys) state.items[key].sentAt = sentAt;
  state.pendingDigest = null;
  state.lastSuccessfulSendAt = sentAt;
  state.lastResult = "sent-" + keys.length;
  state.lastError = warnings.join("；");
  try {
    await writeReminderState(ROOT, state);
  } catch (error) {
    // Never turn an acknowledgement failure into a retryable SMTP rejection.
    throw new Error("邮件已提交，但未能保存发信记录。请先核对收件箱，避免重复发送。", { cause: error });
  }
  return { sent: true, count: keys.length, omitted: pending.length - keys.length, nextDueAt: state.nextDueAt, warnings };
}

async function processReminder({ force = false, test = false, operationLocked = false, initial = false } = {}) {
  // Pure reconciliation must not install Vinext fetch hooks in the caller.
  const { fetchFeedForReminder, patchLocalDataFile, readLocalDataFile, readLocalSettingsFile } =
    await import("./portable-server.mjs");
  if (test) {
    return withDeliveryAccess(operationLocked, async () => {
      if (await schedulerRecoveryPending(ROOT)) throw new Error("后台提醒恢复未完成，不能测试发信。");
      const config = (await readLocalSettingsFile()).reminders;
      const password = await readReminderSecret(ROOT, config);
      if (!password) throw new Error("邮箱授权码未配置或无法从系统安全存储读取。");
      await sendMail({ root: ROOT, config, password, message: renderDigest({ items: [], test: true }) });
      return { sent: true, test: true };
    });
  }
  return withReminderLock(ROOT, async () => {
    if (!initial && await schedulerRecoveryPending(ROOT)) return { skipped: true, reason: "recovery-required" };
    const config = cleanReminderConfig((await readLocalSettingsFile()).reminders);
    if (!config.enabled) return { skipped: true, reason: "disabled" };
    const state = await readReminderState(ROOT);
    if (state.lastResult === "sending" && state.pendingDigest) {
      if (initial) throw new Error("请先核对上次邮件的投递结果。");
      return { skipped: true, reason: "delivery-unknown" };
    }
    if (!dueNow(config, state, force) && !state.pendingDigest) {
      return { skipped: true, reason: "not-due", nextDueAt: state.nextDueAt };
    }
    const startedAt = nowIso();
    state.lastAttemptAt = startedAt;
    let data, feed;
    try {
      data = await readLocalDataFile();
      feed = await fetchFeedForReminder(data.subscriptions);
    } catch (error) {
      state.lastResult = "check-failed";
      state.lastCheckAt = startedAt;
      state.lastError = "提醒检查失败，已保留上次成功记录和待发邮件。请检查本地资料与数据来源。";
      await writeReminderState(ROOT, state);
      throw error;
    }
    return withDeliveryAccess(operationLocked, async () => {
      if ((!initial && await schedulerRecoveryPending(ROOT)) ||
          !isDeepStrictEqual((await readLocalSettingsFile()).reminders, config)) {
        return { skipped: true, reason: "changed" };
      }
      const current = await patchLocalDataFile(
        { feed: { ...feed, items: feed.items.slice(0, 120) } },
        { base: data, skipStaleFeed: true },
      );
      const coverage = checkedScopes(current.subscriptions, data.subscriptions, feed);
      const pending = reconcileCheckedState(state, feed, startedAt, coverage);
      const warnings = Array.isArray(feed.warnings) ? feed.warnings.slice(0, 8) : [];
      if (!coverage.complete && !warnings.length) warnings.push("部分关注项尚未完成检查，将在下次检查时重试。");
      state.lastCheckAt = startedAt;
      if (coverage.complete) state.lastSuccessfulCheckAt = startedAt;
      state.nextDueAt = nextDueAt(config, new Date());
      if (pending.length && !initial) {
        return deliverPending(state, config, startedAt, warnings, current.subscriptions);
      }
      // Activation is still reversible. Do not submit mail inside that transaction.
      if (!pending.length) state.pendingDigest = null;
      state.lastResult = !coverage.complete ? "partial-failure" : pending.length ? "pending" : "no-updates";
      state.lastError = warnings.join("；");
      await writeReminderState(ROOT, state);
      return { sent: false, count: 0, nextDueAt: state.nextDueAt, warnings };
    });
  });
}

export async function runReminderOnce(options = {}) {
  return processReminder(options);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const force = process.argv.includes("--force");
  const test = process.argv.includes("--test");
  processReminder({ force, test })
    .then((result) => {
      if (result?.skipped) console.log(`Anthropology Canteen reminder skipped: ${result.reason}.`);
    })
    .catch((error) => {
      console.error(`Anthropology Canteen reminder failed: ${error?.message || error}`);
      process.exitCode = 1;
    });
}
