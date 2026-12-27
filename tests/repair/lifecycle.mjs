import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const rawFetch = globalThis.fetch;
const previous = "2024-01-01T00:00:00.000Z";
const put = (path, value) => writeFile(path, JSON.stringify(value));
const disk = async (path) => JSON.parse(await readFile(path, "utf8"));

function scholars(n) {
  return Array.from({ length: n }, (_, i) => ({
    label: "Person " + (i + 1), subscriptionId: "openalex:A" + (i + 1),
    openAlexIds: ["A" + (i + 1)], followedAt: previous, trackingStatus: "verified",
  }));
}

// The scheduler, worker, API and file transactions run in a fresh portable copy.
// Only synthetic process results are available. There is no command fallback.
function adapters(root, settings) {
  const os = {
    task: "current", denied: false, cancel: false, keychainDenied: false,
    failSettings: false, mail: 0, keychainDeletes: 0, unexpected: [], commands: [],
    keychainReads: 0, keychainStatus: 'missing', macCalls: [],
    deliveries: [], receipts: [], failReceipt: false, rejected: false, accept: false,
    homedir: () => root,
    reads: [],
    readFile(file, ...args) { os.reads.push(file); return readFile(file, ...args); },
    async rename(source, destination) {
      if (os.failSettings && destination === settings) {
        os.failSettings = false;
        throw Object.assign(new Error("Synthetic settings write failure"), { code: "ENOSPC" });
      }
      if (os.failReceipt && destination.endsWith("reminder-state.json") &&
          (await disk(source)).lastSuccessfulSendAt) {
        throw Object.assign(new Error("Synthetic receipt write failure"), { code: "ENOSPC" });
      }
      if (os.failCommit && destination.endsWith(".scheduler-update.json") && (await disk(source)).phase === "committed") {
        throw new Error("Commit journal rejected by test");
      }
      return rename(source, destination);
    },
    execFile(command, args, options, done) {
      const script = basename(args[args.indexOf("-File") + 1] || "");
      os.commands.push(script);
      const json = (value) => done(null, JSON.stringify(value), "");
      const fail = (detail) => done(new Error(detail), "", detail);
      if (command === "powershell.exe" && script === "inspect-windows-reminder.ps1") {
        if (os.denied) return fail("Access is denied");
        return json({
          status: os.task, installed: os.task === "current",
          definitionValid: ["current", "disabled"].includes(os.task),
          reasonCodes: os.task === "stale" ? ["working-directory"] : [],
        });
      }
      if (command === "powershell.exe" && script === "unregister-windows-reminder.ps1") {
        if (os.cancel) return fail("ANTHROPOLOGY_CANTEEN_SCHEDULER_ELEVATION_CANCELLED");
        const index = args.indexOf("-TransactionPath");
        if (index >= 0) {
          put(args[index + 1], { existed: true, enabled: os.task === "current" }).then(() => {
            if (os.externalEdit) {
              os.task = "disabled";
              return fail("ANTHROPOLOGY_CANTEEN_SCHEDULER_SNAPSHOT_FAILED");
            }
            if (!os.keepTask) os.task = "missing";
            json({ status: "missing", installed: false });
          }, () => fail("Snapshot failed"));
          return;
        }
        if (!os.keepTask) os.task = "missing";
        return json({ status: "missing", installed: false });
      }
      if (command === "powershell.exe" && script === "register-windows-reminder.ps1" && args.includes("Restore")) {
        if (os.failRestore) return fail("Synthetic restore failure");
        os.task = os.originalTask || "current";
        return json({ status: "restored" });
      }
      if (command === "/bin/launchctl") {
        const action = args[0];
        os.macCalls.push(action);
        if (action === "print") return os.loaded ? done(null, "mock service", "") : fail("Could not find service \"" + os.label + "\" in domain for user gui: 501");
        if (action === "print-disabled") return done(null, '{"' + os.label + '" => ' + (os.disabled ? "disabled" : "enabled") + '}', "");
        if (action === "bootout") {
          if (os.bootoutDenied) return fail("Access is denied");
          if (!os.keepLoaded) os.loaded = false;
          return done(null, "", "");
        }
        if (action === "bootstrap") os.loaded = true;
        else if (action === "enable") os.disabled = false;
        else if (action === "disable") os.disabled = true;
        else os.unexpected.push([command, action]);
        return done(null, "", "");
      }
      if (command === "/usr/bin/plutil") {
        const location = os.wrongRoot ? join(root, "old") : root;
        const values = {
          WorkingDirectory: location, Label: os.label,
          ProgramArguments: JSON.stringify([join(location, "runtime", "bin", "node"), join(location, "reminder-worker.mjs")]),
          StartCalendarInterval: '{"Hour":8,"Minute":0}',
        };
        if (values[args[1]]) return done(null, values[args[1]], "");
      }
      os.unexpected.push([command, script]);
      return fail("Blocked unexpected system command");
    },
    spawn(command, args) {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { end(input) {
        const finish = (result, error) => {
          if (result) child.stdout.emit("data", Buffer.from(result));
          if (error) child.stderr.emit("data", Buffer.from(error));
          child.emit("close", error ? 1 : 0);
        };
        if (command === "powershell.exe" && args.includes("unprotect") && ["TEST_ONLY", "NEW_TEST_ONLY"].includes(input)) {
          return finish(input === "NEW_TEST_ONLY" ? "fake-replacement" : "synthetic");
        }
        if (command === "powershell.exe" && args.includes("protect") && input === "fake-replacement") {
          return finish("NEW_TEST_ONLY");
        }
        if (basename(command) === "anthropology-canteen-keychain" && args[0] === "delete") {
          os.keychainDeletes++;
          return finish("", os.keychainDenied ? "Keychain operation failed: -25293" : "");
        }
        if (basename(command) === "anthropology-canteen-keychain" && args[0] === "get") {
          os.keychainReads++;
          if (os.keychainStatus === "configured") return finish("synthetic");
          return finish("", "Keychain operation failed: " + (os.keychainStatus === "missing" ? "-25300" : "-25293"));
        }
        os.unexpected.push([command, args[0]]);
        return finish("", "Unexpected credential helper blocked");
      } };
      return child;
    },
    sendMail({ config, message }) {
      if (os.accept) {
        os.deliveries.push({ to: config.recipient, id: message.messageId });
        if (os.rejected) throw new Error("Rejected by fixture");
        os.receipts.push(message.messageId);
        return { accepted: [config.recipient] };
      }
      os.mail++;
      throw new Error("No mail permitted");
    },
  };
  return os;
}

async function fixture(t, { platform = "win32", count = 1, provider, fastIdle = false, mailTransport } = {}) {
  const sandbox = await mkdtemp(join(tmpdir(), "canteen-lifecycle-"));
  const root = join(sandbox, "current");
  const data = join(root, "data");
  const primary = join(data, "anthropology-canteen-data.json");
  const settings = join(data, "anthropology-canteen-settings.json");
  const os = adapters(root, settings);
  const prefix = pathToFileURL(root).href + "/";
  const load = (file) => import(prefix + file);
  const clients = [];
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input.url || input);
    calls.push(url);
    if (!provider) throw new Error("No provider expected");
    return provider(url);
  });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(prefix)) {
        if (mailTransport && specifier === "./reminder-mail.mjs") return next(specifier, context);
        if (specifier === "nodemailer") return { shortCircuit: true, url: prefix + "adapters.mjs" };
        if (["node:child_process", "child_process", "node:os", "os", "./reminder-mail.mjs"].includes(specifier)) {
          return { shortCircuit: true, url: prefix + "adapters.mjs" };
        }
        if (specifier === "node:fs/promises" && context.parentURL !== prefix + "files.mjs") {
          return { shortCircuit: true, url: prefix + "files.mjs" };
        }
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      const result = next(url, context);
      if (url.startsWith(prefix) && /\/(portable-server|reminder-\w+)\.mjs/.test(url)) {
        // Scope the platform to the copied modules; never change the host process.
        const inject = 'const process = Object.create(globalThis.process, {platform: {value: "' + platform + '"}, getuid: {value: () => 501}, env: {value: {}}});\n';
        const idle = fastIdle && url.endsWith("/portable-server.mjs")
          ? 'Object.defineProperty(process, "argv", {value: []}); const setTimeout = (fn, ms, ...args) => globalThis.setTimeout(fn, ms === 8000 ? 500 : ms, ...args);\n'
          : "";
        return { ...result, source: inject + idle + Buffer.from(result.source).toString("utf8") };
      }
      return result;
    },
  });
  t.after(async () => {
    for (const server of clients) await new Promise((resolve) => server.close(resolve));
    hooks.deregister();
    await rm(sandbox, { recursive: true, force: true });
    assert.deepEqual(os.unexpected, []);
    assert.equal(os.mail, 0);
    if (!provider) assert.equal(calls.length, 0);
  });

  await mkdir(data, { recursive: true });
  await mkdir(join(root, "tools"));
  await mkdir(join(root, "runtime"));
  for (const file of ["runtime/node.exe", "tools/inspect-windows-reminder.ps1"]) {
    await writeFile(join(root, file), "fixture");
  }
  for (const name of ["portable-server.mjs", "reminder-scheduler.mjs", "reminder-utils.mjs", "reminder-worker.mjs"]) {
    await copyFile(new URL("../../" + name, import.meta.url), join(root, name));
  }
  if (mailTransport) {
    await copyFile(new URL("../../reminder-mail.mjs", import.meta.url), join(root, "reminder-mail.mjs"));
    os.transport = mailTransport;
  }
  await put(join(root, "package.json"), { type: "module" });
  await writeFile(join(root, "adapters.mjs"), `
    export const fixture = {};
    export const createTransport = () => fixture.transport;
    export const execFile = (...args) => fixture.execFile(...args);
    export const spawn = (...args) => fixture.spawn(...args);
    export const homedir = () => fixture.homedir();
    export const renderDigest = () => ({});
    export const sendMail = (data) => fixture.sendMail(data);
  `);
  await writeFile(join(root, "files.mjs"), `
    export * from "node:fs/promises";
    import {fixture} from "./adapters.mjs";
    export const rename = (...args) => fixture.rename(...args);
    export const readFile = (...args) => fixture.readFile(...args);
  `);
  Object.assign((await load("adapters.mjs")).fixture, os);
  if (provider) {
    await cp(new URL("../../dist/server", import.meta.url), join(root, "dist/server"), { recursive: true });
  } else {
    await mkdir(join(root, "dist/server"), { recursive: true });
    await writeFile(join(root, "dist/server/index.js"), 'export default {fetch(){throw Error("Unexpected route")}};');
  }
  const utils = await load("reminder-utils.mjs");
  const api = await load("portable-server.mjs");
  const worker = await load("reminder-worker.mjs");
  const local = api.emptyLocalData();
  local.subscriptions.scholar = scholars(count);
  local.feed = { items: [], source: "live", updatedAt: previous, coverage: [] };
  await put(primary, local);
  const config = utils.cleanReminderConfig({
    sender: "one@example.invalid", recipient: "two@example.invalid", enabled: true,
    schedulerPath: root, testedConfigHash: "preserve", configuredAt: previous,
  });
  await put(settings, { version: 3, reminders: config });
  const secret = utils.reminderSecretFile(root);
  if (platform === "win32") await put(secret, { version: 1, ciphertext: "TEST_ONLY" });
  const ledger = utils.reminderStateFile(root);
  const state = { ...utils.emptyReminderState(), lastAttemptAt: previous, lastSuccessfulCheckAt: previous, lastResult: "no-updates" };
  await put(ledger, state);

  async function client(module = api, endpoint = "/api/reminders/") {
    const server = module.createAnthropologyServer();
    clients.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const { sessionToken } = await (await rawFetch(origin + "/api/runtime-status")).json();
    assert.ok(sessionToken);
    return (action, method = "POST", body) => rawFetch(origin + endpoint + action, {
      method, body: body && JSON.stringify(body),
      headers: { "x-anthropology-canteen-session": sessionToken, "content-type": "application/json" },
    });
  }

  return { os, api, utils, calls, client, root, sandbox, primary, settings, ledger, config, secret,
    run: () => worker.runReminderOnce({ force: true }),
    rerun: async () => (await load("reminder-worker.mjs?restart")).runReminderOnce({ force: true }),
    restart: async () => client(await load("portable-server.mjs?restart")) };
}

test("R01: worker cannot establish a baseline for a subscription added during lookup", async (t) => {
  let arrive, resume;
  const waiting = new Promise((resolve) => { arrive = resolve; });
  const hold = new Promise((resolve) => { resume = resolve; });
  const f = await fixture(t, { provider: async () => {
    arrive();
    await hold;
    return Response.json({ results: [] });
  } });
  const run = f.run();
  try {
    await Promise.race([waiting, run.then(() => assert.fail("Worker skipped the provider"))]);
    const subscriptions = { scholar: scholars(2), keyword: [], journal: [] };
    await f.api.patchLocalDataFile({ subscriptions, states: { p1: { saved: true } } });
  } finally {
    resume();
    await run;
  }
  const result = await disk(f.primary);
  assert.equal(result.states.p1.saved, true);
  assert.equal(result.subscriptions.scholar.length, 2);
  assert.equal(f.calls.length, 1);
  const ledger = await disk(f.ledger);
  assert.notEqual(ledger.baselines["scholar:openalex:A2"]?.ready, true);
  assert.equal(ledger.baselineComplete, false);
  assert.equal(ledger.lastSuccessfulCheckAt, previous);
});

for (const change of ["newer feed", "legacy cache edit", "new subscription", "refollow", "expanded lookup", "article fields only"]) {
  test("D04: delayed reminder lookup respects foreground " + change, async (t) => {
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    const f = await fixture(t, { provider: async () => {
      started.resolve();
      await resume.promise;
      return Response.json({ results: [] });
    } });
    const request = await f.client(f.api, "/api/");
    const base = await (await request("local-data", "GET")).json();
    const run = f.run();
    let foreground;
    try {
      await Promise.race([started.promise, run.then(() => assert.fail("Worker skipped the provider"))]);
      const article = {
        id: "p1", title: "Foreground work", publishedAt: "2025-06-10",
        matches: [{ kind: "scholar", label: "Person 1", subscriptionId: "openalex:A1" }],
      };
      const patch = {
        states: { p1: { saved: true, read: true } },
        articleArchive: { p1: article },
        translations: { p1: "保留前台译文" },
      };
      if (change === "newer feed") {
        patch.feed = { ...base.feed, updatedAt: new Date().toISOString(), items: [article] };
      } else if (change === "legacy cache edit") {
        // An older client can edit a cached record without changing the check time.
        patch.feed = { ...base.feed, items: [article] };
      } else if (change === "new subscription") {
        patch.subscriptions = { ...base.subscriptions, scholar: scholars(2) };
      } else if (change === "expanded lookup") {
        patch.subscriptions = { ...base.subscriptions,
          scholar: [{ ...base.subscriptions.scholar[0], openAlexIds: ["A1", "A2"] }] };
      } else if (change === "refollow") {
        patch.subscriptions = { ...base.subscriptions,
          scholar: [{ ...base.subscriptions.scholar[0], followedAt: "2025-01-01T00:00:00.000Z" }] };
      }
      const body = change === "legacy cache edit" ? { patch } : { base, patch };
      const reply = await request("local-data", "PATCH", body);
      assert.equal(reply.status, 200);
      foreground = await disk(f.primary);
      assert.equal(foreground.revision, base.revision + 1);
      if (patch.feed) assert.equal(foreground.feed.items[0].id, article.id);
      if (patch.subscriptions) {
        const identities = (list) => list.scholar.map((item) => [item.subscriptionId, item.followedAt, item.openAlexIds]);
        assert.deepEqual(identities(foreground.subscriptions), identities(patch.subscriptions));
      }
    } finally {
      resume.resolve();
      await run;
    }
    assert.equal(f.calls.length, 1);
    const saved = await disk(f.primary);
    assert.equal(saved.states.p1.saved && saved.states.p1.read, true);
    assert.equal(saved.articleArchive.p1.title, "Foreground work");
    assert.equal(saved.translations.p1, "保留前台译文");
    assert.deepEqual(saved.subscriptions, foreground.subscriptions);
    const ledger = await disk(f.ledger);
    if (["new subscription", "refollow", "expanded lookup"].includes(change)) {
      const unchecked = change === "new subscription" ? "openalex:A2" : "openalex:A1";
      assert.notEqual(ledger.baselines["scholar:" + unchecked]?.ready, true);
      assert.equal(ledger.baselineComplete, false);
      assert.equal(ledger.lastSuccessfulCheckAt, previous);
    } else {
      assert.equal(ledger.baselines["scholar:openalex:A1"].ready, true);
    }
    if (change === "article fields only") {
      // An unrelated write must not suppress a legitimate cache update.
      assert.equal(saved.revision, foreground.revision + 1);
      assert.notEqual(saved.feed.updatedAt, base.feed.updatedAt);
      assert.equal(saved.feed.coverage[0].subscriptionId, "openalex:A1");
    } else {
      assert.deepEqual(saved.feed, foreground.feed);
      assert.equal(saved.revision, foreground.revision);
    }
  });
}

test("R01: actual worker baselines include the works outside the first 120 display rows", async (t) => {
  const f = await fixture(t, { count: 15, provider: (url) => {
    const author = /author.id:A(\d+)/.exec(url.searchParams.get("filter"))?.[1];
    const results = Array.from({ length: 10 }, (_, i) => ({
      id: "W" + author + i, title: "Work " + author + "/" + i, publication_date: "2026-03-02",
      doi: "10.1000/" + author + "-" + i,
    }));
    return Response.json({ results });
  } });
  await f.run();
  const saved = await disk(f.ledger);
  assert.equal(saved.baselineComplete, true);
  for (let n = 1; n <= 15; n++) {
    assert.deepEqual(new Set(saved.baselines["scholar:openalex:A" + n].itemKeys),
      new Set(Array.from({ length: 10 }, (_, i) => "doi:10.1000/" + n + "-" + i)));
  }
  assert.equal(Object.keys(saved.items).length, 150);
});

test("R03: an all-provider outage records the attempt and keeps the last good feed, success and outbox", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({}, { status: 429 }) });
  const oldData = await readFile(f.primary);
  const old = await disk(f.ledger);
  old.items["doi:10.1000/pending"] = {
    baseline: false, sentAt: "", firstSeenAt: previous,
    article: { id: "p1", title: "Waiting", doi: "10.1000/pending",
      matches: [{ kind: "scholar", subscriptionId: "openalex:A1", label: "Person 1" }] },
  };
  old.pendingDigest = { digestId: "pending", itemKeys: ["doi:10.1000/pending"], createdAt: previous };
  await put(f.ledger, old);
  await assert.rejects(f.run());
  assert.ok(f.calls.length > 0);
  const recorded = await disk(f.ledger);
  assert.deepEqual(await readFile(f.primary), oldData);
  assert.equal(recorded.lastSuccessfulCheckAt, previous);
  assert.deepEqual(recorded.pendingDigest, old.pendingDigest);
  assert.equal(recorded.items["doi:10.1000/pending"].sentAt, "");
  assert.ok(Date.parse(recorded.lastAttemptAt) > Date.parse(previous));
  assert.notEqual(recorded.lastResult, "no-updates");
  assert.ok(recorded.lastError);
});

test("R03: worker stops before the provider when both copies are damaged", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await writeFile(f.ledger, "{");
  await writeFile(f.ledger + ".backup", "[");
  await assert.rejects(f.run());
  assert.equal(f.calls.length, 0);
  assert.equal(await readFile(f.ledger, "utf8"), "{");
  assert.equal(await readFile(f.ledger + ".backup", "utf8"), "[");
});

for (const [operation, method, originalTask, body] of [
  ["disable", "POST", "current"], ["disable", "POST", "disabled"],
  ["config", "PUT", "current", { recipient: "changed@example.invalid" }],
  ["credential", "DELETE", "current"],
  ["credential", "POST", "current", { secret: "fake-replacement" }],
]) {
  test("R04: " + method + " " + operation + " settings failure preserves the " + originalTask + " task and saved files", async (t) => {
    const f = await fixture(t);
    const request = await f.client();
    f.os.task = f.os.originalTask = originalTask;
    const paths = [f.settings, f.ledger, f.secret];
    const before = await Promise.all(paths.map((file) => readFile(file)));
    f.os.failSettings = true;
    const result = await request(operation, method, body);
    assert.equal(result.ok, false);
    assert.equal(f.os.failSettings, false, "test must reach the injected settings write failure");
    assert.equal(f.os.task, originalTask);
    assert.deepEqual(await Promise.all(paths.map((file) => readFile(file))), before);
  });
}

for (const condition of ["stale", "denied", "cancel"]) {
  test("R04: " + condition + " task cannot be silently removed", async (t) => {
    const f = await fixture(t);
    const request = await f.client();
    if (condition === "stale") f.os.task = "stale";
    else f.os[condition] = true;
    const before = f.os.task;
    const response = await request("disable");
    assert.equal(response.ok, false);
    assert.equal(f.os.task, before);
    assert.equal((await disk(f.settings)).reminders.enabled, true);
    if (condition === "cancel") assert.ok(f.os.commands.includes("unregister-windows-reminder.ps1"));
  });
}

test("R04: disabling an owned task twice is safe and does not clear credentials or the ledger", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const secret = await readFile(f.secret);
  const ledger = await readFile(f.ledger);
  for (let i = 0; i < 2; i++) {
    const result = await request("disable");
    assert.equal(result.status, 200);
    assert.equal((await result.json()).config.enabled, false);
    assert.equal(f.os.task, "missing");
    assert.deepEqual(await readFile(f.secret), secret);
    assert.deepEqual(await readFile(f.ledger), ledger);
  }
});

test("R05: intentional deletion is not undone by a matching old folder, even after restart", async (t) => {
  const f = await fixture(t);
  const older = join(f.sandbox, "previous", "data");
  await mkdir(older, { recursive: true });
  const sources = [];
  for (const path of [f.primary, f.settings, f.secret, f.ledger]) {
    const old = join(older, basename(path));
    await copyFile(path, old);
    sources.push([old, await readFile(old)]);
  }
  const backup = f.secret + ".backup";
  await put(backup, { version: 1, ciphertext: "OLDER_BACKUP_ONLY" });
  const before = await readFile(backup);
  const request = await f.client();
  assert.equal((await request("disable")).status, 200);
  const removed = await request("credential", "DELETE");
  assert.equal(removed.status, 200);
  assert.equal((await removed.json()).credentialConfigured, false);
  for (const status of [request, await f.restart()]) {
    const result = await status("status", "GET");
    assert.equal(result.status, 200);
    const value = await result.json();
    assert.equal(value.credentialConfigured, false);
    assert.equal(value.config.enabled, false);
    await assert.rejects(readFile(f.secret), { code: "ENOENT" });
    assert.deepEqual(await readFile(backup), before);
    for (const [file, bytes] of sources) assert.deepEqual(await readFile(file), bytes);
  }
});

test("R05: simulated Keychain refusal is not reported as a successful deletion", async (t) => {
  const f = await fixture(t, { platform: "darwin" });
  f.os.keychainDenied = true;
  await assert.rejects(f.utils.deleteReminderSecret(f.root, f.config));
  assert.equal(f.os.keychainDeletes, 1);
});

// A synthetic transport records only a destination and Message-ID. No host
// credential, subprocess or network transport is reachable from this copy.
const pendingKey = "doi:10.1000/unsent";
async function seedPending(f) {
  const state = await disk(f.ledger);
  state.baselineComplete = true;
  state.baselines["scholar:openalex:A1"] = { followedAt: previous, itemKeys: [], ready: true };
  state.items[pendingKey] = {
    firstSeenAt: previous, baseline: false, sentAt: "",
    article: {
      id: "W45", title: "Awaiting delivery", doi: "10.1000/unsent", publishedAt: "2025-05-01",
      authors: ["Person 1"], matches: [{ kind: "scholar", subscriptionId: "openalex:A1", label: "Person 1" }],
    },
  };
  await put(f.ledger, state);
  f.os.accept = true;
}

for (const change of ["disable", "recipient", "recovery", "unsubscribe", "run-now disable"]) {
  test("R04 delivery rechecks " + change + " during delayed provider lookup", async (t) => {
    const start = Promise.withResolvers(), gate = Promise.withResolvers();
    const f = await fixture(t, { provider: async () => {
      start.resolve();
      await gate.promise;
      return Response.json({ results: [] });
    } });
    await seedPending(f);
    const request = await f.client();
    const job = (change === "run-now disable" ? request("run-now") : f.run()).catch(e => e);
    let update;
    try {
      await Promise.race([start.promise, job.then(() => assert.fail("provider not reached"))]);
      if (change === "unsubscribe") {
        await f.api.patchLocalDataFile({ subscriptions: { scholar: [], journal: [], keyword: [] } });
      } else if (change === "recovery") {
        await put(join(f.root, "data", ".scheduler-update.json"), { phase: "prepared" });
      } else {
        update = change === "recipient" ? request("config", "PUT", { recipient: "three@example.invalid" }) : request("disable");
        const deadline = AbortSignal.timeout(4000);
        const response = await Promise.race([update, new Promise(resolve => deadline.addEventListener("abort", () => resolve(null)))]);
        assert.equal(response?.status, 200, "a lookup must not prevent the settings operation");
      }
    } finally {
      gate.resolve();
      await job;
      await update;
    }
    assert.deepEqual(f.os.deliveries, []);
    assert.equal((await disk(f.ledger)).items[pendingKey].sentAt, "");
  });
}

test("R04 delivery never starts during interrupted scheduler recovery", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await seedPending(f);
  await put(join(f.root, "data", ".scheduler-update.json"), { phase: "prepared" });
  const result = await f.run().catch(e => e);
  assert.deepEqual(f.os.deliveries, []);
  assert.equal(f.calls.length, 0);
  assert.ok(result.skipped || result instanceof Error);
});

test("R03 accepted delivery followed by a failed receipt requires confirmation, never a blind resend", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await seedPending(f);
  f.os.failReceipt = true;
  await assert.rejects(f.run());
  assert.equal(f.os.receipts.length, 1);
  const before = await disk(f.ledger);
  assert.deepEqual(before.pendingDigest.itemKeys, [pendingKey]);
  f.os.failReceipt = false;
  await f.rerun().catch(() => {});
  assert.equal(f.os.receipts.length, 1);
  const request = await f.restart();
  const status = await (await request("status", "GET")).json();
  assert.match(status.state.lastError, /核对|确认/);
  const digest = status.state.uncertainDigest;
  assert.equal(digest, before.pendingDigest.digestId);
  assert.equal((await request("delivery", "POST", { digest: "other", decision: "received" })).status, 409);
  assert.equal((await request("delivery", "POST", { digest, decision: "received" })).status, 200);
  await f.run();
  const saved = await disk(f.ledger);
  assert.equal(saved.pendingDigest, null);
  assert.ok(saved.items[pendingKey].sentAt);
  assert.equal(f.os.receipts.length, 1);
});

test("R03 user may retry one unresolved digest after verifying non-delivery", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await seedPending(f);
  f.os.failReceipt = true;
  await assert.rejects(f.run());
  f.os.failReceipt = false;
  const digest = (await disk(f.ledger)).pendingDigest.digestId;
  const request = await f.restart();
  assert.equal((await request("delivery", "POST", { digest, decision: "retry" })).status, 200);
  assert.equal((await request("delivery", "POST", { digest, decision: "retry" })).status, 409);
  assert.equal(f.os.deliveries.length, 1);
  await f.rerun();
  assert.deepEqual(f.os.receipts, Array(2).fill("<" + digest + "@anthropology-canteen.local>"));
  assert.ok((await disk(f.ledger)).items[pendingKey].sentAt);
});

test("R03 rejected transport retains a retryable digest and sends it once after recovery", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await seedPending(f);
  f.os.rejected = true;
  await assert.rejects(f.run());
  const before = await disk(f.ledger);
  assert.equal(before.lastResult, "send-failed");
  assert.equal(before.items[pendingKey].sentAt, "");
  assert.deepEqual(before.pendingDigest.itemKeys, [pendingKey]);
  f.os.rejected = false;
  await f.rerun();
  await f.run();
  assert.deepEqual(f.os.receipts, [f.os.deliveries[0].id]);
  assert.equal(f.os.deliveries.length, 2);
  assert.equal((await disk(f.ledger)).pendingDigest, null);
});

test("R03 unreadable credentials persist a failed attempt without losing the outbox", async (t) => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  await seedPending(f);
  await put(f.secret, { version: 9, ciphertext: "NOT_READABLE" });
  await assert.rejects(f.run());
  const failed = await disk(f.ledger);
  assert.match(failed.lastResult, /failed/);
  assert.ok(failed.lastError);
  assert.equal(failed.items[pendingKey].sentAt, "");
  assert.equal(f.os.deliveries.length, 0);
  await put(f.secret, { version: 1, ciphertext: "TEST_ONLY" });
  await f.rerun();
  assert.equal(f.os.receipts.length, 1);
});

test("R04 failed task restoration remains observable after restart and blocks more mutations", async (t) => {
  const f = await fixture(t);
  f.os.failRestore = f.os.failSettings = true;
  const request = await f.client();
  const response = await request("disable");
  assert.equal(response.ok, false);
  assert.match((await response.json()).message, /恢复未完成/);
  const journal = join(f.root, "data", ".scheduler-update.json");
  const bytes = await readFile(journal);
  const restart = await f.restart();
  assert.equal((await (await restart("status", "GET")).json()).scheduler.status, "recovery-required");
  assert.equal((await restart("disable")).status, 409);
  assert.deepEqual(await readFile(journal), bytes);
});

test("R05 public configuration cannot change the installation or point at another credential", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const result = await request("config", "PUT", {
    installationId: "unrelated-installation", credentialRef: "other", configuredAt: "other",
    recipient: "changed@example.invalid",
  });
  assert.equal(result.status, 200);
  const next = (await disk(f.settings)).reminders;
  for (const key of ["installationId", "credentialRef", "configuredAt"]) assert.equal(next[key], f.config[key]);
  assert.equal(next.recipient, "changed@example.invalid");
  assert.equal(next.enabled, false);
  assert.equal(next.testedConfigHash, "");
});

for (const condition of ["wrong folder", "bootout denied", "still loaded", "settings failure", "disabled", "success"]) {
  test("R04 simulated LaunchAgent removal verifies " + condition, async (t) => {
    const f = await fixture(t, { platform: "darwin" });
    const label = "org.anthropology-canteen.reminder." + f.config.installationId.slice(0, 24);
    const dir = join(f.root, "Library", "LaunchAgents");
    await mkdir(dir, { recursive: true });
    const plist = join(dir, label + ".plist");
    const bytes = "<plist><dict><key>RunAtLoad</key><true/></dict></plist>";
    await writeFile(plist, bytes);
    Object.assign(f.os, {
      label, loaded: condition !== "disabled", disabled: condition === "disabled",
      wrongRoot: condition === "wrong folder", bootoutDenied: condition === "bootout denied",
      keepLoaded: condition === "still loaded", failSettings: condition === "settings failure",
    });
    const request = await f.client();
    const result = await request("disable");
    if (["disabled", "success"].includes(condition)) {
      assert.equal(result.status, 200);
      assert.equal(f.os.loaded, false);
      assert.equal(f.os.macCalls.includes("bootout"), condition === "success");
      assert.ok(f.os.macCalls.includes("print"));
      await assert.rejects(readFile(plist), { code: "ENOENT" });
    } else {
      assert.equal(result.ok, false);
      if (f.os.wrongRoot) assert.ok(!f.os.macCalls.includes("bootout"));
      assert.equal(await readFile(plist, "utf8"), bytes);
      assert.equal(f.os.loaded, true);
      assert.equal((await disk(f.settings)).reminders.enabled, true);
    }
  });
}

for (const outcome of ["missing", "configured", "denied"]) {
  test("R05 Keychain deletion must confirm " + outcome, async (t) => {
    const f = await fixture(t, { platform: "darwin" });
    f.os.keychainStatus = outcome;
    const operation = f.utils.deleteReminderSecret(f.root, f.config);
    if (outcome === "missing") await operation;
    else await assert.rejects(operation);
    assert.equal(f.os.keychainReads, 1);
  });
}

for (const method of ["DELETE", "POST"]) {
  test("R05 commit journal failure after credential " + method + " keeps disabled files and recovery material", async (t) => {
    const f = await fixture(t);
    f.os.failCommit = true;
    const request = await f.client();
    const result = await request("credential", method, method === "POST" ? { secret: "fake-replacement" } : undefined);
    assert.equal(result.ok, false);
    assert.match((await result.json()).message, /恢复未完成/);
    assert.equal((await disk(f.settings)).reminders.enabled, false);
    assert.equal(f.os.task, "missing");
    if (method === "POST") assert.equal((await disk(f.secret)).ciphertext, "NEW_TEST_ONLY");
    else await assert.rejects(readFile(f.secret), { code: "ENOENT" });
    const restart = await f.restart();
    assert.equal((await (await restart("status", "GET")).json()).scheduler.status, "recovery-required");
    assert.equal((await restart("disable")).status, 409);
  });
}

test("R04 checked Windows helper restricts removal to the exact owner, task path and snapshot", async () => {
  const script = await readFile(new URL("../../tools/unregister-windows-reminder.ps1", import.meta.url), "utf8");
  for (const token of ["Get-ReminderExactTask", "Assert-ReminderPreviousTask", "Get-ReminderTaskInspection",
    "Assert-ReminderTaskArguments", "Export-ScheduledTask", "TransactionPath", "FileMode]::CreateNew", "-TaskPath '\\'"]) {
    assert.ok(script.includes(token), token);
  }
  assert.ok(script.indexOf("Export-ScheduledTask") < script.indexOf("Unregister-ScheduledTask"));
});

for (const condition of ["disabled", "stale", "missing", "denied"]) {
  test("R04 scheduled worker checks real ownership before sending when task is " + condition, async (t) => {
    const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
    await seedPending(f);
    if (condition === "denied") f.os.denied = true;
    else f.os.task = condition;
    const result = await f.run().catch(error => error);
    assert.ok(result.skipped || result instanceof Error);
    assert.deepEqual(f.os.deliveries, []);
    assert.equal((await disk(f.ledger)).items[pendingKey].sentAt, "");
    assert.ok(f.os.commands.includes("inspect-windows-reminder.ps1"));
  });
}

test("R04 second Windows inspection catches a vanished or retained task after removal", async (t) => {
  const f = await fixture(t);
  f.os.keepTask = true;
  const request = await f.client();
  const result = await request("disable");
  assert.equal(result.ok, false);
  assert.equal(f.os.task, "current");
  assert.equal((await disk(f.settings)).reminders.enabled, true);
  assert.ok(f.os.commands.filter(v => v === "inspect-windows-reminder.ps1").length >= 2);
});

test("R04 external edit after snapshot is not rolled back over the user's change", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  f.os.externalEdit = true;
  const result = await request("disable");
  assert.equal(result.ok, false);
  assert.equal(f.os.task, "disabled");
  assert.equal((await disk(f.settings)).reminders.enabled, true);
  assert.ok(!f.os.commands.includes("register-windows-reminder.ps1"));
});

// Only the last-page grace interval is shortened in this copied module.
// HTTP, EventSource sockets, reminder processing and close events remain real.
for (const phase of ["during lookup", "before lookup", "reopened"]) {
  test("E idle shutdown after last browser session " + phase, async (t) => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const start = Promise.withResolvers(), gate = Promise.withResolvers();
    const f = await fixture(t, { fastIdle: true, provider: async () => {
      start.resolve();
      await gate.promise;
      return Response.json({ results: [] });
    } });
    const server = f.api.createAnthropologyServer({ autoClose: true });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const session = async () => {
      const page = await rawFetch(origin + "/api/browser-session");
      assert.equal(page.status, 200);
      const reader = page.body.getReader();
      await reader.read();
      return () => reader.cancel();
    };
    const { sessionToken } = await (await rawFetch(origin + "/api/runtime-status")).json();
    const closePage = await session();
    let closeReopened;
    try {
      if (phase === "before lookup") {
        await closePage();
        await pause(50);
      }
      const job = rawFetch(origin + "/api/reminders/run-now", {
        method: "POST", headers: { "x-anthropology-canteen-session": sessionToken },
      });
      try {
        await Promise.race([start.promise, job.then(() => assert.fail("Provider not reached"))]);
        if (phase !== "before lookup") await closePage();
        await pause(650);
        assert.ok(server.listening, "must stay open during the check");
      } finally {
        gate.resolve();
        const response = await job;
        await response.text();
        assert.ok(response.ok);
      }
      if (phase === "reopened") {
        closeReopened = await session();
        await pause(650);
        assert.ok(server.listening, "new page cancels scheduled shutdown");
        await closeReopened();
      }
      for (let i = 0; i < 35 && server.listening; i++) await pause(50);
      assert.ok(!server.listening, "service must close when the last job and session finish");
    } finally {
      gate.resolve();
      server.closeAllConnections();
      server.close();
    }
  });
}

for (const sibling of [false, true]) {
  test("E macOS settings with a complete ledger avoid redundant Windows secret scans, sibling=" + sibling, async t => {
    const f = await fixture(t, { platform: "darwin" });
    if (sibling) {
      const folder = join(f.sandbox, "older", "data");
      await mkdir(folder, { recursive: true });
      await copyFile(f.settings, join(folder, basename(f.settings)));
      await copyFile(f.primary, join(folder, basename(f.primary)));
    }
    let scans = 0;
    const scan = async () => { scans++; return { candidates: [] }; };
    for (let i = 0; i < 5; i++) await f.api.readLocalDataFile({ scan });
    assert.equal(scans, 0);
    assert.equal(f.os.keychainReads, 0);
    assert.equal((await disk(f.settings)).reminders.enabled, true);
  });
}

test("E repeated provider queries read settings without reparsing an already opened library", async t => {
  const f = await fixture(t, { provider: () => Response.json({ results: [] }) });
  const request = await f.client(f.api, "/api/");
  assert.ok((await request("local-data", "GET")).ok);
  f.os.reads.length = 0;
  for (let i = 0; i < 3; i++) {
    const result = await request("feed", "POST", { subscriptions: { scholar: scholars(1), journal: [], keyword: [] } });
    assert.equal(result.status, 200);
  }
  assert.ok(f.os.reads.filter(file => file === f.settings).length >= 3);
  assert.equal(f.os.reads.filter(file => file === f.primary).length, 0);
});

for (const mode of ["accepted-disconnect", "accepted-timeout", "verify-failed", "explicit-rejection"]) {
  test("R03 SMTP confirmation " + mode + " survives restart without a duplicate", async t => {
    let fault = true, attempts = 0;
    const accepted = [];
    // Run the actual mail wrapper. Only the injected transport exists in this
    // extracted copy. There are no SMTP connections, credentials or real tasks.
    const mailTransport = {
      async verify() {
        if (fault && mode === "verify-failed") throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" });
      },
      async sendMail(message) {
        attempts++;
        if (fault && mode === "explicit-rejection") {
          throw Object.assign(new Error("Rejected"), { code: "EMESSAGE", responseCode: 550, command: "DATA" });
        }
        accepted.push(message.headers["Message-ID"]);
        if (fault) throw Object.assign(new Error("lost confirmation"), {
          code: mode === "accepted-timeout" ? "ETIMEDOUT" : "ECONNECTION", command: "CONN",
        });
        return { accepted: [message.to] };
      },
      close() {},
    };
    const f = await fixture(t, { provider: () => Response.json({ results: [] }), mailTransport });
    await seedPending(f);
    await assert.rejects(f.run());
    const saved = await disk(f.ledger);
    assert.deepEqual(saved.pendingDigest.itemKeys, [pendingKey]);
    const digest = saved.pendingDigest.digestId;
    const uncertain = mode.startsWith("accepted-");
    assert.equal(accepted.length, uncertain ? 1 : 0);
    fault = false;
    await f.rerun();
    assert.deepEqual(accepted, ["<" + digest + "@anthropology-canteen.local>"]);
    if (uncertain) {
      assert.equal(saved.lastResult, "sending");
      const request = await f.restart();
      const status = await (await request("status", "GET")).json();
      assert.equal(status.state.uncertainDigest, digest);
      assert.equal((await request("delivery", "POST", { digest, decision: "received" })).status, 200);
    } else assert.equal(saved.lastResult, "send-failed");
    await f.run();
    assert.equal(attempts, mode === "explicit-rejection" ? 2 : 1);
    assert.ok((await disk(f.ledger)).items[pendingKey].sentAt);
  });
}
