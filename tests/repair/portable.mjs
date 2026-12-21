import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const dataName = "anthropology-canteen-data.json";
const childMode = "--portable-smoke-child";

async function serve() {
  let offline = true;
  globalThis.fetch = async () => {
    offline = false;
    throw new Error("Unexpected provider request during offline startup");
  };
  const { createAnthropologyServer } = await import(pathToFileURL(join(process.cwd(), "portable-server.mjs")));
  const server = createAnthropologyServer();
  process.once("disconnect", () => {
    server.close(() => process.exit(offline ? 0 : 1));
    server.closeAllConnections();
  });
  if (!process.connected) return;
  server.listen(0, "127.0.0.1", () => process.send(server.address().port));
}

async function withServer(options, check) {
  const child = fork(new URL(import.meta.url), [childMode], {
    ...options, execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const closed = once(child, "exit");
  try {
    const [port] = await Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(20_000) }),
      closed.then(() => { throw new Error("Portable child exited before listening"); }),
    ]);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const request = (path, init) => fetch("http://127.0.0.1:" + port + path, {
      ...init, redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    const status = await request("/api/runtime-status");
    assert.equal(status.status, 200);
    const runtime = await status.json();
    assert.equal(runtime.mode, "portable");
    assert.equal(await realpath(runtime.packageRoot), options.cwd);
    assert.ok(runtime.sessionToken);
    const home = await request("/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /^text\/html/);
    assert.match(await home.text(), /学者动态/);
    await check(async (method = "GET", value, expected = 200) => {
      const response = await request("/api/local-data", {
        method, body: JSON.stringify(value),
        headers: { "content-type": "application/json", "x-anthropology-canteen-session": runtime.sessionToken },
      });
      assert.equal(response.status, expected, method + " /api/local-data");
      return response.json();
    });
  } finally {
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    try {
      if (child.connected) child.disconnect();
      const [code] = await closed;
      assert.equal(code, 0, "Portable process must shut down cleanly and remain offline");
    } finally {
      clearTimeout(timer);
    }
  }
}

// Exercise the compiled source runtime and shared importer, without a launcher or archive.
async function smoke(t) {
  const base = await realpath(tmpdir());
  const scratch = await mkdtemp(join(base, "canteen-smoke-"));
  t.after(async () => {
    assert.equal(dirname(await realpath(scratch)), base);
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  });
  const root = join(scratch, "isolated", "Portable 副本");
  const data = join(root, "data");
  const file = join(data, dataName);
  const importer = join(root, "tools", "import-data.mjs");
  await mkdir(dirname(importer), { recursive: true });
  const options = {
    cwd: await realpath(root), windowsHide: true,
    env: { HOME: scratch, USERPROFILE: scratch, TMP: scratch, TEMP: scratch, TMPDIR: scratch },
  };
  await cp(new URL("../../dist", import.meta.url), join(root, "dist"), { recursive: true });
  for (const name of ["portable-server.mjs", "reminder-utils.mjs", "reminder-scheduler.mjs", "reminder-mail.mjs", "reminder-worker.mjs"]) {
    await copyFile(new URL("../../" + name, import.meta.url), join(root, name));
  }
  await copyFile(new URL("../../packaging/shared/import-data.mjs", import.meta.url), importer);
  await writeFile(join(root, "package.json"), '{"type":"module"}');
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    assert.equal(entry.isSymbolicLink(), false);
    assert.doesNotMatch(entry.name, /^(data|\.cache|\.env(?:\..*)?|anthropology-canteen-(data|settings|reminder-.*)\.json)$|\.(pid|lock|backup)$/i);
    if (entry.isFile() && /\.(m?js|css|html|json|map)$/i.test(entry.name)) {
      const text = await readFile(join(entry.parentPath, entry.name), "utf8");
      assert.ok(!/(?:[a-z]:[\\/]+Users[\\/]+|\/Users\/|\/home\/)[^\\/\s]+[\\/]+(?:AppData|Documents|Library|Desktop)[\\/]+/i.test(text),
        "Personal path found in " + entry.name);
    }
  }

  const followedAt = "2026-01-02T00:00:00.000Z";
  const scholar = { label: "Synthetic Researcher", openAlexIds: ["A123"], subscriptionId: "openalex:A123", followedAt };
  await withServer(options, async (api) => {
    const blank = await api();
    assert.equal(blank.revision, 0);
    assert.deepEqual(blank.subscriptions, { scholar: [], journal: [], keyword: [] });
    assert.deepEqual(blank.states, {});
    await api("PUT", {
      ...blank, subscriptions: { ...blank.subscriptions, scholar: [scholar] },
      states: { paper: { saved: true, read: true, ignored: false } },
      translations: { paper: "合成译文" },
      articleArchive: { paper: { id: "paper", title: "Synthetic article", publishedAt: "2026-03-01",
        matches: [{ kind: "scholar", label: scholar.label, subscriptionId: scholar.subscriptionId }] } },
    });
  });
  await withServer(options, async (api) => {
    const saved = await api();
    assert.equal(saved.subscriptions.scholar[0].followedAt, followedAt);
    assert.equal(saved.states.paper.saved, true);
    assert.equal(saved.translations.paper, "合成译文");
    assert.equal(saved.articleArchive.paper.title, "Synthetic article");
  });

  const source = join(scratch, "legacy", "data");
  const legacy = JSON.stringify({
    version: 2, subscriptions: { scholar: ["Legacy Researcher"], journal: [], keyword: [] },
    states: { prior: { saved: true, read: true, ignored: false } }, translations: { prior: "旧版译文" },
  });
  await mkdir(source, { recursive: true });
  await writeFile(join(source, dataName), legacy);
  await promisify(execFile)(process.execPath, [importer, "--source", source, "--target-root", root],
    { ...options, timeout: 20_000 });
  await withServer(options, async (api) => {
    const imported = await api();
    assert.equal(imported.version, 8);
    assert.equal(imported.subscriptions.scholar[0].label, "Legacy Researcher");
    assert.equal(imported.states.prior.saved, true);
    assert.equal(imported.translations.prior, "旧版译文");
  });
  assert.equal(await readFile(join(source, dataName), "utf8"), legacy);

  const before = await readFile(file);
  const journal = join(data, ".migration-recovery.json");
  const prepared = '{"phase":"prepared"}';
  await writeFile(journal, prepared);
  await withServer(options, async (api) => {
    assert.match((await api("GET", undefined, 409)).message, /恢复/);
    await api("PATCH", { patch: { states: {} } }, 409);
    await api("PUT", { ...JSON.parse(before), states: {} }, 409);
  });
  assert.deepEqual(await readFile(file), before);
  assert.equal(await readFile(journal, "utf8"), prepared);
}

if (process.send && process.argv[2] === childMode) await serve();
else test("A1 offline portable startup, persistence, manual import and recovery guard", { timeout: 60000 }, smoke);
