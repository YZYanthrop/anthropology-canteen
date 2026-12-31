// Only run against a fresh extraction on a disposable GitHub-hosted worker.
// The server is restarted in new processes. Never call test, enable, run-now or SMTP.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile, readdir, stat, chmod } from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const env = process.env;
assert.equal(env.CANDIDATE_RUNNER, "github-hosted");
assert.equal(env.GITHUB_ACTIONS, "true");
assert.equal(env.GITHUB_REF, "refs/heads/codex/v1.3.6-candidate");
assert.equal(env.GITHUB_REPOSITORY, "YZYanthrop/anthropology-canteen");
const [mode, root, sha] = process.argv.slice(2);
assert.match(sha, /^[0-9a-f]{40}$/);
const load = file => import(pathToFileURL(join(root, file)));
const json = async path => JSON.parse(await readFile(path, "utf8"));
const data = join(root, "data");
const owner = join(dirname(root), "owner.json");
const configFile = join(data, "anthropology-canteen-settings.json");
assert.equal(root, resolve(root));
assert.equal(dirname(root), resolve(env.R1_SCRATCH + "-probe"));
assert.equal(process.version, "v24.14.0");
assert.deepEqual(await json(join(root, "candidate.json")), {
  version: "1.3.6", sourceCommit: sha, platform: process.platform,
  arch: process.arch, status: "unpublished-candidate", fullyVerified: false,
});

if (mode === "serve") {
  const api = await load("portable-server.mjs");
  const server = api.createAnthropologyServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.once("disconnect", () => server.close(() => process.exit(0)));
  process.send(server.address().port);
} else {
  const tasks = await load("reminder-scheduler.mjs");
  const vault = await load("reminder-utils.mjs");
  const state = async config => (await tasks.getSchedulerStatus(root, config)).status;
  const secretState = async config => (await vault.inspectReminderSecret(root, config)).status;
  const confirm = label => console.log("PASS", label);
  if (mode === "cleanup") {
    const { installationId, run, commit } = await json(owner);
    assert.match(installationId, /^[a-f0-9-]{36}$/);
    assert.equal(run, env.GITHUB_RUN_ID);
    assert.equal(commit, sha);
    const original = vault.cleanReminderConfig({ installationId });
    const config = (await json(configFile)).reminders;
    assert.equal(config.installationId, installationId);
    if (await state(config) === "current") await tasks.uninstallScheduler(root, config);
    if (await secretState(original) === "configured") await vault.deleteReminderSecret(root, original);
    assert.equal(await secretState(original), "missing");
    assert.equal(await secretState(config), "missing");
    assert.equal(await state(config), "missing");
    assert.equal(await tasks.schedulerRecoveryPending(root), false);
    confirm("independent task and credential cleanup");
  } else {
    assert.equal(mode, "probe");
    await mkdir(data);
    const installationId = randomUUID();
    const later = new Date(Date.now() + 12 * 3600000);
    const time = [later.getHours(), later.getMinutes()].map(n => String(n).padStart(2,"0")).join(":");
    const original = vault.cleanReminderConfig({ installationId, provider:"custom", port:465,
      host:"smtp.example.invalid", sender:"sender@example.invalid", recipient:"reader@example.invalid",
      schedule:{ cadence:"daily", time } });
    assert.equal(await state(original), "missing");
    assert.equal(await secretState(original), "missing");
    await writeFile(configFile, JSON.stringify({ version:3, reminders:original }), { flag:"wx" });
    await writeFile(owner, JSON.stringify({ installationId, run:env.GITHUB_RUN_ID, commit:sha }), { flag:"wx" });
    const siblings = new Map();
    const secret = randomUUID() + randomUUID();
    const start = "2026-05-01T00:00:00.000Z";
    const match = { kind:"scholar", label:"Person 1", subscriptionId:"openalex:A1" };
    const subs = { scholar:Array.from({length:300}, (_,i) => ({ label:"Person "+(i+1),
      subscriptionId:"openalex:A"+(i+1), openAlexIds:["A"+(i+1)], followedAt:start })), journal:[], keyword:[] };
    const work = { id:"W1", title:"Synthetic fieldwork", publishedAt:"2026-05-01",
      doi:"10.1000/probe", authors:[{name:"Person 1"}], matches:[match] };
    const library = { version:8, revision:1, subscriptions:subs, states:{W1:{saved:true,read:true}},
      translations:{W1:"保留译文"}, articleArchive:{W1:work}, scholarProfiles:{},
      feed:{source:"live", updatedAt:start, items:[work], coverage:[], scholars:[], warnings:[]} };
    const primary = join(data, "anthropology-canteen-data.json");
    const backup = JSON.stringify(library);
    await writeFile(primary+".backup", backup, { flag:"wx" });
    async function withServer(fn) {
      const child = fork(fileURLToPath(import.meta.url), ["serve", root, sha], { cwd:root, windowsHide:true });
      const closed = once(child, "exit");
      try {
        const [port] = await Promise.race([once(child,"message"), closed.then(() => { throw Error("server exited early"); })]);
        const base = "http://127.0.0.1:" + port;
        const { sessionToken } = await (await fetch(base+"/api/runtime-status")).json();
        assert.ok(sessionToken);
        await fn(async (path, method="GET", body) => {
          const response = await fetch(base + "/api/" + path, { method, headers:{
            "content-type":"application/json", "x-anthropology-canteen-session":sessionToken },
            body:JSON.stringify(body), signal:AbortSignal.timeout(90000) });
          const raw = await response.text();
          assert.ok(!raw.includes(secret), "secret in HTTP response");
          if (!response.ok) throw Error(path+" "+response.status+" "+JSON.parse(raw).message);
          return JSON.parse(raw);
        });
      } finally {
        if (child.connected) child.disconnect();
        assert.equal((await closed)[0], 0);
      }
    }
    const checkLibrary = saved => {
      assert.deepEqual(saved.subscriptions.scholar.map(x => [x.subscriptionId,x.followedAt]),
        subs.scholar.map(x => [x.subscriptionId,x.followedAt]));
      assert.equal(saved.articleArchive.W1.title, work.title);
      assert.equal(saved.translations.W1, "保留译文");
      assert.equal(saved.states.W1.saved, true);
    };
    await withServer(async request => {
      checkLibrary(await request("local-data"));
      assert.equal(await readFile(primary+".backup","utf8"),backup);
      checkLibrary(await json(primary));
      confirm("D06 only backup restored, archive, translation, dates and 300 subscriptions");
      assert.equal((await request("reminders/credential","POST",{secret})).credentialStatus,"configured");
      assert.ok((await vault.readReminderSecret(root,original)) === secret, "vault round trip failed");
      confirm("R05 packaged HTTP credential save and native read");
    });
    const { reconcileReminderState } = await load("reminder-worker.mjs");
    const ledger = vault.emptyReminderState();
    const feed = { source:"live",coverage:[{...match,status:"success"}],items:[] };
    const one = { ...subs, scholar:subs.scholar.slice(0,1) };
    assert.deepEqual(reconcileReminderState(ledger,one,feed,start),[]);
    feed.items = [work,{...work,id:"W2"}];
    const laterAt = "2026-05-02T00:00:00.000Z";
    const pending = reconcileReminderState(ledger,one,feed,laterAt);
    assert.equal(pending.length,1);
    ledger.items[pending[0].key].sentAt = laterAt;
    await vault.writeReminderState(root,ledger);
    assert.deepEqual(reconcileReminderState(await vault.readReminderState(root),one,feed,laterAt),[]);
    confirm("R02 duplicate DOI and persisted synthetic receipt");
    await tasks.installScheduler(root,original);
    assert.equal(await state(original),"current");
    confirm("R04 native registration and inspection with offline disabled worker config");
    const marker = join(data,"anthropology-canteen-reminder-scheduler.json");
    const oldMarker = await readFile(marker);
    await assert.rejects(tasks.withSchedulerTransaction(root,original,async controls => {
      await controls.uninstall();
      throw Error("controlled post-removal fault");
    }), /controlled post-removal fault/);
    assert.equal(await state(original),"current");
    assert.deepEqual(await readFile(marker),oldMarker);
    assert.equal(await tasks.schedulerRecoveryPending(root),false);
    confirm("R04 real uninstall, injected failure, native task and marker restored");
    await withServer(async request => {
      checkLibrary(await request("local-data"));
      const status = await request("reminders/status");
      assert.equal(status.credentialStatus,"configured");
      assert.equal(status.scheduler.status,"current");
      assert.ok((await vault.readReminderSecret(root, original)) === secret, "credential differs after restart");
      confirm("R05 persisted credential after process restart");
      // A host file-sharing denial (Windows) or denied helper execution
      // (macOS) must fail the write and roll back the preceding task removal.
      const originalSettings = await readFile(configFile);
      const rejected = async () => assert.rejects(request("reminders/credential", "DELETE"),
        /reminders\/credential 500 /);
      if (process.platform === "win32") {
        const command = "$ErrorActionPreference='Stop';$s=[IO.File]::Open($env:PROBE_FILE,'Open','Read','Read');" +
          "try{[Console]::WriteLine('locked');[void][Console]::ReadLine()}finally{$s.Dispose()}";
        const holder = spawn("powershell.exe", ["-NoProfile","-NonInteractive","-Command",command],
          { windowsHide:true, env:{...env,PROBE_FILE:vault.reminderSecretFile(root)} });
        let details = "";
        holder.stderr.on("data", chunk => { details += chunk; });
        const exit = once(holder, "close");
        try {
          const message = await Promise.race([once(holder.stdout,"data"),exit.then(() => [])]);
          assert.equal(message[0]?.toString().trim(),"locked",details || "Test file lock unavailable");
          await rejected();
        } finally {
          holder.stdin.end("\n");
          await exit;
        }
        assert.equal((await exit)[0],0,details || "Test file lock release failed");
      } else {
        const helper = join(root,"tools","anthropology-canteen-keychain");
        const permissions = (await stat(helper)).mode & 0o777;
        await chmod(helper,0o600);
        try { await rejected(); } finally { await chmod(helper,permissions); }
      }
      assert.deepEqual(await readFile(configFile),originalSettings);
      assert.equal(await state(original),"current");
      assert.ok((await vault.readReminderSecret(root,original)) === secret,"credential lost during rollback");
      assert.equal(await tasks.schedulerRecoveryPending(root),false);
      confirm("R04 R05 OS file denial during HTTP deletion restores task, settings and credential");
      const disabled = await request("reminders/disable","POST",{});
      assert.equal(disabled.scheduler.status,"missing");
      assert.equal(disabled.credentialStatus,"configured");
      confirm("R04 disable via packaged server preserves credential");
      // Keep a sibling copy with the same identity, including real encrypted
      // bytes on Windows. A restart must never backfill a retired reference.
      const old = join(dirname(root),"v1.3.4-r1","data");
      await mkdir(old,{recursive:true});
      for (const file of [primary,configFile,vault.reminderStateFile(root),
        ...(process.platform === "win32" ? [vault.reminderSecretFile(root)] : [])]) {
        const previous = join(old,basename(file));
        const bytes = await readFile(file);
        await writeFile(previous,bytes,{flag:"wx"});
        siblings.set(previous,bytes);
      }
      assert.equal((await request("reminders/credential","DELETE")).credentialStatus,"missing");
      assert.equal(await secretState(original),"missing");
      confirm("R05 delete and original reference absent");
    });
    await withServer(async request => {
      const status = await request("reminders/status");
      assert.equal(status.credentialStatus,"missing");
      assert.equal(status.config.enabled,false);
      assert.equal(status.scheduler.status,"missing");
      checkLibrary(await request("local-data"));
      assert.equal(await secretState(original),"missing");
      for (const [file,bytes] of siblings) assert.ok((await readFile(file)).equals(bytes),"sibling modified");
      assert.notEqual((await json(configFile)).reminders.credentialRef,installationId);
      for (const f of await readdir(data)) if (f.endsWith(".json") || f.endsWith(".backup")) {
        assert.ok(!(await readFile(join(data,f),"utf8")).includes(secret), "plaintext credential on disk");
      }
      assert.deepEqual(reconcileReminderState(await vault.readReminderState(root),one,feed,laterAt),[]);
      confirm("R04 R05 restart after deletion, no restored credential or duplicate pending work");
    });
  }
}
