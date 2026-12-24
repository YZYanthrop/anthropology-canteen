import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  cleanReminderConfig,
  readReminderState,
  readReminderSecret,
  sanitizeArticle,
  withReminderLock,
  writeReminderState,
} from "./reminder-utils.mjs";
import { renderDigest, sendMail } from "./reminder-mail.mjs";
import {
  fetchFeedForReminder,
  patchLocalDataFile,
  readLocalDataFile,
  readLocalSettingsFile,
} from "./portable-server.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));

function nowIso() {
  return new Date().toISOString();
}

function articleKey(article) {
  const doi = String(article.doi || "").replace(/^https?:\/\/doi\.org\//i, "").trim().toLowerCase();
  if (doi) return `doi:${doi}`;
  const title = String(article.title || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const year = String(article.publishedAt || "").slice(0, 4);
  const author = String(article.authors?.[0]?.name || "").toLowerCase().replace(/\s+/g, " ").trim();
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

function reconcileCheckedState(state, feed, startedAt, { scopes, checked }) {
  const items = checked.size ? feed.items.map(sanitizeArticle) : [];
  const legacyCounts = new Map();
  const keysByScope = new Map();
  for (const scope of scopes) {
    legacyCounts.set(scope.legacyKey, (legacyCounts.get(scope.legacyKey) || 0) + 1);
  }
  for (const item of items) {
    const key = articleKey(item);
    for (const scope of articleScopes(item)) {
      if (!checked.has(scope)) continue;
      if (!keysByScope.has(scope)) keysByScope.set(scope, new Set());
      keysByScope.get(scope).add(key);
    }
  }
  for (const scope of scopes) {
    if (!checked.has(scope.key)) continue;
    if (!state.baselines[scope.key]) {
      // Baselines written with an older ISSN spelling or an unambiguous
      // historical label can still be reused. Never borrow a namesake's data.
      const oldKey = state.baselines[scope.storedKey] ? scope.storedKey :
        legacyCounts.get(scope.legacyKey) === 1 ? scope.legacyKey : null;
      if (oldKey && oldKey !== scope.key && state.baselines[oldKey]) {
        state.baselines[scope.key] = state.baselines[oldKey];
        delete state.baselines[oldKey];
      }
    }
    if (!state.baselines[scope.key]?.ready) {
      state.baselines[scope.key] = {
        followedAt: scope.followedAt || startedAt,
        itemKeys: [...(keysByScope.get(scope.key) || [])],
        ready: true,
      };
    }
  }

  const knownKeys = new Set(Object.keys(state.items));
  for (const article of items) {
    const key = articleKey(article);
    if (!key || knownKeys.has(key)) continue;
    const matchedScopes = articleScopes(article).filter(
      (scope) => checked.has(scope) && !scope.startsWith("keyword:"),
    );
    if (!matchedScopes.length) continue;
    const isBaseline = matchedScopes.some((scope) =>
      state.baselines[scope]?.itemKeys.includes(key),
    );
    state.items[key] = {
      firstSeenAt: startedAt,
      baseline: isBaseline,
      sentAt: isBaseline ? startedAt : "",
      article,
    };
    knownKeys.add(key);
  }

  state.baselineComplete = scopes.every(
    (scope) => Boolean(state.baselines[scope.key]?.ready),
  );
  return Object.entries(state.items)
    .filter(([, item]) => item && !item.baseline && !item.sentAt && item.article)
    .map(([key, item]) => ({ key, article: item.article }))
    .sort(
      (a, b) =>
        Date.parse(b.article.publishedAt || "") -
        Date.parse(a.article.publishedAt || ""),
    );
}

async function processReminder({ force = false, test = false } = {}) {
  const settings = await readLocalSettingsFile();
  const config = cleanReminderConfig(settings.reminders);
  if (test) {
    const password = await readReminderSecret(ROOT, config);
    if (!password) throw new Error("邮箱授权码未配置或无法从系统安全存储读取。");
    await sendMail({ root: ROOT, config, password, message: renderDigest({ items: [], test: true }) });
    return { sent: true, test: true };
  }
  if (!config.enabled) return { skipped: true, reason: "disabled" };

  return withReminderLock(ROOT, async () => {
    const state = await readReminderState(ROOT);
    if (!dueNow(config, state, force) && !state.pendingDigest) {
      return { skipped: true, reason: "not-due", nextDueAt: state.nextDueAt };
    }
    const startedAt = nowIso();
    state.lastAttemptAt = startedAt;
    const data = await readLocalDataFile();
    const feed = await fetchFeedForReminder(data.subscriptions);
    // Another page may have refreshed or changed the watchlist during lookup.
    // Compare under the write lock and use the latest follows even when the
    // cache write is skipped. Baselines still use the full checked collection.
    const mergedData = await patchLocalDataFile(
      { feed: { ...feed, items: feed.items.slice(0, 120) } },
      { base: data, skipStaleFeed: true },
    );
    const coverage = checkedScopes(mergedData.subscriptions, data.subscriptions, feed);
    const pending = reconcileCheckedState(state, feed, startedAt, coverage);

    const warnings = Array.isArray(feed.warnings) ? feed.warnings.slice(0, 8) : [];
    const hasFailedCoverage = !coverage.complete;
    if (hasFailedCoverage && !warnings.length) {
      warnings.push("部分关注项尚未完成检查，将在下次检查时重试。");
    }
    if (!pending.length) {
      state.lastCheckAt = startedAt;
      if (!hasFailedCoverage) state.lastSuccessfulCheckAt = startedAt;
      state.lastResult = hasFailedCoverage ? "partial-failure" : "no-updates";
      state.lastError = warnings.length ? warnings.join("；") : "";
      state.nextDueAt = nextDueAt(config, new Date());
      await writeReminderState(ROOT, state);
      return { sent: false, count: 0, nextDueAt: state.nextDueAt, warnings };
    }

    const selected = pending.slice(0, 50);
    const omitted = pending.length - selected.length;
    const selectedKeys = selected.map((item) => item.key);
    const digest = state.pendingDigest?.digestId && state.pendingDigest.itemKeys.join("|") === selectedKeys.join("|")
      ? state.pendingDigest.digestId
      : digestId(selectedKeys);
    state.pendingDigest = { digestId: digest, itemKeys: selectedKeys, createdAt: startedAt };
    await writeReminderState(ROOT, state);
    const password = await readReminderSecret(ROOT, config);
    if (!password) throw new Error("邮箱授权码未配置或无法从系统安全存储读取。");
    try {
      await sendMail({
        root: ROOT,
        config,
        password,
        message: { ...renderDigest({ items: selected.map((item) => item.article), format: config.format, warnings, omitted }), messageId: `<${digest}@anthropology-canteen.local>` },
      });
    } catch (error) {
      state.lastError = String(error?.message || error).slice(0, 600);
      state.lastResult = "send-failed";
      state.lastCheckAt = startedAt;
      await writeReminderState(ROOT, state);
      throw error;
    }
    const sentAt = nowIso();
    for (const key of selectedKeys) {
      if (state.items[key]) state.items[key].sentAt = sentAt;
    }
    state.pendingDigest = null;
    state.lastCheckAt = startedAt;
    if (!hasFailedCoverage) state.lastSuccessfulCheckAt = sentAt;
    state.lastSuccessfulSendAt = sentAt;
    state.lastResult = `sent-${selected.length}`;
    state.lastError = warnings.length ? warnings.join("；") : "";
    state.nextDueAt = nextDueAt(config, new Date());
    await writeReminderState(ROOT, state);
    return { sent: true, count: selected.length, omitted, nextDueAt: state.nextDueAt, warnings };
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
