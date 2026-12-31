import { mkdir, open, readFile, rename, rm, rmdir, stat, unlink, utimes } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const MODULE_ROOT = dirname(fileURLToPath(import.meta.url));
export const REMINDER_STATE_VERSION = 2;
export const REMINDER_SECRET_VERSION = 1;
export const REMINDER_SERVICE = "org.anthropology-canteen.smtp";

export function cleanString(value, max = 400) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function cleanEmail(value) {
  const email = cleanString(value, 320).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function normalizeProvider(value) {
  const provider = cleanString(value, 40).toLowerCase();
  return ["qq", "163", "126", "yeah", "gmail", "icloud", "custom"].includes(provider)
    ? provider
    : "custom";
}

export function cleanReminderConfig(value = {}) {
  const schedule = value?.schedule && typeof value.schedule === "object"
    ? value.schedule
    : {};
  const cadence = ["daily", "weekly", "monthly"].includes(schedule.cadence)
    ? schedule.cadence
    : "daily";
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)
    ? schedule.time
    : "08:00";
  const weekday = Number.isInteger(schedule.weekday) && schedule.weekday >= 0 && schedule.weekday <= 6
    ? schedule.weekday
    : 1;
  const monthDay = Number.isInteger(schedule.monthDay) && schedule.monthDay >= 1 && schedule.monthDay <= 28
    ? schedule.monthDay
    : 1;
  const format = value.format === "detailed" ? "detailed" : "concise";
  const host = cleanString(value.host, 240).toLowerCase();
  const port = Number.isInteger(value.port) && value.port >= 465 && value.port <= 587
    ? value.port
    : 465;
  const security = value.security === "starttls" ? "starttls" : "tls";
  const sender = cleanEmail(value.sender);
  const recipient = cleanEmail(value.recipient);
  const installationId = /^[a-z0-9-]{16,80}$/.test(cleanString(value.installationId, 80))
    ? cleanString(value.installationId, 80)
    : randomUUID();
  return {
    enabled: Boolean(value.enabled),
    installationId,
    provider: normalizeProvider(value.provider || "qq"),
    sender,
    recipient,
    host,
    port,
    security,
    username: cleanEmail(value.username) || sender,
    format,
    schedule: { cadence, time, weekday, monthDay },
    credentialRef: cleanString(value.credentialRef, 120) || installationId,
    testedConfigHash: cleanString(value.testedConfigHash, 128),
    schedulerPath: cleanString(value.schedulerPath, 1000),
    configuredAt: cleanString(value.configuredAt, 80),
  };
}

export function emptyReminderState() {
  return {
    version: REMINDER_STATE_VERSION,
    enabledAt: "",
    baselineComplete: false,
    baselines: {},
    items: {},
    pendingDigest: null,
    lastAttemptAt: "",
    lastCheckAt: "",
    lastSuccessfulCheckAt: "",
    lastSuccessfulSendAt: "",
    nextDueAt: "",
    lastError: "",
    lastResult: "",
  };
}

export function reminderStateFile(root = MODULE_ROOT) {
  return resolve(root, "data", "anthropology-canteen-reminder-state.json");
}

export function reminderLockPath(root = MODULE_ROOT) {
  return resolve(root, "data", ".anthropology-canteen-reminder.lock");
}

export function reminderSecretFile(root = MODULE_ROOT) {
  return resolve(root, "data", "anthropology-canteen-reminder-secret.json");
}

function cleanReminderState(value) {
  const state = emptyReminderState();
  if (!value || typeof value !== "object") return state;
  state.enabledAt = cleanString(value.enabledAt, 80);
  state.baselineComplete = Boolean(value.baselineComplete);
  state.lastAttemptAt = cleanString(value.lastAttemptAt, 80);
  state.lastCheckAt = cleanString(value.lastCheckAt, 80);
  state.lastSuccessfulCheckAt = cleanString(value.lastSuccessfulCheckAt, 80);
  state.lastSuccessfulSendAt = cleanString(value.lastSuccessfulSendAt, 80);
  state.nextDueAt = cleanString(value.nextDueAt, 80);
  state.lastError = cleanString(value.lastError, 600);
  state.lastResult = cleanString(value.lastResult, 120);
  if (value.baselines && typeof value.baselines === "object") {
    for (const [key, baseline] of Object.entries(value.baselines)) {
      if (!baseline || typeof baseline !== "object") continue;
      const itemKeys = Array.isArray(baseline.itemKeys)
        ? baseline.itemKeys.map((item) => cleanString(item, 500)).filter(Boolean)
        : [];
      state.baselines[cleanString(key, 500)] = {
        followedAt: cleanString(baseline.followedAt, 80),
        itemKeys,
        ready: Boolean(baseline.ready),
      };
    }
  }
  if (value.items && typeof value.items === "object") {
    for (const [key, item] of Object.entries(value.items)) {
      if (!item || typeof item !== "object") continue;
      const itemKey = cleanString(key, 500);
      if (!itemKey) continue;
      state.items[itemKey] = {
        firstSeenAt: cleanString(item.firstSeenAt, 80),
        baseline: Boolean(item.baseline),
        sentAt: cleanString(item.sentAt, 80),
        article: item.article && typeof item.article === "object"
          ? sanitizeArticle(item.article)
          : null,
      };
    }
  }
  if (value.pendingDigest && typeof value.pendingDigest === "object") {
    state.pendingDigest = {
      digestId: cleanString(value.pendingDigest.digestId, 160),
      itemKeys: Array.isArray(value.pendingDigest.itemKeys)
        ? value.pendingDigest.itemKeys.map((item) => cleanString(item, 500)).filter(Boolean)
        : [],
      createdAt: cleanString(value.pendingDigest.createdAt, 80),
    };
  }
  return state;
}

export function sanitizeArticle(value) {
  const title = cleanString(value.title, 1000);
  const id = cleanString(value.id, 800) || title.toLowerCase();
  const publishedAt = cleanString(value.publishedAt, 80);
  const publishedPrecision = ["day", "month", "year"].includes(
    value.publishedPrecision,
  )
    ? value.publishedPrecision
    : /^\d{4}-01-01(?:T|$)/.test(publishedAt)
      ? "year"
      : /^\d{4}-\d{1,2}$/.test(publishedAt)
        ? "month"
        : /^\d{4}/.test(publishedAt)
          ? "day"
          : "year";
  return {
    id,
    doi: cleanString(value.doi, 320).replace(/^https?:\/\/doi\.org\//i, "").toLowerCase(),
    title,
    authors: Array.isArray(value.authors)
      ? value.authors.slice(0, 30).map((author) => cleanString(author?.name || author, 240)).filter(Boolean)
      : [],
    venue: cleanString(value.venue, 500),
    publishedAt,
    publishedPrecision,
    url: cleanString(value.url, 1000),
    abstract: cleanString(value.abstract, 12000),
    keywords: Array.isArray(value.keywords)
      ? value.keywords.slice(0, 30).map((item) => cleanString(item, 160)).filter(Boolean)
      : [],
    matches: Array.isArray(value.matches)
      ? value.matches.map((match) => ({
          kind: ["journal", "scholar", "keyword"].includes(match?.kind) ? match.kind : "scholar",
          label: cleanString(match?.label, 300),
          subscriptionId: cleanString(match?.subscriptionId, 300),
          terms: Array.isArray(match?.terms)
            ? match.terms.map((item) => cleanString(item, 120)).filter(Boolean)
            : [],
        }))
      : [],
  };
}

// Validate records before cleaning. A malformed setting or a map entry must
// not silently become a new default on first read, import or backup rotation.
// Optional fields and legacy string scholar/keyword entries remain supported.
const recordValue = x => x !== null && typeof x === "object" && !Array.isArray(x);
const nonemptyText = x => typeof x === "string" && Boolean(x.trim());
const texts = list => Array.isArray(list) && list.every(x => typeof x === "string");
const optionalText = x => x == null || typeof x === "string";
const optionalFlag = x => x === undefined || typeof x === "boolean";

function validPerson(person) {
  return nonemptyText(person) || (recordValue(person) && nonemptyText(person.label) &&
    optionalText(person.followedAt) && optionalText(person.subscriptionId) && optionalText(person.orcid) &&
    optionalFlag(person.identityNeedsReview) &&
    ["openAlexIds", "semanticScholarIds", "aliases", "quarantinedOpenAlexIds", "quarantinedSemanticScholarIds",
      "verifiedWorkDois", "institutions", "institutionalEvidence", "profileUrls", "researchAreas", "mergeEvidence", "sources"]
      .every(key => person[key] == null || texts(person[key])));
}

function validStoredArticle(item) {
  return recordValue(item) && nonemptyText(item.id) && nonemptyText(item.title) &&
    (item.authors == null || (Array.isArray(item.authors) &&
      item.authors.every(a => nonemptyText(a) || (recordValue(a) && nonemptyText(a.name))))) &&
    (item.matches == null || (Array.isArray(item.matches) &&
      item.matches.every(m => recordValue(m) && ["scholar", "journal", "keyword"].includes(m.kind) &&
        nonemptyText(m.label) && optionalText(m.subscriptionId) && (m.terms == null || texts(m.terms)))));
}

function validEntries(map, check) {
  if (!recordValue(map)) return false;
  for (const key in map) {
    if (!key || key === "__proto__" || !check(map[key])) return false;
  }
  return true;
}

export function validateLibraryFields(value) {
  const { subscriptions, states, translations, articleArchive, scholarProfiles, feed } = value;
  const invalid = () => { throw new Error("资料字段格式异常，请保留原文件并核对备份。"); };
  if ("revision" in value && (!Number.isSafeInteger(value.revision) || value.revision < 0)) invalid();
  if ("subscriptions" in value && !(recordValue(subscriptions) &&
      Array.isArray(subscriptions.scholar) && subscriptions.scholar.every(validPerson) &&
      Array.isArray(subscriptions.journal) && subscriptions.journal.every(j => recordValue(j) &&
        nonemptyText(j.label) && nonemptyText(j.issn) && optionalText(j.followedAt)) &&
      Array.isArray(subscriptions.keyword) && subscriptions.keyword.every(k => nonemptyText(k) ||
        (recordValue(k) && nonemptyText(k.root) && optionalText(k.followedAt) &&
          (k.variants == null || texts(k.variants)))))) invalid();
  if ("states" in value && !validEntries(states, s => recordValue(s) &&
      optionalFlag(s.saved) && optionalFlag(s.read) && optionalFlag(s.ignored))) invalid();
  if (translations != null && !validEntries(translations, text => typeof text === "string")) invalid();
  if (articleArchive != null && !validEntries(articleArchive, validStoredArticle)) invalid();
  if (scholarProfiles != null && !validEntries(scholarProfiles, p => recordValue(p) &&
      recordValue(p.candidate) && validPerson(p.candidate) && optionalFlag(p.complete) &&
      (p.works == null || (Array.isArray(p.works) && p.works.every(recordValue))))) invalid();
  if (feed != null && !(recordValue(feed) && Array.isArray(feed.items) && feed.items.every(validStoredArticle) &&
      (feed.scholars == null || (Array.isArray(feed.scholars) && feed.scholars.every(validPerson))) &&
      (feed.coverage == null || (Array.isArray(feed.coverage) && feed.coverage.every(recordValue))))) invalid();
}

export function validateReminderFields(config) {
  if (config === undefined) return;
  const schedule = config?.schedule;
  if (!recordValue(config) || !optionalFlag(config.enabled) ||
      !["installationId", "credentialRef", "provider", "host", "security", "sender", "recipient",
        "username", "format", "testedConfigHash", "schedulerPath", "configuredAt"].every(k => optionalText(config[k])) ||
      (config.port !== undefined && !Number.isInteger(config.port)) ||
      (schedule !== undefined && !(recordValue(schedule) &&
        optionalText(schedule.cadence) && optionalText(schedule.time) &&
        (schedule.weekday === undefined || Number.isInteger(schedule.weekday)) &&
        (schedule.monthDay === undefined || Number.isInteger(schedule.monthDay))))) {
    throw new Error("提醒设置字段格式异常，请保留原文件并核对备份。");
  }
}

// Validate before normalization. Silently dropping a malformed item would
// lose either delivery evidence or the user's only copy of the outbox.
export function validateReminderState(value) {
  const record = item => item && typeof item === "object" && !Array.isArray(item);
  const validKey = key => typeof key === "string" && key.length > 0 &&
    key === cleanString(key, 500) && key !== "__proto__";
  const stamp = time => time === undefined || time === "" ||
    (typeof time === "string" && time.length <= 80 && Number.isFinite(Date.parse(time)));
  function requireField(ok) {
    if (!ok) throw new Error("invalid-reminder-state");
  }
  if (value?.version > REMINDER_STATE_VERSION) throw new Error("unsupported-reminder-state");
  requireField([1, REMINDER_STATE_VERSION].includes(value?.version) && record(value.items) && record(value.baselines));
  for (const name of ["enabledAt", "lastAttemptAt", "lastCheckAt", "lastSuccessfulCheckAt", "lastSuccessfulSendAt", "nextDueAt"]) {
    requireField(stamp(value[name]));
  }
  for (const [key, baseline] of Object.entries(value.baselines)) {
    requireField(validKey(key) && record(baseline) && stamp(baseline.followedAt) &&
      typeof baseline.ready === "boolean" && Array.isArray(baseline.itemKeys) && baseline.itemKeys.every(validKey));
  }
  for (const [key, item] of Object.entries(value.items)) {
    requireField(validKey(key) && record(item) && stamp(item.sentAt) && stamp(item.firstSeenAt) &&
      (item.baseline === undefined || typeof item.baseline === "boolean"));
    const article = item.article;
    if (!article && (item.sentAt || item.baseline)) continue;
    requireField(record(article) && typeof article.title === "string" && article.title.trim() &&
      Array.isArray(article.matches) && article.matches.every(m => record(m) &&
        ["journal", "scholar", "keyword"].includes(m.kind) &&
        (typeof m.subscriptionId === "string" || typeof m.label === "string")) &&
      (article.authors === undefined || (Array.isArray(article.authors) &&
        article.authors.every(a => typeof (a?.name ?? a) === "string"))));
  }
  const pending = value.pendingDigest;
  if (pending != null) {
    requireField(record(pending) && typeof pending.digestId === "string" && pending.digestId.trim() &&
      pending.digestId.length <= 160 && stamp(pending.createdAt) && Array.isArray(pending.itemKeys) &&
      pending.itemKeys.length && pending.itemKeys.every(key => validKey(key) && Object.hasOwn(value.items, key)));
  }
  if (value.lastResult === "sending") requireField(pending);
}

export async function readReminderState(root = MODULE_ROOT) {
  try {
    return cleanReminderState(await readJsonWithBackup(reminderStateFile(root), validateReminderState));
  } catch (error) {
    if (error.code === "ENOENT") return emptyReminderState();
    throw error;
  }
}

function dataRecoveryError(cause) {
  const error = new Error("当前资料或备份无法安全核对，请保留原文件和备份，停止覆盖并检查后再试。", { cause });
  error.code = "MIGRATION_RECOVERY_REQUIRED";
  return error;
}

function validatedJson(bytes, validate) {
  const value = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid JSON record");
  }
  validate?.(value);
  return value;
}

/** Only an absent pair is a first run. A read error is not permission to
 * replace the primary. Restore exact validated bytes through the journal,
 * keeping a damaged original separately and never rotating the good backup. */
export async function readJsonWithBackup(file, validate) {
  await assertMigrationReady(dirname(file));
  const original = await optionalBytes(file);
  if (original !== null) {
    try {
      return validatedJson(original, validate);
    } catch (error) {
      if (error.code === "UNSUPPORTED_VERSION" || /^unsupported-/.test(error.message)) {
        throw dataRecoveryError(error);
      }
    }
  }
  const backupPath = file + ".backup";
  const backup = await optionalBytes(backupPath);
  if (original === null && backup === null) {
    throw Object.assign(new Error("No local record or backup"), { code: "ENOENT" });
  }
  if (backup === null) throw dataRecoveryError();
  try {
    const value = validatedJson(backup, validate);
    await installFileTransaction([{ destination: file, bytes: backup, expectedBytes: original }], {
      async beforeReplace() {
        if (!sameBytes(await optionalBytes(backupPath), backup)) throw dataRecoveryError();
      },
    });
    return value;
  } catch (error) {
    throw dataRecoveryError(error);
  }
}

export async function writeJsonAtomic(file, value, options = {}) {
  return withDirectoryLock(join(dirname(file), ".migration-write.lock"), async () => {
    await assertMigrationReady(dirname(file));
    const original = await optionalBytes(file);
    if (Object.hasOwn(options, "expectedBytes") && !sameBytes(original, options.expectedBytes)) {
      throw dataRecoveryError();
    }
    const backup = file + ".backup";
    let saved;
    try {
      options.validate?.(value);
      const current = original === null ? null : validatedJson(original, options.validate);
      options.checkCurrent?.(current);
      if (options.validate || options.validatePair || Object.hasOwn(options, "expectedBytes")) {
        saved = await optionalBytes(backup);
        if (saved !== null) {
          const old = validatedJson(saved, options.validate);
          if (!current || (old.revision ?? 0) > (current.revision ?? 0)) throw dataRecoveryError();
          options.validatePair?.(current, old);
        }
      }
    } catch (error) {
      throw dataRecoveryError(error);
    }
    const bytes = JSON.stringify(value, null, options.compact ? 0 : 2) + "\n";
    // Publish the backup atomically too: a short write must leave both files intact.
    if (original !== null) await durableBytes(backup, original, false, saved);
    await durableBytes(file, bytes, false, original);
  });
}

const MIGRATION_JOURNAL = ".migration-recovery.json";

async function optionalBytes(file) {
  try { return await readFile(file); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function sameBytes(first, second) {
  return first === null || second === null ? first === second : first.equals(second);
}

export async function migrationRecoveryStatus(directory) {
  const bytes = await optionalBytes(join(directory, MIGRATION_JOURNAL));
  if (bytes === null) return { blocked: false, cleanupPending: false };
  try {
    const record = JSON.parse(bytes);
    const finished = ["committed", "restored"].includes(record.phase);
    return { blocked: !finished, cleanupPending: finished, phase: record.phase };
  } catch { return { blocked: true, cleanupPending: false, phase: "unknown" }; }
}

export async function assertMigrationReady(directory) {
  if ((await migrationRecoveryStatus(directory)).blocked) {
    const error = new Error("资料迁移恢复未完成，请保留当前及旧版文件夹和恢复材料，停止覆盖并人工处理。");
    error.code = "MIGRATION_RECOVERY_REQUIRED";
    throw error;
  }
}

// A short-lived Windows reader can deny an atomic replacement. Keep the
// synced temporary file and locks. Never retry over changed destination bytes.
async function replaceAfterRead(temporary, file, expected) {
  const delays = [12, 25, 50, 100, 200];
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(temporary, file);
    } catch (error) {
      if (attempt >= delays.length || expected === undefined ||
          !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
    }
    await new Promise((done) => setTimeout(done, delays[attempt]));
    if (!sameBytes(await optionalBytes(file), expected)) throw dataRecoveryError();
  }
}

async function durableBytes(file, bytes, exclusive = false, expected) {
  const temporary = exclusive ? file : `${file}.tmp-${process.pid}-${randomUUID()}`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    if (!exclusive) await replaceAfterRead(temporary, file, expected);
  } catch (error) {
    // Exclusive targets include the recovery journal. Only remove temporary
    // files that this call successfully created and owns.
    if (!exclusive) {
      try { await rm(temporary, { force: true }); }
      catch (cleanupError) { throw new AggregateError([error, cleanupError], "写入失败，临时文件清理未完成。"); }
    }
    throw error;
  }
}

/** Shared by automatic migration and the portable manual importer. All regular
 * JSON writers use this same lock. The journal contains names, not file content;
 * incomplete transactions are never replayed or discarded on restart. */
export async function installFileTransaction(files, options = {}) {
  if (!files.length) return [];
  const directory = dirname(resolve(files[0].destination));
  if (files.some((file) => dirname(resolve(file.destination)) !== directory) ||
      new Set(files.map((file) => resolve(file.destination))).size !== files.length) {
    throw new Error("Migration destinations must be unique files in one directory");
  }
  await mkdir(directory, { recursive: true });
  return withDirectoryLock(join(directory, ".migration-write.lock"), async () => {
    await assertMigrationReady(directory);
    const journal = join(directory, MIGRATION_JOURNAL);
    // A completed journal may still name files whose cleanup failed. Keep it
    // intact for diagnosis instead of silently replacing the remaining record.
    if ((await migrationRecoveryStatus(directory)).cleanupPending) {
      const error = new Error("上次资料迁移已结束，但残留清理未完成，请先处理保留的记录。");
      error.code = "MIGRATION_CLEANUP_REQUIRED";
      throw error;
    }
    const prepared = [];
    for (const [index, file] of files.entries()) {
      const original = await optionalBytes(file.destination);
      if (Object.hasOwn(file, "expectedBytes") && !sameBytes(original, file.expectedBytes)) {
        throw new Error("Migration target changed before replacement");
      }
      const id = randomUUID();
      prepared.push({ ...file, original, index,
        temporary: `${file.destination}.migration-${id}`,
        backup: original === null ? "" : `${file.destination.replace(/\.json$/i, "")}.backup-migration-${id}.json`,
        restoreTemporary: `${file.destination}.restore-${id}`,
      });
    }
    const record = { phase: "prepared", files: prepared.map((file) => ({
      destination: basename(file.destination), temporary: basename(file.temporary),
      backup: file.backup ? basename(file.backup) : "", existed: file.original !== null,
      restoreTemporary: basename(file.restoreTemporary),
    })) };
    const checkpoint = options.checkpoint || (async () => {});
    const save = async (phase, exclusive = false) => {
      await durableBytes(journal, JSON.stringify({ ...record, phase }), exclusive);
      record.phase = phase;
    };
    await save("prepared", true); // Names are durable before the first temporary is created.
    let primary;
    let recovery = "restored";
    try {
      for (const file of prepared) {
        const handle = await (options.openFile || open)(file.temporary, "wx", 0o600);
        try {
          await checkpoint("write", file.index);
          await handle.writeFile(file.bytes);
          await checkpoint("sync", file.index);
          await handle.sync();
        } finally { await handle.close(); }
        await checkpoint("close", file.index);
        if (file.backup) {
          await checkpoint("backup", file.index);
          await durableBytes(file.backup, file.original, true);
          if (!sameBytes(await readFile(file.backup), file.original)) throw new Error("Backup did not verify");
        }
      }
      for (const file of prepared) {
        await checkpoint("replace", file.index);
        if (file.index === 0) await options.beforeReplace?.();
        if (!sameBytes(await optionalBytes(file.destination), file.original)) throw new Error("Migration target changed during preparation");
        await (options.renameFile || rename)(file.temporary, file.destination);
        if (!sameBytes(await readFile(file.destination), file.bytes)) throw new Error("Replacement did not verify");
      }
      await save("committed");
    } catch (error) {
      primary = error;
      const failures = [];
      for (const file of [...prepared].reverse()) {
        try {
          const current = await optionalBytes(file.destination);
          if (sameBytes(current, file.original)) continue;
          if (!sameBytes(current, file.bytes)) throw new Error("Target changed outside migration; preserving recovery material");
          await checkpoint("restore", file.index);
          if (file.original === null) await rm(file.destination);
          else {
            const backup = await readFile(file.backup);
            if (!sameBytes(backup, file.original)) throw new Error("Recovery backup did not verify");
            await durableBytes(file.restoreTemporary, backup, true);
            await rename(file.restoreTemporary, file.destination);
          }
          if (!sameBytes(await optionalBytes(file.destination), file.original)) throw new Error("Restoration did not verify");
        } catch (failure) { failures.push(failure); }
      }
      if (failures.length) {
        error.recoveryErrors = failures;
        recovery = "incomplete";
        // The prepared journal is already durable even if this update fails.
        await save("recovery-required").catch(() => {});
      } else {
        try { await save("restored"); }
        catch (failure) { error.recoveryErrors = [failure]; recovery = "incomplete"; }
      }
    }
    let cleanupFailed = false;
    if (recovery !== "incomplete") {
      for (const file of prepared) {
        try {
          await checkpoint("cleanup", file.index);
          await rm(file.temporary, { force: true });
          await rm(file.restoreTemporary, { force: true });
          if (primary && file.backup) await rm(file.backup, { force: true });
        } catch { cleanupFailed = true; }
      }
      if (!cleanupFailed) {
        try { await rm(journal); } catch { cleanupFailed = true; }
      }
    }
    if (primary) {
      primary.recovery = recovery;
      primary.cleanupFailed = cleanupFailed;
      throw primary;
    }
    if (cleanupFailed) {
      const error = new Error("资料已迁移，但临时文件清理未完成，请保留恢复记录。");
      error.code = "MIGRATION_CLEANUP_REQUIRED";
      error.recovery = "committed";
      error.cleanupFailed = true;
      throw error;
    }
    return prepared.filter((file) => file.backup).map((file) => file.backup);
  });
}

export async function writeReminderState(root, value) {
  validateReminderState(value);
  const state = cleanReminderState(value);
  await writeJsonAtomic(reminderStateFile(root), state, {
    validate: validateReminderState,
    checkCurrent(current) {
      // Baseline-only records can be rolled back by a failed activation.
      // An acknowledged delivery must never be rolled back.
      for (const [key, item] of Object.entries(current?.items || {})) {
        if (item.sentAt && !item.baseline && state.items[key]?.sentAt !== item.sentAt) throw dataRecoveryError();
      }
      if (current?.lastResult === "sending" && current.pendingDigest &&
          current.pendingDigest.itemKeys.some(key => !state.items[key])) throw dataRecoveryError();
    },
  });
  return state;
}

async function removeEmptyLock(lock) {
  try { await rmdir(lock); }
  catch (error) {
    // Another contender may already have acquired the directory.
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
  }
}

function ownerExited(owner) {
  const pid = Number(/^([1-9]\d*):.+$/.exec(owner)?.[1]);
  if (!Number.isInteger(pid) || pid > 0x7fffffff || pid === process.pid) return false;
  try { process.kill(pid, 0); return false; }
  catch (error) { return error.code === "ESRCH"; }
}

async function reclaimLock(lock) {
  const ownerPath = join(lock, "owner");
  try {
    const info = await stat(lock);
    if (Date.now() - info.mtimeMs <= 10 * 60 * 1000) return;
    const observed = await optionalBytes(ownerPath);
    if (observed && !ownerExited(observed.toString("utf8"))) return;
    // Serialize contenders, then check the exact token again. The subdirectory
    // pins this generation until its owner is unlinked, even after a pause.
    await withDirectoryLock(join(lock, ".reclaim"), async () => {
      if (observed && sameBytes(observed, await optionalBytes(ownerPath))) await unlink(ownerPath);
    }, 0);
    await removeEmptyLock(lock);
  } catch (error) {
    if (!["ENOENT", "LOCK_BUSY"].includes(error.code)) throw error;
  }
}

export async function withDirectoryLock(lock, callback, timeoutMs = 15000) {
  await mkdir(dirname(lock), { recursive: true });
  const started = Date.now();
  const owner = `${process.pid}:${randomUUID()}`;
  const ownerPath = join(lock, "owner");
  while (true) {
    try {
      await mkdir(lock);
      let handle;
      try {
        handle = await open(ownerPath, "wx", 0o600);
        try { await handle.writeFile(owner); }
        finally { await handle.close(); }
      } catch (error) {
        if (handle) await unlink(ownerPath);
        await removeEmptyLock(lock);
        throw error;
      }
      break;
    } catch (error) {
      if (!["EEXIST", "ENOENT"].includes(error.code)) throw error;
      if (error.code === "EEXIST") await reclaimLock(lock);
      if (Date.now() - started >= timeoutMs) {
        throw Object.assign(new Error("Anthropology Canteen reminder data is busy."), { code: "LOCK_BUSY" });
      }
      await new Promise((resolveTimer) => setTimeout(resolveTimer, 150));
    }
  }
  const heartbeat = setInterval(() => {
    const now = new Date();
    void utimes(lock, now, now).catch(() => undefined);
  }, 30_000);
  heartbeat.unref();
  let failed = false, primary;
  try {
    return await callback();
  } catch (error) {
    failed = true;
    primary = error;
    throw error;
  } finally {
    clearInterval(heartbeat);
    try {
      if ((await optionalBytes(ownerPath))?.toString("utf8") === owner) {
        await unlink(ownerPath);
        await removeEmptyLock(lock);
      }
    } catch (releaseError) {
      // Losing directory access can break both migration and lock cleanup.
      // Keep the original recovery disposition for the caller.
      if (!failed) throw releaseError;
      if (primary instanceof Error && Object.isExtensible(primary) && !Object.hasOwn(primary, "lockReleaseError")) {
        Object.defineProperty(primary, "lockReleaseError", { value: releaseError });
      }
    }
  }
}

export async function withReminderLock(root, callback, timeoutMs = 15000) {
  return withDirectoryLock(reminderLockPath(root), callback, timeoutMs);
}

function runProcess(command, args, input = "") {
  return new Promise((resolveProcess, rejectProcess) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", rejectProcess);
    child.once("close", (code) => {
      const result = { code: code ?? 1, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
      if (result.code !== 0) {
        const error = new Error(result.stderr.trim() || `${command} failed`);
        error.code = result.code;
        error.stdout = result.stdout;
        error.stderr = result.stderr;
        rejectProcess(error);
      } else {
        resolveProcess(result.stdout.trim());
      }
    });
    child.stdin.end(input);
  });
}

async function storeWindowsSecret(root, secret) {
  const helper = resolve(root, "tools", "dpapi-helper.ps1");
  const encrypted = await runProcess("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    helper,
    "-Mode",
    "protect",
  ], secret);
  await writeJsonAtomic(reminderSecretFile(root), {
    version: REMINDER_SECRET_VERSION,
    ciphertext: encrypted,
  });
}

async function readWindowsSecret(secretRoot, helperRoot = secretRoot) {
  const raw = JSON.parse(await readFile(reminderSecretFile(secretRoot), "utf8"));
  if (raw?.version !== REMINDER_SECRET_VERSION) {
    throw new Error("Unsupported encrypted reminder secret version.");
  }
  const ciphertext = cleanString(raw.ciphertext, 2000);
  if (!ciphertext) throw new Error("Encrypted reminder secret is empty.");
  const helper = resolve(helperRoot, "tools", "dpapi-helper.ps1");
  return runProcess("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    helper,
    "-Mode",
    "unprotect",
  ], ciphertext);
}

function keychainHelper(root) {
  return resolve(root, "tools", "anthropology-canteen-keychain");
}

async function storeMacSecret(root, config, secret) {
  const helper = keychainHelper(root);
  return runProcess(helper, ["set", REMINDER_SERVICE, config.credentialRef], secret);
}

async function readMacSecret(root, config) {
  const helper = keychainHelper(root);
  return runProcess(helper, ["get", REMINDER_SERVICE, config.credentialRef]);
}

export async function saveReminderSecret(root, config, secret) {
  await assertMigrationReady(resolve(root, "data"));
  if (!cleanString(secret, 500)) throw new Error("请输入邮箱授权码或应用专用密码。");
  if (process.platform === "win32") await storeWindowsSecret(root, secret);
  else if (process.platform === "darwin") await storeMacSecret(root, config, secret);
  else throw new Error("当前平台暂不支持安全保存邮箱凭据。");
  if (await readReminderSecret(root, config) !== secret) {
    throw Object.assign(new Error("无法核对已保存的邮箱授权码，请保留当前资料。"), { credentialChanged: true });
  }
}

export async function inspectReminderSecret(root, config, options = {}) {
  const platform = options.platform || process.platform;
  const secretRoot = options.secretRoot || root;
  const helperRoot = options.helperRoot || root;
  try {
    const secret = platform === "win32"
      ? await readWindowsSecret(secretRoot, helperRoot)
      : platform === "darwin"
        ? await readMacSecret(helperRoot, config)
        : "";
    if (platform !== "win32" && platform !== "darwin") {
      return { status: "unsupported", secret: "" };
    }
    return secret
      ? { status: "configured", secret }
      : { status: "unreadable", secret: "" };
  } catch (error) {
    if (platform === "win32" && error?.code === "ENOENT") {
      return { status: "missing", secret: "" };
    }
    if (
      platform === "darwin" &&
      /Keychain operation failed:\s*-25300\b/.test(String(error?.stderr || error?.message || ""))
    ) {
      return { status: "missing", secret: "" };
    }
    return { status: "unreadable", secret: "" };
  }
}

export async function readReminderSecret(root, config) {
  return (await inspectReminderSecret(root, config)).secret;
}

export async function deleteReminderSecret(root, config) {
  await assertMigrationReady(resolve(root, "data"));
  if (process.platform === "win32") {
    const file = reminderSecretFile(root);
    await rm(file, { force: true });
    try {
      if (await optionalBytes(file) === null) return;
    } catch (error) {
      throw Object.assign(new Error("无法确认当前授权码文件已删除。", { cause: error }), { credentialChanged: true });
    }
  } else if (process.platform === "darwin") {
    try {
      await runProcess(keychainHelper(root), ["delete", REMINDER_SERVICE, config.credentialRef]);
    } catch (error) {
      if (!/Keychain operation failed:\s*-25300\b/.test(String(error?.stderr || ""))) {
        throw new Error("钥匙串未允许删除授权码。请核对系统权限后重试。");
      }
    }
    if ((await inspectReminderSecret(root, config)).status === "missing") return;
  } else {
    throw new Error("当前平台暂不支持删除邮箱凭据。");
  }
  throw Object.assign(new Error("无法确认授权码已删除。"), { credentialChanged: true });
}

export function reminderModuleRoot() {
  return MODULE_ROOT;
}

export function moduleUrl(path) {
  return pathToFileURL(path).href;
}
