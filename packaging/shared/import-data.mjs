import {
  access,
  lstat,
  realpath,
  readFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DATA_NAME = "anthropology-canteen-data.json";
const SETTINGS_NAME = "anthropology-canteen-settings.json";
const REMINDER_STATE_NAME = "anthropology-canteen-reminder-state.json";
const REMINDER_SECRET_NAME = "anthropology-canteen-reminder-secret.json";
const PID_NAME = "anthropology-canteen-server.pid";
const SETTINGS_FIELDS = new Set([
  "version",
  "openAlexApiKey",
  "semanticScholarApiKey",
  "reminders",
]);

function parseArguments(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || !value) {
      throw new Error("Usage: import-data.mjs --source <path> --target-root <portable-folder>");
    }
    values.set(key, value);
  }
  const source = values.get("--source");
  const targetRoot = values.get("--target-root");
  if (!source || !targetRoot || values.size !== 2) {
    throw new Error("Usage: import-data.mjs --source <path> --target-root <portable-folder>");
  }
  return { source: resolve(source), targetRoot: resolve(targetRoot) };
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function resolveSource(input) {
  const info = await lstat(input);
  if (info.isDirectory()) {
    const dataFile = join(input, DATA_NAME);
    if (!(await exists(dataFile))) {
      throw new Error(`The selected folder does not contain ${DATA_NAME}.`);
    }
    return { dataFile, sourceDirectory: input };
  }
  if (!info.isFile() || basename(input).toLowerCase() !== DATA_NAME) {
    throw new Error(`Choose the old data folder or ${DATA_NAME}.`);
  }
  return { dataFile: input, sourceDirectory: dirname(input) };
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateDataSchema(value, label) {
  if (!Number.isInteger(value.version) || value.version < 2 || value.version > 8) {
    throw new Error(`${label} must use a supported data version from 2 through 8.`);
  }
  if (!isObject(value.subscriptions)) {
    throw new Error(`${label} must contain a subscriptions object.`);
  }
  for (const kind of ["journal", "scholar", "keyword"]) {
    if (!Array.isArray(value.subscriptions[kind])) {
      throw new Error(`${label} subscriptions.${kind} must be an array.`);
    }
  }
  if (!isObject(value.states)) {
    throw new Error(`${label} must contain a states object.`);
  }
}

function validateSettingsSchema(value, label) {
  if (value.version !== 2 && value.version !== 3) {
    throw new Error(`${label} must use settings version 2 or 3.`);
  }
  if ("reminders" in value && !isObject(value.reminders)) {
    throw new Error("旧版提醒设置无法验证，请保留原文件。");
  }
  const unknown = Object.keys(value).filter((key) => !SETTINGS_FIELDS.has(key));
  if (unknown.length) {
    throw new Error(`${label} contains fields that Anthropology Canteen does not import.`);
  }
  for (const key of ["openAlexApiKey", "semanticScholarApiKey"]) {
    if (key in value && typeof value[key] !== "string") {
      throw new Error(`${label} ${key} must be a string.`);
    }
  }
}

function validateReminderStateSchema(value, label) {
  if (![1, 2].includes(value.version) || !isObject(value.items) || !isObject(value.baselines)) {
    throw new Error(`${label} must use reminder state version 1 or 2.`);
  }
}

function validateReminderSecretSchema(value, label) {
  if (value.version !== 1 || typeof value.ciphertext !== "string" || !value.ciphertext.trim()) {
    throw new Error(`${label} is not a valid encrypted reminder secret.`);
  }
}

async function validatedJson(path, label, kind) {
  const bytes = await readFile(path);
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
  if (!isObject(value)) {
    throw new Error(`${label} must contain a JSON object.`);
  }
  if (kind === "data") validateDataSchema(value, label);
  else if (kind === "settings") validateSettingsSchema(value, label);
  else if (kind === "reminder-state") validateReminderStateSchema(value, label);
  else if (kind === "reminder-secret") validateReminderSecretSchema(value, label);
  return bytes;
}

async function assertNoLiveServer(targetDirectory) {
  const pidFile = join(targetDirectory, PID_NAME);
  let text;
  try {
    text = await readFile(pidFile, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  const storedPid = text.trim();
  if (!/^\d+$/.test(storedPid)) return;
  const pid = Number.parseInt(storedPid, 10);
  if (!Number.isSafeInteger(pid) || pid <= 0) return;

  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch (error) {
    if (error?.code === "EPERM") alive = true;
    else if (error?.code !== "ESRCH") throw error;
  }
  if (alive) {
    throw new Error(
      "Anthropology Canteen appears to be running. Close every app page, wait about 10 seconds, and retry the import.",
    );
  }
}

const importFiles = [
  [DATA_NAME, "data"],
  [SETTINGS_NAME, "settings"],
  [REMINDER_STATE_NAME, "reminder-state"],
  [REMINDER_SECRET_NAME, "reminder-secret"],
];

const operationLocks = [
  ".reminder-operation.lock",
  ".scheduler-update.lock",
  ".anthropology-canteen-reminder.lock",
  ".anthropology-canteen-local-data.lock",
  ".anthropology-canteen-local-settings.lock",
  ".anthropology-canteen-migration.lock",
];

async function readOptional(file) {
  try { return await readFile(file); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function checkScheduler(directory) {
  const bytes = await readOptional(join(directory, ".scheduler-update.json"));
  if (bytes === null) return;
  let phase;
  try { phase = JSON.parse(bytes)?.phase; } catch { /* Block ambiguous state. */ }
  if (!["restored", "committed"].includes(phase)) {
    throw new Error("提醒任务恢复未完成。请保留新旧目录和恢复记录。");
  }
}

async function checkSource(directory, assertMigrationReady) {
  // The old directory may be read-only. Never create a lock or remove an
  // abandoned lock there. Verify the source once more just before promotion.
  await assertNoLiveServer(directory);
  await assertMigrationReady(directory);
  await checkScheduler(directory);
  if (await exists(join(directory, ".migration-recovery.json"))) {
    throw new Error("旧版仍有迁移记录待处理，请先核对恢复情况。");
  }
  for (const lock of [...operationLocks, ".migration-write.lock"]) {
    if (await exists(join(directory, lock))) {
      throw new Error("旧版资料仍有操作锁。请确认旧版已退出并保留所有恢复材料。");
    }
  }
}

export async function importPortableData({ source, targetRoot, transactionOptions }) {
  const { dataFile, sourceDirectory } = await resolveSource(resolve(source));
  const targetDirectory = join(resolve(targetRoot), "data");
  const destinationData = join(targetDirectory, DATA_NAME);
  if (resolve(dataFile) === resolve(destinationData) ||
      (await exists(targetDirectory) && await realpath(sourceDirectory) === await realpath(targetDirectory))) {
    throw new Error("The source and destination data files are the same.");
  }
  // Packaged tools and the source checkout share the same migration utility.
  const utilityUrl = new URL(basename(dirname(fileURLToPath(import.meta.url))) === "shared"
    ? "../../reminder-utils.mjs" : "../reminder-utils.mjs", import.meta.url);
  const { installFileTransaction, assertMigrationReady, withDirectoryLock } = await import(utilityUrl.href);
  await checkSource(sourceDirectory, assertMigrationReady);
  await assertNoLiveServer(targetDirectory);
  await assertMigrationReady(targetDirectory);
  await checkScheduler(targetDirectory);

  const files = [];
  const snapshots = [];
  const backupUpdates = [];
  for (const [name, kind] of importFiles) {
    const path = name === DATA_NAME ? dataFile : join(sourceDirectory, name);
    const destination = join(targetDirectory, name);
    const expectedBytes = await readOptional(destination);
    const bytes = name === DATA_NAME || await exists(path) ? await validatedJson(path, name, kind) : null;
    snapshots.push({ path, bytes });
    if (bytes === null) continue;
    const previousBackup = await readOptional(destination + ".backup");
    if (expectedBytes === null && previousBackup !== null) {
      throw new Error("当前文件缺失但仍有备份，请先恢复当前资料再导入。");
    }
    files.push({ destination, expectedBytes, bytes });
    if (previousBackup !== null) {
      // A later recovery must not revive unrelated data or a different
      // credential. The transaction also archives the original backup.
      backupUpdates.push({ destination: destination + ".backup", expectedBytes: previousBackup, bytes });
    }
  }

  async function beforeReplace() {
    await transactionOptions?.beforeReplace?.();
    await checkSource(sourceDirectory, assertMigrationReady);
    for (const { path, bytes } of snapshots) {
      const current = await readOptional(path);
      if (current === null ? bytes !== null : !bytes || !current.equals(bytes)) {
        throw new Error("旧版资料在导入过程中发生变化，已停止导入。");
      }
    }
    await assertNoLiveServer(targetDirectory);
    await checkScheduler(targetDirectory);
    for (const file of files) {
      if (!backupUpdates.some((backup) => backup.destination === file.destination + ".backup") &&
          await exists(file.destination + ".backup")) {
        throw new Error("导入准备期间出现新备份，请先核对当前资料。");
      }
    }
  }

  // Fail fast on an active writer. The shared transaction also compares each
  // destination with its original bytes under the migration-write lock.
  const install = () => installFileTransaction([...files, ...backupUpdates], { ...transactionOptions, beforeReplace });
  const guarded = operationLocks.reduceRight((next, lock) =>
    () => withDirectoryLock(join(targetDirectory, lock), next, 0), install);
  const backups = await guarded();
  const imported = (name) => files.some((file) => file.destination === join(targetDirectory, name));
  return {
    destinationData,
    importedSettings: imported(SETTINGS_NAME),
    importedReminderState: imported(REMINDER_STATE_NAME),
    importedReminderSecret: imported(REMINDER_SECRET_NAME),
    backups,
  };
}

async function main() {
  try {
    const result = await importPortableData(parseArguments(process.argv.slice(2)));
    console.log(`Data imported to: ${result.destinationData}`);
    console.log(
      result.importedSettings
        ? "Neighboring API and reminder settings were imported."
        : "No neighboring settings file was present; existing settings were left unchanged.",
    );
    if (result.importedReminderState) {
      console.log("The email-reminder delivery history was imported.");
    }
    if (result.importedReminderSecret) {
      console.log("The encrypted Windows email authorization code was imported.");
    }
    for (const backup of result.backups) console.log(`Backup created: ${backup}`);
  } catch (error) {
    console.error(error.recovery === "incomplete"
      ? "Import failed and recovery is incomplete. Keep both folders and all backups; do not retry or delete the recovery record."
      : error.recovery === "restored"
        ? `Import failed; current data was restored.${error.cleanupFailed ? " Temporary cleanup is incomplete; keep the recovery record." : ""}`
        : error.code === "MIGRATION_CLEANUP_REQUIRED" ? error.message : `Import failed: ${error.message}`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  await main();
}
