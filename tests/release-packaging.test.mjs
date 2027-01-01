import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("product version and provider User-Agents stay aligned", async () => {
  const metadata = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(metadata.version, "1.3.6");

  for (const file of [
    "../app/lib/scholar-search.ts",
    "../app/api/search/route.ts",
    "../app/api/feed/route.ts",
  ]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    const versions = [
      ...source.matchAll(/AnthropologyCanteen\/(\d+\.\d+\.\d+)/g),
    ].map((match) => match[1]);
    assert.ok(versions.length > 0, `${file} has no product User-Agent`);
    assert.deepEqual([...new Set(versions)], [metadata.version]);
  }
});

test("Windows packaging is reproducible, private, and smoke-tested", async () => {
  const build = await readFile(
    new URL("../packaging/windows/build-portable.ps1", import.meta.url),
    "utf8",
  );
  const smoke = await readFile(
    new URL("../packaging/windows/smoke-test.ps1", import.meta.url),
    "utf8",
  );
  const launcher = await readFile(
    new URL("../Anthropology Canteen.vbs", import.meta.url),
    "utf8",
  );
  const readme = await readFile(
    new URL("../packaging/windows/README-Windows.txt", import.meta.url),
    "utf8",
  );
  const importLauncher = await readFile(
    new URL("../import-data-from-old-version.cmd", import.meta.url),
    "utf8",
  );
  const registerReminder = await readFile(
    new URL("../tools/register-windows-reminder.ps1", import.meta.url),
    "utf8",
  );
  const inspectReminder = await readFile(
    new URL("../tools/inspect-windows-reminder.ps1", import.meta.url),
    "utf8",
  );
  const elevateReminder = await readFile(
    new URL("../tools/elevate-windows-reminder.ps1", import.meta.url),
    "utf8",
  );
  const reminderTaskCommon = await readFile(
    new URL("../tools/windows-reminder-task-common.ps1", import.meta.url),
    "utf8",
  );
  const unregisterReminder = await readFile(
    new URL("../tools/unregister-windows-reminder.ps1", import.meta.url),
    "utf8",
  );

  assert.match(build, /\$NodeVersion = "24\.14\.0"/);
  assert.match(build, /node-v\$NodeVersion-win-x64\.zip/);
  assert.match(build, /SHASUMS256\.txt/);
  assert.match(build, /Get-FileHash.+SHA256/);
  assert.match(build, /Anthropology-Canteen-Windows-x64-v\$ProductVersion/);
  assert.match(build, /Assert-BlankPortableTree/);
  assert.match(build, /Assert-ChildPath/);
  assert.match(build, /Compress-Archive/);
  assert.match(build, /runtime\\LICENSE/);
  assert.match(build, /packaging\\shared\\import-data\.mjs/);
  assert.match(build, /tools\\import-data\.mjs/);
  assert.match(build, /reminder-worker\.mjs/);
  assert.match(build, /nodemailer/);
  assert.match(build, /dpapi-helper\.ps1/);
  assert.match(readme, /@PRODUCT_VERSION@/);

  assert.match(smoke, /blank version 8 structure/);
  assert.match(smoke, /did not persist after restart/);
  assert.match(smoke, /api\/browser-session/);
  assert.match(smoke, /approximately eight seconds/);
  assert.match(smoke, /ZIP contains a prohibited/);
  assert.match(smoke, /FullName\.Replace/);
  assert.doesNotMatch(smoke, /\$Home\b/);
  assert.match(smoke, /cscript\.exe/);
  assert.match(smoke, /process\.arch/);
  assert.match(smoke, /v24\.14\.0/);
  assert.match(smoke, /The packaged data importer failed/);
  assert.match(smoke, /The imported subscription was not preserved/);
  assert.match(smoke, /The imported reminder configuration was not preserved/);
  assert.match(smoke, /The imported Windows email authorization code could not be decrypted/);
  assert.match(smoke, /dpapi-helper\.ps1/);
  assert.match(smoke, /CryptProtectData|Invoke-PackagedDpapi/);
  assert.match(smoke, /RegisterReminder|register-windows-reminder/);
  assert.match(smoke, /Get-ScheduledTask/);
  assert.match(smoke, /reminder-worker\.mjs/);
  assert.match(smoke, /baselineComplete/);
  const offline = smoke.slice(smoke.indexOf("$ImportedHashes ="), smoke.indexOf("$AutoClosePort ="));
  assert.match(offline, /Expand-Archive -LiteralPath \$ZipPath -DestinationPath \$OfflineDirectory/);
  assert.match(offline, /\$OfflineRoot = Join-Path \$OfflineDirectory \$Roots\[0\]/);
  assert.match(offline, /\$ReminderDataRoot = Join-Path \$OfflineRoot "data"/);
  assert.match(offline, /& \$OfflineNode \$OfflineWorker --force/);
  assert.match(offline, /Compare-Object \$ImportedHashes \$AfterWorkerHashes/);
  assert.doesNotMatch(offline, /\$ReminderDataRoot = Join-Path \$ExtractedRoot|& \$Node \$ReminderWorker/);
  assert.match(smoke, /\$RejectedImportExitCode = \$LASTEXITCODE/);
  assert.match(smoke, /\$RejectedImportExitCode -ne 1/);
  assert.match(smoke, /\$global:LASTEXITCODE = 0/);
  assert.match(smoke, /failed packaged import changed existing data/);
  assert.match(registerReminder, /-LogonType Interactive/);
  assert.match(registerReminder, /-RunLevel Limited/);
  assert.match(registerReminder, /ANTHROPOLOGY_CANTEEN_SCHEDULER_PERMISSION_DENIED/);
  assert.match(registerReminder, /Export-ScheduledTask/);
  assert.match(registerReminder, /SCHEDULER_UPDATE_FAILED_RESTORED/);
  assert.match(registerReminder, /SCHEDULER_ROLLBACK_FAILED/);
  assert.match(registerReminder, /SCHEDULER_SNAPSHOT_FAILED/);
  assert.match(inspectReminder, /Get-ReminderTaskInspection/);
  assert.match(elevateReminder, /Start-Process[\s\S]+-Verb RunAs[\s\S]+-WindowStyle Hidden/);
  assert.match(elevateReminder, /OriginalUserSid/);
  assert.doesNotMatch(elevateReminder, /credential|recipient|sender|ciphertext/i);
  assert.match(reminderTaskCommon, /ExpectedUserSid/);
  assert.match(reminderTaskCommon, /ambiguousTaskIds/);
  assert.match(smoke, /Repeated registration added another Windows reminder task/);
  assert.match(unregisterReminder, /-ErrorAction Stop/);
  assert.doesNotMatch(unregisterReminder, /SilentlyContinue/);
  const removal = smoke.slice(smoke.indexOf("$UnregisterJson ="), smoke.indexOf("$UnregisterExitCode ="));
  for (const arg of ["TaskName", "NodePath", "WorkerPath", "RootPath", "Time", "TransactionPath"]) {
    assert.ok(removal.includes("-" + arg + " "), "packaged removal must pass " + arg);
  }
  assert.match(smoke, /\$Snapshot\.userSid -ne/);

  assert.match(importLauncher, /runtime\\node\.exe/);
  assert.match(importLauncher, /tools\\import-data\.mjs/);
  assert.doesNotMatch(importLauncher, /Copy-Item|ConvertFrom-Json/);

  assert.match(launcher, /%PORT%/);
  assert.match(launcher, /%ANTHROPOLOGY_CANTEEN_SKIP_OPEN%/);
  assert.match(launcher, /skipOpen <> "1"/);
  assert.match(launcher, /--auto-close/);
  assert.match(launcher, /\?launch=/);
  assert.match(launcher, /packageRoot/);
  assert.match(launcher, /IsAnthropologyReady/);
  assert.match(smoke, /older browser cache/);
  assert.match(smoke, /retry neighboring-version migration/);
});

test("Windows migration smoke preserves exact timestamps through PUT and restart", async () => {
  const smoke = await readFile(new URL("../packaging/windows/smoke-test.ps1", import.meta.url), "utf8");
  const reader = smoke.slice(smoke.indexOf("function Get-SmokeSnapshot"), smoke.indexOf("function Invoke-JsonPut"));
  assert.match(reader, /Invoke-WebRequest/);
  assert.match(reader, /ConvertFrom-Json[^\n]*-DateKind String/);
  assert.match(smoke, /\$Migrated = Get-SmokeSnapshot/);
  assert.match(smoke, /\$Migrated\.savedAt -cne \$OriginalSaveTime/);
  assert.match(smoke, /Invoke-JsonPut[^\n]*-Body \$Migrated/);
  assert.match(smoke, /\$Persisted = Get-SmokeSnapshot/);
  assert.match(smoke, /\$Persisted\.subscriptions\.scholar\[0\]\.followedAt -cne \$OriginalFollowTime/);
});

test("normal tags prepare all platform and source artifacts without publishing", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/portable-release.yml", import.meta.url),
    "utf8",
  );

  assert.match(workflow, /tags:\n\s+- "v\*\.\*\.\*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /Existing immutable normal release tag/);
  assert.match(workflow, /candidate_sha/);
  assert.match(workflow, /exactly one of tag or candidate_sha/);
  assert.match(workflow, /full 40-character commit SHA/);
  assert.match(workflow, /ref: refs\/tags\/\$\{\{ github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /\^v\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/);
  assert.match(workflow, /RELEASE_TAG.*v\$\{VERSION\}/);
  assert.match(workflow, /source_sha=\$SOURCE_SHA/);
  assert.match(workflow, /ref: \$\{\{ needs\.validate-tag\.outputs\.source_sha \}\}/);
  assert.match(workflow, /Windows x64 native package and smoke test/);
  assert.match(workflow, /Join-Path \$PSHOME "pwsh\.exe"/);
  assert.match(workflow, /Windows portable smoke test failed/);
  assert.doesNotMatch(workflow, /\$global:LASTEXITCODE = 0/);
  assert.match(workflow, /runner: macos-15\n/);
  assert.match(workflow, /runner: macos-15-intel/);
  assert.match(workflow, /git archive --format=zip/);
  assert.equal(workflow.match(/uses: actions\/upload-artifact@v6/g)?.length, 3);
  assert.match(workflow, /permissions:\n\s+contents: read/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.doesNotMatch(
    workflow,
    /contents: write|git push|gh release|create-release|softprops\/action-gh-release|release-action/,
  );
});

test("portable readmes share the product version without labeling tag builds as candidates", async () => {
  for (const name of ["macos/README-macOS.txt", "windows/README-Windows.txt"]) {
    const readme = await readFile(new URL("../packaging/" + name, import.meta.url), "utf8");
    assert.match(readme, /@PRODUCT_VERSION@/);
    assert.doesNotMatch(readme, /候选版|候选包|INTERNAL VALIDATION ONLY|unpublished-candidate/i);
  }
  const notice = await readFile(new URL("../packaging/shared/CANDIDATE-NOTICE.txt", import.meta.url), "utf8");
  assert.match(notice, /INTERNAL VALIDATION ONLY/);
});
