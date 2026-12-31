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

test("D07 a late browser import cannot replace a populated revision zero target", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const blank = await (await request()).json();
  const current = JSON.stringify(sample("recovered", 0));
  await writeFile(f.file, current);
  for (const replacement of [blank, sample("older", 50), { ...blank, revision: undefined }]) {
    assert.equal((await request("PUT", replacement)).status, 409);
    assert.equal(await utf8(f.file), current);
  }
  const latest = await (await request()).json();
  const result = await request("PUT", { ...latest, translations: { recovered: "新译文" } });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).revision, 1);
});

test("D07 invalid nested PUT must not erase the good snapshot", async (t) => {
  const f = await fixture(t);
  const current = sample();
  await writeFile(f.file, JSON.stringify(current));
  const request = await f.client();
  for (const invalid of [
    { states: { one: "not a state" } },
    { states: { one: { saved: "false" } } },
    { subscriptions: { ...current.subscriptions, scholar: [null] } },
    { translations: { one: 42 } },
    { articleArchive: { one: [] } },
    { scholarProfiles: { p: false } },
  ]) {
    const result = await request("PUT", { ...current, ...invalid });
    assert.equal(result.status, 400);
    assert.equal(await utf8(f.file), JSON.stringify(current));
  }
});

test("D04 compact changes retry after lost ACK without replacing a newer independent action", async (t) => {
  const f = await fixture(t);
  await writeFile(f.file, JSON.stringify(sample()));
  const request = await f.client();
  const change = {
    delta: true, base: { revision: 7, states: {} }, patch: { states: { two: { read: true } } },
  };
  const ack = await request("PATCH", change);
  assert.equal(ack.status, 200);
  assert.deepEqual(await ack.json(), { revision: 8 });
  const latest = await f.app.patchLocalDataFile({ translations: { one: "新译文" } });
  const bytes = await utf8(f.file);
  const retry = await request("PATCH", change);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { revision: 9 });
  assert.equal(await utf8(f.file), bytes);
  assert.equal(latest.states.one.saved, true);
  assert.equal(latest.states.two.read, true);
  assert.equal(latest.translations.one, "新译文");
});

test("D04 stale unbookmark keeps archive when ignored concurrently, in either order", async (t) => {
  const f = await fixture(t);
  const original = sample(), request = await f.client();
  const base = { revision: 7, states: original.states, articleArchive: original.articleArchive };
  const unsave = { states: { one: { ...original.states.one, saved: false } }, articleArchive: {} };
  const ignore = { states: { one: { ...original.states.one, ignored: true } }, articleArchive: original.articleArchive };
  for (const patches of [[unsave, ignore], [ignore, unsave]]) {
    await writeFile(f.file, JSON.stringify(original));
    await rm(f.backup, { force: true });
    for (const patch of patches) assert.equal((await request("PATCH", { base, patch, delta: true })).status, 200);
    const current = await f.app.readLocalDataFile();
    assert.deepEqual(current.states.one, { saved: false, read: true, ignored: true });
    assert.equal(current.articleArchive.one.title, "one");
  }
});

test("D04 stale feed cannot replace a newer cache or cross a refollow", async (t) => {
  const f = await fixture(t);
  const original = sample();
  const base = { revision: 7, subscriptions: original.subscriptions, feed: null };
  const patch = { feed: { updatedAt: "2026-02-03T00:00:00Z", items: [], source: "live" } };
  const request = await f.client();
  const refollow = structuredClone(original);
  refollow.subscriptions.scholar[0].followedAt = "2026-02-02T00:00:00Z";
  for (const snapshot of [refollow, { ...original, feed: { ...patch.feed, updatedAt: "2026-02-04T00:00:00Z" } }]) {
    const bytes = JSON.stringify(snapshot);
    await writeFile(f.file, bytes);
    const res = await request("PATCH", { base, patch, delta: true });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).code, "STALE_FEED");
    assert.equal(await utf8(f.file), bytes);
    const current = await f.app.patchLocalDataFile(patch, { base: original, skipStaleFeed: true });
    assert.equal(current.revision, original.revision);
    assert.equal(await utf8(f.file), bytes);
  }
});

test("D04 malformed delta cannot bypass the base check", async (t) => {
  const f = await fixture(t);
  const current = JSON.stringify(sample());
  await writeFile(f.file, current);
  const request = await f.client();
  const patch = { states: { one: { saved: false } } };
  for (const base of [undefined, { revision: 7 }, { revision: -1, states: {} }, { revision: 7, states: [] }]) {
    assert.equal((await request("PATCH", { base, patch, delta: true })).status, 400);
    assert.equal(await utf8(f.file), current);
  }
});

test("D04 a repeated profile write without candidate follow time is idempotent", async (t) => {
  const f = await fixture(t);
  await writeFile(f.file, JSON.stringify(sample()));
  const request = await f.client();
  const scholarProfiles = { a: {
    candidate: { label: "Person", subscriptionId: "openalex:A1", openAlexIds: ["A1"] },
    works: [{ title: "Paper" }], updatedAt: savedAt,
  } };
  const change = { delta: true, base: { revision: 7, scholarProfiles: {} }, patch: { scholarProfiles } };
  assert.equal((await request("PATCH", change)).status, 200);
  const retry = await request("PATCH", change);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).revision, 8);
  const update = await request("PATCH", { delta: true, base: { revision: 8, scholarProfiles },
    patch: { scholarProfiles: { a: { ...scholarProfiles.a, works: [{ title: "Updated" }] } } } });
  assert.equal(update.status, 200);
  assert.equal((await f.app.readLocalDataFile()).scholarProfiles.a.works[0].title, "Updated");
});

test("D04 absence of a flag is not an explicit unsave", async (t) => {
  const f = await fixture(t);
  const original = sample();
  await writeFile(f.file, JSON.stringify(original));
  const request = await f.client();
  const change = { delta: true, base: { revision: 7, states: original.states }, patch: { states: { one: { read: false } } } };
  assert.equal((await request("PATCH", change)).status, 200);
  const latest = await f.app.readLocalDataFile();
  assert.deepEqual(latest.states.one, { saved: true, read: false, ignored: false });
  assert.equal(latest.articleArchive.one.title, "one");
});

test("D04 archive update changes only the requested record and conflicting changes reject atomically", async (t) => {
  const f = await fixture(t);
  const original = sample();
  await writeFile(f.file, JSON.stringify(original));
  const request = await f.client();
  const change = (title) => ({ delta: true, base: { revision: 7, articleArchive: original.articleArchive },
    patch: { articleArchive: { one: { ...original.articleArchive.one, title } } } });
  assert.equal((await request("PATCH", change("Updated"))).status, 200);
  const stale = await request("PATCH", change("Different"));
  assert.equal(stale.status, 409);
  const latest = await f.app.readLocalDataFile();
  assert.equal(latest.articleArchive.one.title, "Updated");
  assert.equal(latest.revision, 8);
});

for (const operation of ["query", "remove"]) {
  test("D07 version 2 in place supports a fresh " + operation + " without changing generated follow dates", async (t) => {
    const f = await fixture(t);
    const old = {
      version: 2,
      subscriptions: {
        scholar: ["Legacy Scholar", { label: "Later Person", openAlexIds: ["A36"] }],
        keyword: ["ethics"], journal: [{ label: "Example", issn: "0001-0001" }],
      },
      states: { one: { saved: true } },
    };
    const bytes = JSON.stringify(old);
    await writeFile(f.file, bytes);
    const request = await f.client();
    const initial = await (await request()).json();
    assert.equal(initial.revision, 0);
    assert.equal(await utf8(f.file), bytes);
    const base = { revision: 0, subscriptions: initial.subscriptions, feed: null };
    const desired = structuredClone(initial.subscriptions);
    if (operation === "remove") desired.scholar.shift();
    const patch = operation === "remove" ? { subscriptions: desired }
      : { feed: { updatedAt: savedAt, items: [], source: "live", scholars: desired.scholar } };
    const result = await request("PATCH", { base, patch, delta: true });
    assert.equal(result.status, 200);
    const latest = await (await f.reload()).readLocalDataFile();
    assert.deepEqual(JSON.parse(JSON.stringify(latest.subscriptions)), desired);
    assert.equal(latest.states.one.saved, true);
    assert.equal(latest.version, 8);
    assert.equal(latest.revision, 1);
    assert.equal(await utf8(f.backup), bytes);
  });
}

test("D04 ambiguous retry cannot resurrect a bookmark explicitly cleared by another client", async (t) => {
  const f = await fixture(t);
  const data = sample();
  data.states.one.saved = false;
  const article = data.articleArchive.one;
  data.articleArchive = {};
  await writeFile(f.file, JSON.stringify(data));
  const request = await f.client();
  const base = { revision: data.revision, states: data.states, articleArchive: {} };
  const patch = { states: { one: { ...data.states.one, saved: true } }, articleArchive: { one: article } };
  const edit = { delta: true, base, patch };
  const first = await request("PATCH", edit);
  assert.equal(first.status, 200);
  const reverse = { base: { ...patch, revision: (await first.json()).revision }, patch: {
    states: data.states, articleArchive: {},
  } };
  assert.equal((await request("PATCH", reverse)).status, 200);
  const latest = await utf8(f.file);
  assert.equal((await request("PATCH", { ...edit, uncertain: true })).status, 409);
  assert.equal(await utf8(f.file), latest);
  assert.deepEqual(JSON.parse(latest).articleArchive, {});
});

test("D04 a lost follow response cannot restore a later explicit cancellation", async (t) => {
  const f = await fixture(t);
  const data = sample();
  await writeFile(f.file, JSON.stringify(data));
  const request = await f.client();
  const base = { revision: data.revision, subscriptions: data.subscriptions };
  const patch = { subscriptions: { ...data.subscriptions, journal: [{ label: "A", issn: "1234-1234", followedAt: savedAt }] } };
  const first = await request("PATCH", { delta: true, base, patch });
  assert.equal(first.status, 200);
  assert.equal((await request("PATCH", { base: { ...patch, revision: (await first.json()).revision },
    patch: { subscriptions: data.subscriptions } })).status, 200);
  const latest = await utf8(f.file);
  assert.equal((await request("PATCH", { delta: true, base, patch, uncertain: true })).status, 409);
  assert.equal(await utf8(f.file), latest);
});

test("D04 an in-place old feed with undated scholars remains comparable across reads", async (t) => {
  const f = await fixture(t);
  const old = sample();
  old.feed = { items: [old.articleArchive.one], scholars: [{ label: "Former", openAlexIds: ["A2"] }] };
  await writeFile(f.file, JSON.stringify(old));
  const request = await f.client();
  const result = await request();
  const initial = await result.json();
  const again = await (await request()).json();
  assert.deepEqual(again.feed, initial.feed);
  const base = { ...initial, feedToken: result.headers.get("x-canteen-feed") };
  const patch = { feed: { updatedAt: savedAt, items: [], source: "live" } };
  assert.equal((await request("PATCH", { base, patch, delta: true })).status, 200);
  assert.equal((await f.app.readLocalDataFile()).feed.updatedAt, savedAt);
});

test("D07 a first import accepts an older copy's own revision without inheriting its counter", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const imported = sample("original", 87);
  const result = await request("PUT", imported);
  assert.equal(result.status, 200);
  const saved = await result.json();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.translations, imported.translations);
  assert.equal(saved.subscriptions.scholar[0].followedAt, savedAt);
  const bytes = await utf8(f.file);
  assert.equal((await request("PUT", imported)).status, 409);
  assert.equal(await utf8(f.file), bytes);
});

test("D07 same-counter older copies racing the first import cannot replace one another", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const responses = await Promise.all(["one", "two"].map((name) => request("PUT", sample(name, 1))));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const saved = await (await request()).json();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.translations, sample(responses[0].ok ? "one" : "two").translations);
});

for (const scenario of ["reader releases", "reader stays", "target changes"]) {
  test("D04 D09 atomic replacement while " + scenario, async (t) => {
    const f = await fixture(t);
    const original = JSON.stringify(sample("original"));
    const external = JSON.stringify(sample("newer", 12));
    await writeFile(f.file, original);
    const realRename = fs.rename;
    let attempts = 0;
    // Windows readers can deny replacement. Release the actual read handle
    // on the first collision. Use an injected sharing violation on other OSes.
    let reader = process.platform === "win32" ? await fs.open(f.file, "r") : null;
    t.mock.method(fs, "rename", async (from, to) => {
      if (to !== f.file) return realRename(from, to);
      attempts++;
      try {
        if (process.platform !== "win32" && (attempts === 1 || scenario === "reader stays")) {
          throw Object.assign(new Error("synthetic file busy"), { code: "EBUSY" });
        }
        return await realRename(from, to);
      } catch (error) {
        if (attempts === 1 && scenario !== "reader stays") {
          await reader?.close();
          reader = null;
          if (scenario === "target changes") await writeFile(f.file, external);
        }
        throw error;
      }
    });
    syncBuiltinESMExports();
    try {
      const update = f.app.patchLocalDataFile({ translations: { original: "updated" } });
      if (scenario === "reader releases") {
        assert.equal((await update).revision, 8);
        assert.equal(JSON.parse(await utf8(f.file)).translations.original, "updated");
        assert.equal(await utf8(f.backup), original);
        assert.equal(attempts, 2);
      } else {
        await assert.rejects(update);
        assert.equal(await utf8(f.file), scenario === "target changes" ? external : original);
        if (scenario === "target changes") assert.equal(attempts, 1);
        else assert.ok(attempts > 1 && attempts <= 8);
      }
      assert.equal((await readdir(f.data)).some(name => name.includes(".tmp-")), false);
    } finally {
      await reader?.close();
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
}

// Validate before normalizing. A successful import that silently drops an
// object or coerces "false" to true would corrupt the next saved copy.
for (const [name, damage] of [
  ["flag text", d => { d.states.old.saved = "false"; }],
  ["lost identifiers", d => { d.subscriptions.scholar[0].openAlexIds = "A123"; }],
  ["empty person", d => { d.subscriptions.scholar.push(null); }],
  ["journal", d => { d.subscriptions.journal.push({ label: "Test", issn: [] }); }],
  ["keywords", d => { d.subscriptions.keyword.push({ root: "Test", variants: {} }); }],
  ["translation", d => { d.translations.old = { text: "invalid" }; }],
  ["archive", d => { d.articleArchive.old.matches = "unreadable"; }],
  ["profiles", d => { d.scholarProfiles.A123 = { candidate: { label: "Old" }, works: {} }; }],
  ["cached work", d => { d.feed = { items: [false], updatedAt: savedAt }; }],
  ["revision", d => { d.revision = -1; }],
  ["reminder enabled", (_, s) => { s.reminders.enabled = "false"; }],
  ["schedule", (_, s) => { s.reminders.schedule = []; }],
]) {
  for (const mode of ["automatic", "manual"]) {
    test("D08 nested " + mode + " import rejects " + name + " before touching either copy", async t => {
      const f = await fixture(t);
      const source = await f.sibling();
      const incoming = sample("old");
      const options = { version: 3, reminders: { enabled: false } };
      damage(incoming, options);
      const settings = "anthropology-canteen-settings.json";
      await writeFile(join(source, dataName), JSON.stringify(incoming));
      await writeFile(join(source, settings), JSON.stringify(options));
      if (mode === "manual") {
        const previous = JSON.stringify(sample("keep"));
        const history = JSON.stringify(sample("earlier", 6));
        await writeFile(f.file, previous);
        await writeFile(f.backup, history);
        await assert.rejects(importPortableData({ source, targetRoot: f.root }));
        assert.equal(await utf8(f.file), previous);
        assert.equal(await utf8(f.backup), history);
      } else {
        await assert.rejects(f.app.readLocalDataFile());
        await assert.rejects((await f.reload()).readLocalDataFile());
        await missing(f.file);
      }
      await missing(join(f.data, settings));
      assert.equal(await utf8(join(source, dataName)), JSON.stringify(incoming));
      assert.equal(await utf8(join(source, settings)), JSON.stringify(options));
    });
  }
}

test("D06 nested malformed sole backup cannot be normalized and rotated", async t => {
  const f = await fixture(t);
  const bytes = JSON.stringify({ ...sample(), states: { one: { saved: "false" } } });
  await writeFile(f.backup, bytes);
  await assert.rejects(f.app.readLocalDataFile());
  await assert.rejects(f.app.patchLocalDataFile({ states: {} }));
  await missing(f.file);
  assert.equal(await utf8(f.backup), bytes);
});

test("D07 nested malformed legacy patch cannot silently drop existing maps", async t => {
  const f = await fixture(t);
  const bytes = JSON.stringify(sample());
  await writeFile(f.file, bytes);
  const request = await f.client();
  for (const patch of [{ translations: { one: 42 } }, { states: { one: { saved: "false" } } },
    { subscriptions: { ...sample().subscriptions, scholar: [null] } }]) {
    assert.equal((await request("PATCH", { patch })).status, 400);
    assert.equal(await utf8(f.file), bytes);
  }
});

test("native launcher markers remain visible in the runtime response", async (t) => {
  const f = await fixture(t);
  const request = await f.client();
  const response = await request("GET", undefined, "/api/runtime-status");
  assert.equal(response.status, 200);
  const body = await response.text();
  const { packageRoot } = JSON.parse(body);
  assert.ok(body.includes('"app": "anthropology-canteen"'), "Mac port discovery marker");
  assert.ok(body.includes('"packageRoot": ' + JSON.stringify(packageRoot)), "VBS and Mac package marker");
  assert.equal(packageRoot, f.root);
});

for (const outcome of ["incomplete", "committed", "success"]) {
  test("preserve transaction result when removing its lock fails: " + outcome, async (t) => {
    const { installFileTransaction, migrationRecoveryStatus } = await import("../../reminder-utils.mjs");
    const f = await fixture(t);
    const lock = join(f.data, ".migration-write.lock");
    const realRmdir = fs.rmdir;
    let denied = false;
    const release = Object.assign(new Error("lock removal denied"), { code:"EACCES" });
    const first = f.file, second = join(f.data, "other.json");
    await writeFile(first, "old");
    await writeFile(second, "old");
    t.mock.method(fs, "rmdir", async (p,...args) => {
      if (p !== lock) return realRmdir(p,...args);
      denied = true;
      throw release;
    });
    syncBuiltinESMExports();
    try {
      await assert.rejects(installFileTransaction([first,second].map(destination =>
        ({destination, bytes:Buffer.from("new")})), {
        checkpoint(event,index) {
          if (outcome === "incomplete" && ((event === "replace" && index === 1) || event === "restore")) {
            throw Object.assign(new Error("replacement or restore denied"), {code:"EACCES"});
          }
          if (outcome === "committed" && event === "cleanup") throw new Error("cleanup denied");
        },
      }), error => {
        assert.equal(denied, true);
        if (outcome === "success") return error === release;
        assert.equal(error.recovery, outcome);
        assert.equal(error.code, outcome === "incomplete" ? "EACCES" : "MIGRATION_CLEANUP_REQUIRED");
        assert.equal(error.lockReleaseError, release);
        return true;
      });
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    const status = await migrationRecoveryStatus(f.data);
    assert.equal(status.blocked, outcome === "incomplete");
    assert.equal(Boolean(status.cleanupPending), outcome === "committed");
    assert.equal(await utf8(first), "new");
    assert.equal(await utf8(second), outcome === "incomplete" ? "old" : "new");
  });
}
