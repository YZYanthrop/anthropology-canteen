# Platform support

## 1.3.6 交互式 Windows 验收

[离线工具](../packaging/windows/reissue-acceptance/UAC-KIT.md)从候选 Windows 原包提取同一运行时、调度模块和任务脚本，用独立离线计数程序代替邮件执行。交互验收覆盖新建取消、旧位置注册、更新取消与临时任务清理。只交回精简结果，不上传含个人路径或系统身份的原始日志。

macOS 的通用 README 由构建脚本填入产品版本，保留未签名、公证及升级备份提示。候选身份由候选专用的 CANDIDATE-NOTICE.txt 和 candidate.json 表示，正式包的通用说明不得出现候选标记。

## Windows 迁移验证

正式工作流使用 pwsh，候选验收也会使用 Windows PowerShell 5.1。迁移后整份 PUT 必须保留 GET 返回的原始 savedAt 和修订号。PowerShell 7 的自动日期解析可能把末尾 .000Z 改为 Z，触发服务器的并发保护。验收脚本读取原始响应，在支持 DateKind 的宿主上使用 String 模式，5.1 默认保持 ISO 字符串。迁移前后和重启后分别核对测试记录，禁止绕过冲突检查。

## 1.3.6 候选原生验收

仅使用隔离托管环境。候选包验收包含真实系统任务及合成凭据、原包运行时的进程重启、旧版导入、备份和长名单测量。Windows 卸载测试传入任务归属、路径、时间及事务快照，核对 SID 和系统查询。Mac 保留 Keychain 与 launchd 原生检查。应用重启、整机重启、系统拒绝和人工确认分开记录。详见[候选计划](plans/v1.3.6-candidate.md)。

启动器兼容要求保留 /api/runtime-status 响应中 app 和 packageRoot 的冒号后空格。Windows VBS 和 macOS 启动脚本都按原文核对目录，其他接口仍可紧凑序列化。迁移中目录权限变化可能同时导致事务和移除锁失败，保留原始恢复状态供调用方判断。单独的锁清理错误仍须上报。

Windows 原包检查把已导入的资料及备份与空白离线提醒分到不同父目录，从同一 ZIP 再解压一次。离线程序退出后逐个比对原资料与备份摘要。空白主文件和已有非空备份并存时仍须阻止覆盖。

本轮 `7c67d75` 的 Windows x64、macOS arm64 和 x64 已分别通过上述原包自动检查。Windows 真实 UAC 取消未执行。两端 Mac 均保留 15 条已移除任务的空启用记录。详情及其他人工缺口见[逐项验收](handoffs/v1.3.6-verification.md)。

## 后台提醒的本地改动（未发布）

Windows 仅处理根路径下名称、SID、权限、可执行文件、工作目录和触发条件均已核实的任务。移除前持久化定义并再次比对，操作后重新查询。旧目录任务需先核对或显式更新，不批量删除。macOS 在当前用户域核对定义、载入与停用状态。无法确认卸载或删除钥匙串项目时报告失败。两端都保留未完成恢复的记录，不能以删除日志恢复运行。

本轮仅用隔离目录和命令替身。后续分别在 Windows x64 核验同用户旧路径、其他用户、权限拒绝、取消、原停用态、回滚与合成 DPAPI，在两种 Mac 架构核验 launchctl、登录唤醒、钥匙串拒绝及恢复。三份原包启动、持久化、空包隐私和触控辅助技术均另行申请，不沿用历史结论。

## 共享导入工具的本地改动（未发布）

Windows 和 macOS 仍从 tools/import-data.mjs 使用同一套事务。手动导入前关闭两份应用及其后台操作。工具检查两端运行状态和恢复记录，写入前重新核对旧目录的四个文件和新出现的伴随文件，使用目标写锁和事务备份。导入主资料和设置时先校验嵌套字段，损坏的来源不得替换目标文件或其备份。旧目录不会被写入。若只有备份，请先保留两份文件夹并完成恢复。平台原包启动、导入、重开与空包隐私仍需另行验收。

## v1.3.4 r1 released with limited acceptance

2026-10-08：原Release399786176已重新公开；三平台同源 `9d17e4dd7480b571febbad52a2ef5db8a85930b1`，v1.3.4标签对象 `94b12bbfd071437f431bdbf8198867dfb84c691a`。
共享186/39、Mac各73+完整8阶段smoke、Windows40/迁移32、真实UAC及清理通过；六个公开下载逐字节复核通过。
产品1.3.4/r1，格式8/2/3，未整体Verified；[最终发行交接](handoffs/v1.3.4-r1-release.md)记录全部对象、验证和限制。
一次性标签/六资产替换例外已执行完毕，其他版本仍禁止改写；main未合并或推送，修订分支保留。
Finder/Gatekeeper、登录注销/睡眠/重启、无法安全隔离ACL、另一管理员身份、签名公证和真实邮件未覆盖；Mac空override和历史失败不抹除。
以下阶段性状态及旧版结论为历史记录，以各自日期和本节为准。

## v1.3.4 r1 fresh three-platform acceptance (in progress)

2026-10-08: S2=9d17e4d now passes fresh shared checks, both Mac 73-case suites plus complete original-ZIP smoke at T4=49eb880, and Windows 40 automated gates including 32 migration tests at T5=e523256. Raw reports and cleanup were audited. Real local UAC remains pending; no publication or full Verified claim. See the [current matrix](handoffs/v1.3.4-r1-verification.md). Earlier failure descriptions below are historical.

The authorized reissue keeps product version 1.3.4 and schemas 8/2/3. All three new packages will use the same frozen source S;
old published and internal Mac results are historical only. Native Windows and both Mac architectures are required anew.
Mac reissue coverage includes the full 73-ID package/A/C/UI/B/D/Keychain gate plus native smoke; Windows has a separate
required set and native Scheduled Tasks/filesystem/DPAPI checks. Real local UAC cancellation is an additional release gate.
Every native harness preserves ownership receipts and independently checks cleanup. Fixture failures are not product passes.
The [execution handoff](handoffs/v1.3.4-r1-execution.md) now records run 37321169428 from S=946cc16: all three packages built, shared checks passed, but both unmodified Mac packages failed first scheduler installation through the default diagnostic wrapper. The 73-case source/native suite cannot waive that separate failure. Intel and Windows also have unresolved black-box request timeouts; publication is stopped and Windows downstream native/UAC checks remain pending. No published asset changed.

## v1.3.4 internal Mac candidate accepted within limited scope

A separate codex/v1.3.4-macos-basic branch repairs only the confirmed disabled-state
parsing defect. Internal candidate f1bacdc passed 46 required checks on each macOS 15.7.9 architecture using R2 plus the affected R3 retest. This is not full macOS certification or a change to published ZIPs.
The real API-to-page case uses a uniquely named loaded+disabled offline task; its
external worker deliberately makes definitionValid=false. It verifies truthful disabled
status through the unchanged candidate service and page, not current/mail integration.
See the [plan](plans/v1.3.4-macos-basic-internal.md) and [handoff](handoffs/v1.3.4-macos-basic-internal.md).


## 2026-10-03 macOS limited acceptance

Acceptance of the immutable v1.3.4 ZIPs has finished on macOS 15.7.9 arm64 and x64.
Each architecture has 58 passing, 8 failing and 1 pending checks; the package remains not fully Verified.
The published scheduler misreads launchctl enabled/disabled output: a loaded disabled job can appear
current, and updating it can unload the original job without restoring it.
See [results and evidence boundaries](handoffs/v1.3.4-macos-limited-acceptance.md) and
[unfixed defect / minimal reproduction](handoffs/v1.3.4-macos-disabled-state-defect.md).
Published-package startup/persistence, B/D, synthetic UI states and an offline calendar trigger passed.
Each retest runner retained 12 enabled overrides after its jobs/plists/processes were removed;
the first run's override cleanup claim is unreliable. Product files and release assets are unchanged.
The acceptance branch is intentionally retained unmerged; final reports are committed locally only.

## Historical original-release support matrix

v1.3.4 已发布，但未全部 Verified；用户明确接受本次验证例外。
不可变标签 v1.3.4 指向 `bb78dd9431a61617c3198b087ac556759ef85333`，三个最终包的 release.json 同源。
[公开发布页](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/v1.3.4)；[发布交接](handoffs/v1.3.4-release.md)。
最终 Windows 包及两个原生 Mac 包的结构、空白资料、隐私、服务启动、静态资源和合成状态重启持久化检查通过。
既有 691a749 的 lint/build、Node 132/132、UI 39/39 及已执行 Windows 原生结果保留，未重复整套回归。

macOS 版为实验性版本，尚未完成 v1.3.4 的 macOS 原生验收，后台提醒、资料迁移及失败恢复仍存在未验证风险。升级前请保留旧版文件夹和资料备份。

Windows 另一管理员身份、真实任务读取权限拒绝及已有任务取消场景仍未验证。
启动器人工交互与真实邮件/服务不在本次有限检查范围内，不声称完整原生验收。
格式保持 8/2/3；v1.4.0 仍为 Proposed、未批准实施。
原主目录两项修改和三项未跟踪文档保留在 codex/preserve-local-planning-v1.3.4，未覆盖或提交。

| Target | Status | Runtime | Launcher | Data location |
| --- | --- | --- | --- | --- |
| Windows x64 | v1.3.4 released; limited final-ZIP checks passed; not fully Verified | bundled `node.exe` | VBS, with CMD diagnostics | extracted folder `data/` |
| macOS Apple Silicon | v1.3.4 experimental; unsigned; limited final-ZIP checks passed | bundled `darwin-arm64` Node.js 24.14.0 | Finder command launcher and diagnostics | extracted folder `data/` |
| macOS Intel | v1.3.4 experimental; unsigned; limited final-ZIP checks passed | bundled `darwin-x64` Node.js 24.14.0 | Finder command launcher and diagnostics | extracted folder `data/` |

The v1.3.3 tag run [#36212646270](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/36212646270)
passed Windows and both native macOS package smoke tests from one commit. Public ZIPs were
re-downloaded and checked against their SHA-256 sidecars; Mac packages remain unsigned.

The local v1.3.2 Windows trial package was built on 2026-08-23. Its extracted
final-package smoke passed archive privacy, checksum, VBS launch, compiled
assets, neighboring migration, restart persistence, transactional import,
subscription and complete reminder-file preservation, DPAPI decryptability,
offline reminder worker, and automatic close. This desktop session could not
register the temporary current-user smoke task (`Access is denied`). The user
later completed the native manual check on Windows by running `start-local.cmd`
once as administrator: the task registered, step 3 turned green, and the
immediate check email arrived. The earlier ZIP remains a local trial artifact,
not a final release package.

The v1.3.2 Windows registration follow-up changes activation to register the
task before the first check. Permission failures therefore cannot send a
one-time message or leave an enabled config/marker. `PermissionDenied`,
`Access is denied`, and `0x80070005` are reduced to a path-free Chinese hint:
close all app pages, wait about 10 seconds, then right-click `start-local.cmd`
and run it once as administrator before retrying registration or migration.
The task principal remains the current user with `RunLevel Limited`; normal
launches do not need elevation. The UI is active only when step 3 is green and
shows “后台提醒已开启”, and a check with no new articles sends no mail.

The v1.3.2 pre-tag candidate and formal immutable-tag run came from frozen
commit `f89936b8e4854928142fb028de869794639fed3d`. Candidate run
[#32683536380](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32683536380)
and tag run
[#32687638516](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32687638516)
passed Windows x64 and both native macOS architectures. Only the formal tag
artifacts were published; existing local trial and candidate ZIPs were excluded.

The macOS v1.3.2 packages require macOS 13.5 or newer, matching the minimum
supported version of the bundled Node.js 24.14.0 runtime. Older macOS releases
are not supported by these portable archives.

## v1.3.0 local reminder capability

The v1.3.0 release adds an optional local reminder worker. Windows uses a
current-user Task Scheduler task and macOS uses a per-user LaunchAgent. Both
invoke the same one-shot worker once per day; the worker decides whether a
weekly or monthly digest is due. `RunAtLoad`/`StartWhenAvailable` provide a
best-effort catch-up after login or wake, but a powered-off or offline computer
cannot send on time. The web page and server still close normally after the
last browser page is closed.

SMTP authorization codes never enter browser responses, logs, process
arguments, or archives. Windows stores encrypted DPAPI ciphertext in `data/`;
macOS stores the secret in Keychain. Outlook/Hotmail/Live are supported as
recipients; v1.3.0 does not implement Outlook sender OAuth.

## v1.3.1 compatibility

The v1.3.1 release keeps the same Windows x64 and macOS arm64/x64 launchers,
bundled runtime, folder-local storage, secure credential stores, and current-user
schedulers. Main data is upgraded to version 8 and reminder state to version 2;
the shared importer accepts the previous version 7 data and version 1 reminder
state. Native package smoke obtains the per-process session token before
reading or writing protected local APIs and must still verify blank archives,
neighbor migration, persistence, reminders and automatic shutdown.

## v1.2.0 unified release

Version 1.2.0 publishes Windows x64, macOS Apple Silicon arm64, and macOS Intel
x64 from one source commit, one `package.json` version, one compiled application,
and the same local data/settings formats in the
[public v1.2.0 Release](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/v1.2.0).

The unified workflow is build-only. A normal version tag builds and
tests all three targets on native runners; manual dispatch can rerun an existing
normal tag. It may upload temporary workflow artifacts and SHA-256 files, but it
must not create or move tags, create a GitHub Release, sign, notarize, or publish
files.

v1.2.0 does not change data schema version 7 or API-key settings
schema version 2. Existing v1.1.1 data remains compatible on every target.

## v1.3.0 native release validation

The v1.3.0 workflow keeps the same build-only publication boundary. Before the
immutable tag is created, a manual `candidate_sha` run may build and test the
exact final `main` commit on all native runners. The normal tag push then
rebuilds from `refs/tags/v1.3.0`; a manual `tag` input is reserved for rerunning
an existing immutable tag. Exactly one source selector is accepted.

The final-package smoke tests exercise Windows DPAPI and current-user Task
Scheduler registration, macOS Keychain and per-user LaunchAgent registration,
and an offline reminder worker run. All temporary credentials, scheduler
entries, plist files, and reminder state are removed before each job ends.

## Shared files

The following must remain identical across platforms:

- `app/`
- `portable-server.mjs`, except for shared cross-platform options
- `reminder-worker.mjs`, `reminder-mail.mjs`, `reminder-utils.mjs`, and
  `reminder-scheduler.mjs`
- compiled `dist/`
- data and settings schemas
- provider behavior and regression tests
- version number and user-visible feature set

## Windows layer

Current Windows-only files:

- `Anthropology Canteen.vbs`
- `start-local.cmd`
- `import-data-from-old-version.cmd`
- packaged `runtime/node.exe`
- `tools/register-windows-reminder.ps1`, `tools/unregister-windows-reminder.ps1`,
  `tools/inspect-windows-reminder.ps1`, `tools/elevate-windows-reminder.ps1`,
  `tools/windows-reminder-task-common.ps1`, and `tools/dpapi-helper.ps1`

`packaging/windows/` assembles the versioned x64 ZIP from the shared build,
downloads and checksum-verifies the pinned runtime, and smoke-tests the final
archive rather than the staging directory.

The Windows import launcher calls the same
`packaging/shared/import-data.mjs` transaction used by macOS. The final-package
smoke test verifies validated data/settings import, backups, and that invalid
settings cannot partially replace existing data.

Windows launch and persistence behavior remains unchanged in v1.2.0. The share
package pins Node.js 24.14.0. Its hidden VBS launch uses `--auto-close`; the
diagnostic CMD intentionally does not.

For v1.3.0, Windows and macOS launchers append a per-launch query value to the
friendly localhost URL. Together with non-cacheable HTML responses, this keeps
a browser from displaying an older unstyled shell after a portable upgrade.
The Windows final-package smoke test requests the actual compiled CSS and
JavaScript and verifies a late neighboring-data migration after a blank first
launch.
Launchers also compare the running server's package root with their own folder.
If an older extracted copy is still using the default port, the current copy
selects a later local port instead of silently opening the older program.

The v1.3.3 source updates one deterministic reminder task in place.
It first tries as the normal desktop user and invokes only the validated task
helper through UAC after an access denial. The helper registers the task for the
original interactive user with `RunLevel Limited`, verifies the complete task
definition, and returns no path, user name, email address, or credential to the
browser. Repeating the update after moving the portable folder keeps one task
and changes its action to the current folder. Product-shaped tasks with other
identity suffixes are reported but never removed by a prefix match.

## v1.3.4 Slice A implementation and verification limits

Current combined verification: [A–D report](handoffs/v1.3.4-validation.md).
Windows native task checks (31) and real UAC cancellation with no prior task
passed. Alternate-admin identity and the report's other native gaps remain
pending; earlier Slice A evidence below is historical, not full verification.

Windows updates save the full native task XML before registration and verify
restoration after any later failure, including local marker/settings writes.
Native XML may omit the default `LeastPrivilege`; restoration accepts that
default but rejects an explicit elevated principal. Restoration refuses a task
subsequently changed by another portable folder. The application remains
unelevated; only the existing bounded helper uses UAC for the original user.
The native regression fixture is `tests/windows-reminder-rollback.native.ps1`:
it uses unique temporary tasks and a no-op worker and cleans its exact tasks.

The shared transaction also snapshots macOS plist bytes and loaded/disabled
state. Bootstrap uses `RunAtLoad=false` during update/restoration, then restores
the on-disk login behavior without an immediate worker run. Disabled or unloaded
existing jobs are intended to stay that way. Native macOS acceptance found that the
boolean-only disabled parser breaks this guarantee for loaded disabled jobs; see the defect above.
UAC cancellation and alternate-admin credentials
need separately recorded native evidence for each covered scenario; simulated tests do not
prove those user interactions. See the Slice A handoff for current results.

v1.3.4 Slice C queries Task Scheduler enabled flags and
LaunchAgent loaded/disabled state. A denied query or missing inspection helper
is unknown, never healthy based on an old marker. Only the explicit re-enable
action changes disabled state; it uses the existing recovery transaction and
does not launch the worker. Current Windows evidence and remaining native gaps
are recorded in the unified A–D report; native macOS results and the confirmed A/C defect are linked above.

For a macOS job that is both loaded and disabled, the intended temporary enable/restore
path is bypassed when the published parser misreads the native disabled value.
The two-architecture native acceptance reproduced bootstrap and recovery failure, with no
worker execution. Exact state restoration failed; this remains an unfixed product defect.

## macOS layer

The macOS packaging layer, first validated by the v1.1.1 beta, provides:

- architecture-specific packages with a Finder-double-clickable command that
  starts the bundled Node.js in the background, waits for
  `/api/runtime-status`, and opens the default browser;
- a diagnostic launcher when the background launch fails;
- an old-version data import helper that copies only the approved local data
  files and never overwrites newer data silently;
- packaging scripts that preserve executable permissions;
- Apple Silicon and Intel native smoke tests in GitHub Actions.
- a small Swift Keychain helper used by the optional reminder worker; the
  helper receives a secret through stdin rather than command-line arguments.

The Mac runtime should initially pin Node.js 24.14.0 to match Windows and ship
the same Node license/notice obligations. Auto-close parity means a 90-second
startup timeout when no browser session connects and shutdown about eight
seconds after the final SSE browser session closes. The diagnostic path may
remain foreground-running.

The Mac import helper must validate the chosen JSON, back up existing local
data, and copy settings only when they are present beside the selected data.

The recommended `.command` briefly shows Terminal; the diagnostic command stays
in Terminal intentionally. The unsigned beta intentionally has no `.app`
wrapper because App Translocation may separate a downloaded app from the
sibling runtime and compiled files it needs. Documentation explains approval
of the specific downloaded item and never recommends disabling Gatekeeper or
system-wide security.

## Artifact rules

- Every platform archive begins with one versioned root directory.
- A share archive contains no `data/`, `.env`, API key, personal path,
  `node_modules`, package-manager store, source cache, or old generated output.
- A share archive contains no SMTP credential, reminder state, scheduler plist,
  Task Scheduler registration, or email address.
- Final artifact names include the product version and target architecture.
- Windows and macOS artifacts for a normal release come from the same commit
  and tag.
- Normally, a tag run and a manual rerun use the same build definitions, and
  neither path publishes a GitHub Release automatically. A pre-tag
  `candidate_sha` run is an explicit safety gate; it builds the exact final
  commit before a normal tag exists, while the formal tag run remains the only
  source of publishable attachments. The documented
  `v1.2.0` harness-only remediation is narrower: the manual run uses the reviewed
  `main` workflow solely to launch the old tagged Windows smoke in an independent
  PowerShell process, while all application, packaging, runtime, and archive
  inputs are checked out from the immutable tag commit `aa8e3a25dcbe59cd57b83ecd94898efd343d36d0`.
- The one-time `macos-v1.1.1-beta.1` bootstrap tag is an explicit exception:
  it leaves the formal `v1.1.1` tag untouched and must also rerun the Windows
  regression suite before publishing Mac beta artifacts.
- The release process records a SHA-256 digest for every published artifact.
- v1.3.0 is published from tag commit `218d1d75f4f82eadbb991f637f562aec6cc57bb9`.
  The formal native run [#32140570991](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32140570991)
  passed all six jobs; the public Release lists the three platform ZIP sizes
  and SHA-256 values.
- v1.3.1 is published from tag commit `7695e3a2e2620aa28c78958f9547d9e06f63e6f4`.
  The formal native run [#32341349020](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32341349020)
  passed all six jobs; the public Release lists the three platform ZIP sizes
  and SHA-256 values.
- v1.3.2 is published from tag commit `f89936b8e4854928142fb028de869794639fed3d`.
  The formal native run [#32687638516](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32687638516)
  passed all six jobs. Public downloads from the
  [v1.3.2 Release](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/v1.3.2)
  matched their sidecars: Windows x64 43,294,718 bytes
  (`9F51687B1B750614FB3547A4F5C5626DAD263ED43DD6D200F980FCD4D9D08D95`),
  macOS arm64 46,512,921 bytes
  (`0BF239A5871E5CFDE15B56546362F27D5110D94AB8AA24EFEAC6E3AFF87AC960`),
  and macOS x64 47,717,149 bytes
  (`7E54A8EE4652A00F8E0A21C9A4175E645F90CC9CB36FCBA1628E3A670AE472A6`).

## Validation limits

GitHub-hosted macOS runners can verify native execution, architecture,
permissions, HTTP endpoints, persistence, shutdown, and archive contents. They
cannot fully replace a person's first-launch Finder, Gatekeeper, default-browser,
and visual-font experience. The first beta requires one real Apple Silicon user
test; an Intel user test is strongly preferred before calling Intel stable.

The formal v1.2.0 remediation run, GitHub Actions
[#31305111585](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/31305111585),
passed shared verification, Windows x64 package/smoke, native Apple Silicon
package/smoke, native Intel package/smoke, and the clean source archive. All
three public product ZIPs and their sidecars were downloaded again after
publication and matched the SHA-256 values in `CHANGELOG.md`.

The first native matrix run, GitHub Actions
[#31290870084](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/31290870084),
passed the Windows regression, Apple Silicon package/smoke job, and Intel
package/smoke job on 2026-08-09.

An Apple Silicon M2 user subsequently confirmed that the unsigned portable
beta could be launched and used normally. The packages were published under
the immutable bootstrap tag `macos-v1.1.1-beta.1` in the
[macOS v1.1.1 Beta 1 Pre-release](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/macos-v1.1.1-beta.1).
An Intel human test remains recommended and is not yet recorded.
