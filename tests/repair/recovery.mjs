import assert from "node:assert/strict";
import fs, { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { importPortableData } from "../../packaging/shared/import-data.mjs";

const dataName = "anthropology-canteen-data.json";
const journalName = ".migration-recovery.json";
const utf8 = (path) => readFile(path, "utf8");
const missing = (path) => assert.rejects(readFile(path), { code: "ENOENT" });
const savedAt = "2026-01-03T00:00:00.000Z";

function sample(id = "one", revision = 7) {
  return {
    version: 8, revision, savedAt,
    subscriptions: {
      scholar: [{ label: id, subscriptionId: "openalex:A123", openAlexIds: ["A123"], followedAt: savedAt }],
      journal: [], keyword: [],
    },
    states: { [id]: { saved: true, ignored: false, read: true } },
    articleArchive: {
      [id]: { id, title: id, publishedAt: "2025-03-04", matches: [{ kind: "scholar", label: id, subscriptionId: "openalex:A123" }] },
    },
    translations: { [id]: "保留译文" },
    scholarProfiles: {}, feed: null,
  };
}

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), "canteen-recovery-"));
  const root = join(parent, "current");
  const data = join(root, "data");
  const file = join(data, dataName);
  const backup = file + ".backup";
  let server;
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await rm(parent, { recursive: true, force: true });
  });
  await mkdir(data, { recursive: true });
  await mkdir(join(root, "dist", "server"), { recursive: true });
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  // Only the HTML renderer is replaced. All local HTTP handlers, migration,
  // validation, file locks and persistence run on the product modules.
  await writeFile(join(root, "dist", "server", "index.js"), `
    export default { fetch(request) {
      if (new URL(request.url).pathname !== "/") throw new Error("Unexpected fixture route");
      return new Response("<html>合成首页</html>", { headers: { "content-type": "text/html" } });
    } };
  `);
  for (const name of ["portable-server.mjs", "reminder-utils.mjs", "reminder-scheduler.mjs"]) {
    await copyFile(new URL("../../" + name, import.meta.url), join(root, name));
  }
  const url = pathToFileURL(join(root, "portable-server.mjs"));
  const app = await import(url.href);
  const reload = () => import(url.href + "?restart");
  async function client() {
    server = app.createAnthropologyServer();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const base = "http://127.0.0.1:" + server.address().port;
    const runtime = await fetch(base + "/api/runtime-status").then((r) => r.json());
    return (method = "GET", body, path = "/api/local-data") => fetch(base + path, {
      method,
      headers: { "content-type": "application/json", "x-anthropology-canteen-session": runtime.sessionToken },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function sibling(id = "old") {
    const source = join(parent, id, "data");
    await mkdir(source, { recursive: true });
    await writeFile(join(source, dataName), JSON.stringify(sample(id)));
    return source;
  }
  return { app, root, data, file, backup, reload, client, sibling };
}

for (const withSibling of [false, true]) {
  test(`D06 missing primary protects the sole backup (sibling=${withSibling})`, async (t) => {
    const f = await fixture(t);
    if (withSibling) await f.sibling();
    const bytes = JSON.stringify(sample());
    await writeFile(f.backup, bytes);
    const request = await f.client();
    const read = await request();
    if (read.status === 409) {
      assert.match((await read.json()).message, /恢复|备份/);
      assert.equal((await request("PATCH", { patch: { states: {} } })).status, 409);
      await missing(f.file);
    } else {
      assert.equal(read.status, 200);
      assert.equal((await read.json()).subscriptions.scholar[0]?.label, "One");
      assert.equal(await utf8(f.backup), bytes);
      await f.app.patchLocalDataFile({ states: { ...sample().states, extra: { read: true } } });
      const again = await (await f.reload()).readLocalDataFile();
      assert.equal(again.subscriptions.scholar[0]?.followedAt, savedAt);
      assert.equal(again.articleArchive.one.title, "one");
      assert.equal(again.translations.one, "保留译文");
      assert.equal(again.states.extra.read, true);
      assert.equal(JSON.parse(await utf8(f.backup)).states.one.saved, true);
      return;
    }
    assert.equal(await utf8(f.backup), bytes);
  });
}

for (const damaged of ['{"version":8,', "[]", '{"version":8,"states":{}}']) {
  test("D06 recovery never rotates damaged primary into the only backup: " + damaged, async (t) => {
    const f = await fixture(t);
    const good = JSON.stringify(sample());
    await writeFile(f.backup, good);
    await writeFile(f.file, damaged);
    const request = await f.client();
    const read = await request();
    if (read.status === 409) {
      assert.match((await read.json()).message, /恢复|备份|资料/);
      assert.equal(await utf8(f.file), damaged);
      assert.equal((await request("PATCH", { patch: { feed: null } })).status, 409);
    } else {
      assert.equal(read.status, 200);
      assert.deepEqual((await read.json()).states, sample().states);
      assert.equal(JSON.parse(await utf8(f.file)).revision, 7);
    }
    assert.equal(await utf8(f.backup), good);
  });
}

for (const [label, primary, backup] of [
  ["unsupported future primary", JSON.stringify({ ...sample(), version: 9 }), JSON.stringify(sample("older"))],
  ["two broken copies", "{", "[]"],
  ["missing primary and unreadable backup", undefined, "{broken"],
]) {
  test("D06 refuses read and write without erasing " + label, async (t) => {
    const f = await fixture(t);
    if (primary !== undefined) await writeFile(f.file, primary);
    await writeFile(f.backup, backup);
    await assert.rejects(f.app.readLocalDataFile());
    await assert.rejects(f.app.patchLocalDataFile({ states: {} }));
    if (primary === undefined) await missing(f.file);
    else assert.equal(await utf8(f.file), primary);
    assert.equal(await utf8(f.backup), backup);
  });
}

test("D06 valid primary remains authoritative and backup creation failure aborts save", async (t) => {
  const f = await fixture(t);
  const current = JSON.stringify(sample("current", 99));
  await writeFile(f.file, current);
  await writeFile(f.backup, JSON.stringify(sample("stale", 22)));
  assert.equal((await f.app.readLocalDataFile()).revision, 99);
  await rm(f.backup);
  await mkdir(f.backup);
  await assert.rejects(f.app.patchLocalDataFile({ states: {} }));
  assert.equal(await utf8(f.file), current);
});

for (const stage of ["sync", "close", "rename"]) {
  test("D06 normal save " + stage + " failure preserves original and removes only its temporary", async (t) => {
    const f = await fixture(t);
    const bytes = JSON.stringify(sample());
    const other = f.file + ".tmp-other";
    await writeFile(f.file, bytes);
    await writeFile(other, "unrelated");
    const original = { open: fs.open, rename: fs.rename };
    let fired = false;
    function fail() {
      fired = true;
      throw Object.assign(new Error("synthetic write failure"), { code: "EIO" });
    }
    if (stage === "rename") {
      t.mock.method(fs, "rename", async (from, to) => {
        if (to === f.file) fail();
        return original.rename(from, to);
      });
    } else {
      t.mock.method(fs, "open", async (path, ...args) => {
        const handle = await original.open(path, ...args);
        if (typeof path === "string" && dirname(path) === f.data && basename(path).startsWith(dataName + ".tmp-")) {
          const close = handle.close.bind(handle);
          if (stage === "sync") handle.sync = fail;
          else handle.close = async () => { await close(); fail(); };
        }
        return handle;
      });
    }
    syncBuiltinESMExports();
    try {
      await assert.rejects(f.app.patchLocalDataFile({ states: {} }));
      assert.equal(fired, true);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(await utf8(f.file), bytes);
    assert.equal(await utf8(other), "unrelated");
    assert.deepEqual((await readdir(f.data)).filter((n) => n.startsWith(dataName + ".tmp-")), [basename(other)]);
    assert.equal((await (await f.reload()).readLocalDataFile()).articleArchive.one.title, "one");
  });
}

test("D07 stale PUT cannot lower the revision or replace existing research data", async (t) => {
  const f = await fixture(t);
  const bytes = JSON.stringify(sample("current", 99));
  await writeFile(f.file, bytes);
  const request = await f.client();
  const stale = { ...f.app.emptyLocalData(), revision: 1 };
  assert.equal((await request("PUT", stale)).status, 409);
  assert.equal(await utf8(f.file), bytes);
  assert.equal((await (await request()).json()).revision, 99);
});

test("D07 unsupported PUT cannot replace fresh blank data", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const blank = await (await request()).json();
  const before = await utf8(f.file);
  for (const invalid of [{ ...blank, version: 9 }, { ...blank, subscriptions: [] }]) {
    const response = await request("PUT", invalid);
    assert.ok(response.status >= 400 && response.status < 500, String(response.status));
    assert.equal(await utf8(f.file), before);
  }
});

test("D07 two initial imports from the same blank snapshot must not both replace the file", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const blank = await (await request()).json();
  const names = ["left", "right"];
  const results = await Promise.all(names.map((name) => request("PUT", sample(name, blank.revision))));
  assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
  const winner = names[results.findIndex((res) => res.ok)];
  const final = await (await f.reload()).readLocalDataFile();
  assert.equal(final.revision, blank.revision + 1);
  assert.equal(final.subscriptions.scholar[0].label, winner[0].toUpperCase() + winner.slice(1));
  assert.equal(final.articleArchive[winner].title, winner);
});

test("D08 removing the last journal stays empty after a restart even with an older sibling", async (t) => {
  const f = await fixture(t);
  const initial = f.app.emptyLocalData();
  initial.subscriptions.journal.push({ label: "Last", issn: "0001-0001", followedAt: savedAt });
  await writeFile(f.file, JSON.stringify(initial));
  const source = await f.sibling();
  const cleared = await f.app.patchLocalDataFile({ subscriptions: f.app.emptyLocalData().subscriptions });
  assert.deepEqual(cleared.subscriptions, f.app.emptyLocalData().subscriptions);
  const bytes = await utf8(f.file);
  const again = await (await f.reload()).readLocalDataFile();
  assert.deepEqual(again.subscriptions, cleared.subscriptions);
  assert.equal(await utf8(f.file), bytes);
  assert.equal(await utf8(join(source, dataName)), JSON.stringify(sample("old")));
});

test("D08 fresh installation can still discover a late valid sibling", async (t) => {
  const f = await fixture(t);
  const blank = await f.app.readLocalDataFile();
  assert.equal(blank.revision, 0);
  await f.sibling();
  const imported = await (await f.reload()).readLocalDataFile();
  assert.equal(imported.subscriptions.scholar[0].label, "Old");
  assert.equal(imported.translations.old, "保留译文");
});

for (const multiple of [false, true]) {
  test(`D08 auto migration stops on unresolved source journal (multiple=${multiple})`, async (t) => {
    const f = await fixture(t);
    const source = await f.sibling();
    if (multiple) await f.sibling("second");
    const log = '{"phase":"prepared"}';
    await writeFile(join(source, journalName), log);
    const request = await f.client();
    const response = await request();
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /恢复|旧版|迁移/);
    await missing(f.file);
    assert.equal(await utf8(join(source, dataName)), JSON.stringify(sample("old")));
    assert.equal(await utf8(join(source, journalName)), log);
  });
}

for (const fault of ["prepared", "recovery-required", "invalid settings", "live source", "source changes"]) {
  test("D08 manual import never installs an unverified source: " + fault, async (t) => {
    const f = await fixture(t);
    const source = await f.sibling();
    const original = JSON.stringify(sample("keep"));
    await writeFile(f.file, original);
    if (fault === "invalid settings") {
      await writeFile(join(source, "anthropology-canteen-settings.json"), '{"version":3,"reminders":[]}');
    } else if (fault === "live source") {
      await writeFile(join(source, "anthropology-canteen-server.pid"), String(process.pid));
    } else if (fault !== "source changes") {
      await writeFile(join(source, journalName), JSON.stringify({ phase: fault }));
    }
    let changed = false;
    const transactionOptions = {
      async checkpoint(stage) {
        if (fault === "source changes" && !changed && stage === "write") {
          changed = true;
          await writeFile(join(source, dataName), JSON.stringify(sample("new", 8)));
        }
      },
    };
    await assert.rejects(importPortableData({ source, targetRoot: f.root, transactionOptions }));
    assert.equal(await utf8(f.file), original);
    assert.equal(changed, fault === "source changes");
    assert.equal(await utf8(join(source, dataName)), JSON.stringify(changed ? sample("new", 8) : sample("old")));
    await missing(join(f.data, "anthropology-canteen-settings.json"));
  });
}

test("D08 unresolved target serves readable HTML but keeps local state locked through HTTP", async (t) => {
  const f = await fixture(t);
  const bytes = JSON.stringify(sample());
  const log = '{"phase":"prepared"}';
  await writeFile(f.file, bytes);
  await writeFile(join(f.data, journalName), log);
  const request = await f.client();
  const blocked = await request();
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).message, /恢复/);
  assert.equal((await request("PATCH", { patch: { states: {} } })).status, 409);
  const home = await request("GET", undefined, "/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /text\/html/);
  assert.match(await home.text(), /合成首页|恢复/);
  assert.equal(await utf8(f.file), bytes);
  assert.equal(await utf8(join(f.data, journalName)), log);
});

for (const fault of ["source lock", "target lock", "new companion", "target pid", "only backup"]) {
  test("D08 manual import rechecks " + fault + " before replacement", async (t) => {
    const f = await fixture(t);
    const source = await f.sibling();
    const original = JSON.stringify(sample("keep"));
    await writeFile(fault === "only backup" ? f.backup : f.file, original);
    if (fault.endsWith("lock")) {
      const lock = join(fault === "source lock" ? source : f.data, ".anthropology-canteen-reminder.lock");
      await mkdir(lock);
      await writeFile(join(lock, "owner"), process.pid + ":synthetic");
    }
    let reached = false;
    const transactionOptions = {
      async checkpoint(stage) {
        if (stage !== "replace") return;
        reached = true;
        if (fault === "new companion") {
          await writeFile(join(source, "anthropology-canteen-settings.json"), '{"version":3}');
        }
        if (fault === "target pid") {
          await writeFile(join(f.data, "anthropology-canteen-server.pid"), String(process.pid));
        }
      },
    };
    await assert.rejects(importPortableData({ source, targetRoot: f.root, transactionOptions }));
    if (["new companion", "target pid"].includes(fault)) assert.ok(reached);
    if (fault === "only backup") await missing(f.file);
    assert.equal(await utf8(fault === "only backup" ? f.backup : f.file), original);
    assert.equal(await utf8(join(source, dataName)), JSON.stringify(sample("old")));
  });
}

for (const where of ["source", "target"]) {
  test("D08 import rejects pending scheduler recovery at " + where, async (t) => {
    const f = await fixture(t);
    const source = await f.sibling();
    const journal = join(where === "source" ? source : f.data, ".scheduler-update.json");
    await writeFile(journal, '{"phase":"pending"}');
    await assert.rejects(importPortableData({ source, targetRoot: f.root }));
    await missing(f.file);
    assert.equal(await utf8(journal), '{"phase":"pending"}');
  });
}

test("D08 import makes backup and primary refer to the same installation", async (t) => {
  const f = await fixture(t);
  const source = await f.sibling();
  const previous = JSON.stringify(sample("discarded", 81));
  await writeFile(f.backup, previous);
  await writeFile(f.file, JSON.stringify(sample("keep", 82)));
  const result = await importPortableData({ source, targetRoot: f.root });
  assert.equal(await utf8(f.backup), await utf8(join(source, dataName)));
  assert.ok((await Promise.all(result.backups.map(utf8))).includes(previous));
  await f.app.patchLocalDataFile({ translations: { old: "新译文" } });
  assert.equal((await f.app.readLocalDataFile()).translations.old, "新译文");
});

test("D06 a blank primary cannot conceal a populated backup during discovery", async (t) => {
  const f = await fixture(t);
  await f.sibling();
  const blank = JSON.stringify(f.app.emptyLocalData());
  const history = JSON.stringify(sample("protected"));
  await writeFile(f.file, blank);
  await writeFile(f.backup, history);
  const request = await f.client();
  assert.equal((await request()).status, 409);
  assert.equal((await request("PATCH", { patch: { states: {} } })).status, 409);
  assert.equal(await utf8(f.file), blank);
  assert.equal(await utf8(f.backup), history);
});

for (const reason of ["bad companion", "running worker", "source changed"]) {
  test("D08 discovery preserves an unused target on " + reason, async (t) => {
    const f = await fixture(t);
    const source = await f.sibling();
    const input = join(source, dataName);
    const scan = async () => {
      const found = await f.app.findSiblingMigrationCandidates();
      if (reason === "source changed") await writeFile(input, JSON.stringify(sample("changed")));
      return found;
    };
    if (reason === "bad companion") {
      await writeFile(join(source, "anthropology-canteen-settings.json"), '{"version":3,"reminders":[]}');
    }
    if (reason === "running worker") await mkdir(join(source, ".anthropology-canteen-reminder.lock"));
    await assert.rejects(f.app.readLocalDataFile({ scan }));
    await missing(f.file);
    assert.equal(await utf8(input), JSON.stringify(sample(reason === "source changed" ? "changed" : "old")));
  });
}
