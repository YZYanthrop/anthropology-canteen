import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { withDirectoryLock } from "../../reminder-utils.mjs";

const when = "2025-10-25T12:00:00.000Z";
const state = { saved: false, ignored: false, read: false };
const journal = (issn) => ({ label: "Shared title", issn, followedAt: when });
const article = (id) => ({
  id, title: id, publishedAt: "2026-05-01",
  matches: [{ kind: "journal", label: "Shared title", subscriptionId: "1111-1111" }],
});

function profile(id) {
  return {
    candidate: { label: id, subscriptionId: "openalex:" + id, openAlexIds: [id], followedAt: when },
    works: [{ id: "work-" + id, title: "Paper " + id }], updatedAt: when, complete: true,
  };
}

// Each process runs its own session and server. They share only the files.
// Wait for both reads before racing the writes, so this never relies on delays.
async function startProcess(root, code) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
    cwd: root, windowsHide: true, stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const done = once(child, "exit");
  const ready = Promise.race([
    once(child, "message").then(([message]) => message),
    done.then(([status]) => { throw new Error("Fixture exited before ready: " + status); }),
  ]);
  return { child, done, ready };
}

async function pair(t, initial = {}) {
  const parent = await mkdtemp(join(tmpdir(), "canteen-pair-"));
  const root = join(parent, "current");
  const file = join(root, "data", "anthropology-canteen-data.json");
  const jobs = [];
  t.after(async () => {
    for (const { child } of jobs) if (child.connected) child.disconnect();
    await Promise.allSettled(jobs.map((job) => job.done));
    await rm(parent, { recursive: true, force: true });
  });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "dist", "server"), { recursive: true });
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  await writeFile(join(root, "dist", "server", "index.js"),
    'export default { fetch() { throw new Error("Local data handlers only"); } };');
  for (const fileName of ["portable-server.mjs", "reminder-utils.mjs", "reminder-scheduler.mjs"]) {
    await copyFile(new URL("../../" + fileName, import.meta.url), join(root, fileName));
  }
  await writeFile(file, JSON.stringify({
    version: 8, revision: 10, savedAt: when,
    subscriptions: { scholar: [], journal: [journal("1111-1111")], keyword: [] },
    states: {}, articleArchive: {}, translations: {}, feed: null, scholarProfiles: {}, ...initial,
  }));
  const serverCode = `
    import { createAnthropologyServer } from "./portable-server.mjs";
    const server = createAnthropologyServer();
    process.once("disconnect", () => server.close());
    server.listen(0, "127.0.0.1", () => process.send(server.address().port));
  `;
  for (let i = 0; i < 2; i++) jobs.push(await startProcess(root, serverCode));
  const ports = await Promise.all(jobs.map((job) => job.ready));
  assert.notEqual(ports[0], ports[1]);
  const clients = await Promise.all(ports.map(async (port) => {
    const url = "http://127.0.0.1:" + port;
    const runtime = await fetch(url + "/api/runtime-status").then((r) => r.json());
    const headers = { "content-type": "application/json", "x-anthropology-canteen-session": runtime.sessionToken };
    const endpoint = url + "/api/local-data";
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 200);
    const snapshot = await response.json();
    assert.equal(snapshot.revision, 10);
    return async (patch, compatibility = false) => {
      const base = { revision: snapshot.revision };
      for (const key of Object.keys(patch)) base[key] = snapshot[key];
      const result = await fetch(endpoint, {
        headers, method: "PATCH", body: JSON.stringify(compatibility ? { patch } : { base, patch }),
      });
      const body = await result.json();
      return { status: result.status, body };
    };
  }));
  const disk = async () => JSON.parse(await readFile(file, "utf8"));
  return { left: clients[0], right: clients[1], disk };
}

async function bothSaved(left, right, disk) {
  const results = await Promise.all([left, right]);
  assert.deepEqual(results.map((r) => r.status), [200, 200]);
  assert.deepEqual(results.map((r) => r.body.revision).sort((a, b) => a - b), [11, 12]);
  const final = await disk();
  assert.equal(final.revision, 12);
  return final;
}

test("D04 two processes keep independent legacy PATCH fields without a base", async (t) => {
  const { left, right, disk } = await pair(t);
  const final = await bothSaved(
    left({ states: { p1: { ...state, read: true } } }, true),
    right({ translations: { p2: "译文" } }, true), disk,
  );
  assert.equal(final.states.p1.read, true);
  assert.equal(final.translations.p2, "译文");
});

test("D04 two processes keep both state changes and their archived articles", async (t) => {
  const { left, right, disk } = await pair(t);
  const final = await bothSaved(
    left({ states: { p1: { ...state, saved: true } }, articleArchive: { p1: article("p1") } }),
    right({ states: { p2: { ...state, ignored: true } }, articleArchive: { p2: article("p2") } }), disk,
  );
  assert.deepEqual(Object.keys(final.states).sort(), ["p1", "p2"]);
  assert.equal(final.states.p1.saved, true);
  assert.equal(final.states.p2.ignored, true);
  assert.equal(final.articleArchive.p1.title, "p1");
  assert.equal(final.articleArchive.p2.title, "p2");
});

test("D04 same article, different flags merge even if neither snapshot had that record", async (t) => {
  const { left, right, disk } = await pair(t);
  const final = await bothSaved(
    left({ states: { p: { ...state, saved: true } }, articleArchive: { p: article("p") } }),
    right({ states: { p: { ...state, read: true } }, articleArchive: {} }), disk,
  );
  assert.deepEqual(final.states.p, { ...state, saved: true, read: true });
  assert.equal(final.articleArchive.p.title, "p");
});

test("D04 explicit unsave survives a stale read action, including snapshot removal", async (t) => {
  const { left, right, disk } = await pair(t, {
    states: { p: { ...state, saved: true } }, articleArchive: { p: article("p") },
  });
  assert.equal((await left({ states: { p: state }, articleArchive: {} })).status, 200);
  assert.equal((await right({ states: { p: { ...state, read: true, saved: true } } })).status, 200);
  const final = await disk();
  assert.deepEqual(final.states.p, { ...state, read: true });
  assert.deepEqual(final.articleArchive, {});
});

test("D04 a concurrent addition never resurrects a removed ISSN with the same title", async (t) => {
  const { left, right, disk } = await pair(t);
  const subs = (ids) => ({ scholar: [], keyword: [], journal: ids.map(journal) });
  const final = await bothSaved(
    left({ subscriptions: subs([]) }),
    right({ subscriptions: subs(["1111-1111", "2222-2222"]) }), disk,
  );
  assert.deepEqual(final.subscriptions, subs(["2222-2222"]));
});

test("D04 independent translations and scholar profiles from both snapshots survive", async (t) => {
  const { left, right, disk } = await pair(t);
  const final = await bothSaved(
    left({ translations: { p1: "一" }, scholarProfiles: { A1: profile("A1") } }),
    right({ translations: { p2: "二" }, scholarProfiles: { A2: profile("A2") } }), disk,
  );
  assert.deepEqual(final.translations, { p1: "一", p2: "二" });
  assert.equal(final.scholarProfiles.A1.works[0].id, "work-A1");
  assert.equal(final.scholarProfiles.A2.works[0].id, "work-A2");
});

test("D04 conflicting edits return 409 without applying unrelated parts of a rejected write", async (t) => {
  const { left, right, disk } = await pair(t, { translations: { p: "草稿" } });
  assert.equal((await left({ translations: { p: "甲" } })).status, 200);
  const before = await disk();
  const result = await right({ translations: { p: "乙" }, states: { q: { ...state, read: true } } });
  assert.equal(result.status, 409);
  assert.ok(result.body.message);
  assert.deepEqual(await disk(), before);
});

test("D04 a delayed heartbeat never evicts a live process but an abandoned lock can recover", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "canteen-owner-"));
  const lock = join(parent, "writer.lock");
  const utility = new URL("../../reminder-utils.mjs", import.meta.url);
  const job = await startProcess(parent, `
    import { withDirectoryLock } from ${JSON.stringify(utility.href)};
    await withDirectoryLock("writer.lock", async () => {
      process.send("locked");
      await new Promise(() => process.once("disconnect", () => process.exit(23)));
    });
  `);
  t.after(async () => {
    if (job.child.connected) job.child.disconnect();
    await job.done;
    await rm(parent, { recursive: true, force: true });
  });
  assert.equal(await job.ready, "locked");
  const owner = join(lock, "owner");
  const identity = await readFile(owner, "utf8");
  const old = new Date(Date.now() - 11 * 60 * 1000);
  await utimes(lock, old, old);
  let entered = false;
  await assert.rejects(withDirectoryLock(lock, async () => { entered = true; }, 200));
  assert.equal(entered, false);
  assert.equal(await readFile(owner, "utf8"), identity);
  job.child.disconnect();
  assert.deepEqual(await job.done, [23, null]);
  await utimes(lock, old, old);
  await withDirectoryLock(lock, async () => {
    assert.notEqual(await readFile(owner, "utf8"), identity);
  }, 1500);
  await assert.rejects(readFile(owner), { code: "ENOENT" });
});
