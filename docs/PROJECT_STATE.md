# Anthropology Canteen project state

## 1.3.6 正式发行准备

[首轮预检 53090201391](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/53090201391)在 Windows 的迁移后整份保存收到 `DATA_CONFLICT`。共享校验、源码和两个 Mac 已通过。该次运行整体未通过，未建标签，所有产物均不用于发布。主分支 [CI 53090166077](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/53090166077) 通过 Node 187、UI 51 和修复回归 364 项。修正 Windows 测试的时间戳转换后，PowerShell 7.6 和 5.1 均已通过同一原包的迁移、保存和重启复验。未改产品实现。

2027-01-01，用户确认亲自在日用账户运行离线工具，并明确批准仅本版接受该结果。真实 UAC 新建和更新取消、旧任务保留及清理均有记录。独立账户隔离未覆盖。报告中的隔离勾选与实际不符，按用户更正记录。其余门槛不变，不在日用账户复测。

从候选交接 `95a6fae` 建立发行分支。已对齐版本说明、三端下载示例及校验命令。包内文案提示 macOS 版未签名或公证。版本 1.3.6，数据格式 8/2/3。按[正式计划](plans/v1.3.6-release.md)从最终 main 提交预检，通过后以新标签重建，再核验公开下载。[发行交接](handoffs/v1.3.6-release-progress.md) · [版本说明](releases/v1.3.6.md)。以下为候选和旧版的历史状态。

## 1.3.6 候选验收记录

按[候选计划](plans/v1.3.6-candidate.md)从 d72bd13 新建独立工作区。版本 1.3.6，主资料、提醒状态和设置格式 8/2/3。保留全部 23 项修复。公开 v1.3.4 r1 和 main 不变。

首轮候选 99125ee 的[三平台验收](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/52973381930)失败，三份原包均不交付。修复启动器状态标识和迁移异常保留，修正 Windows 拒绝删除测试的 PowerShell 环境变量读取后，以同一新提交重新构建三端。原失败记录单独保存。

[7c67d75 的原生运行](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/52979139837)在三个平台构建并检验同一提交，原运行因 Windows 离线测试混用资料目录未通过。[定向复验](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/53046290114)使用 4395a50 的测试工具、相同原包及独立空目录，补齐原失败项。共享检查 186 / 51 / 363，Windows 40 项必测，两种 Mac 各 73 项必测及完整 8 阶段启动检查通过。R04、R05 在三端均有原生任务、系统凭据和进程重启记录。真实 UAC 取消待补，macOS 空覆盖项及未测范围见[矩阵](handoffs/v1.3.6-verification.md)。[准备报告](handoffs/v1.3.6-readiness.md)记录交付与发行边界。保留候选分支，未合并、打标签或正式发布。

## r1 发布后本地开发

2026-12-28，[修复与重构](plans/r1-repair.md)完成本地验证，受测提交 192069f。lint、build、类型、Node 186、UI 51、修复回归 359、Edge 侧栏和两组性能测量通过。见[验收报告](handoffs/r1-repair-acceptance.md)。三平台原生与发布等待另行授权。当前进展以 [ACTIVE](work/ACTIVE.md)、[逐项矩阵](work/REPAIR.md)和[执行记录](handoffs/r1-repair.md)为准。原始审计保全于 cba4e88，基线回归为 dce67b2。保持 1.3.4 与数据版本 8/2/3，未合并、推送或发布。以下发布验证只适用于对应历史产物。

本地分支在读取、恢复和导入时核对原始字段，读取失败时保护已有资料，并将更新改为受限并发的全名单查询。详情缓存和关注写入分开，按实际查询对象说明覆盖。页面保存使用带原值的增量请求。服务端锁内合并修改并拦截过期整份替换，后台仅在查询起点未变时刷新缓存。学者身份冲突、缓存与文章归属按稳定标识复核，期刊检索独立记录各来源的成功结果。提醒按有效来源管理待发记录，发送前复核任务和设置，提交后连接中断或回执写入失败时需先核对。手工导入和运行时共用账本校验。正式发行产物保持原样。

共享应用现已分离资料读取、请求、关键词匹配与学者文章归属。首页将提醒表单及其状态、弹窗焦点、列表视图和侧栏操作交给独立组件与钩子。详见[架构说明](ARCHITECTURE.md)。

大名单档案查询已经索引，保存队列可合并不同文章的标记。便携服务在最后一页关闭后等待写操作和提醒检查结束。指标与对照口径见[性能记录](handoffs/r1-repair-performance.md)。

长摘要逐段翻译，只有完整结果才进入保存队列。窄屏保留保存状态，关注区可以折叠，键盘可以跳至正文。侧栏和 README 说明备份恢复步骤，提醒状态读取失败后可以重试。

本地常规 CI 定义加入类型、界面和[跨模块回归](../tests/repair/README.md)，包括 Edge 打开编译后的页面、保存和重启读取。该定义尚未在云端运行。README 依据 r1 清单列出三个下载包和核验命令。

## v1.3.4 r1 已公开，有限验收完成

2026-10-08：原Release399786176已重新公开；三平台同源 `9d17e4dd7480b571febbad52a2ef5db8a85930b1`，v1.3.4标签对象 `94b12bbfd071437f431bdbf8198867dfb84c691a`。
共享186/39、Mac各73+完整8阶段smoke、Windows40/迁移32、真实UAC及清理通过；六个公开下载逐字节复核通过。
产品1.3.4/r1，格式8/2/3，未整体Verified；[最终发行交接](handoffs/v1.3.4-r1-release.md)记录全部对象、验证和限制。
一次性标签/六资产替换例外已执行完毕，其他版本仍禁止改写；main未合并或推送，修订分支保留。
Finder/Gatekeeper、登录注销/睡眠/重启、无法安全隔离ACL、另一管理员身份、签名公证和真实邮件未覆盖；Mac空override和历史失败不抹除。
以下阶段性状态及旧版结论为历史记录，以各自日期和本节为准。


## v1.3.4 三平台修订发行执行中

2026-10-08：产品S2=9d17e4dd7480b571febbad52a2ef5db8a85930b1；三平台自动验收已通过，原始证据见[逐项矩阵](handoffs/v1.3.4-r1-verification.md)。限定产品修复已批准完成，Mac73+T4完整原包smoke、WindowsT5的40项/迁移32项和清理通过。真实本地UAC取消仍待用户配合，不公开、不标整体Verified。旧发行与双归档保留，main未变。下文首轮失败为历史记录。

2026-10-06：完整目标授权保留，In progress，未 Verified。产品 S=946cc16aae10e2ffda6fb8104d9576b21b317756 已推送，三平台新包已构建。
首轮 Actions37321169428 失败：共享 lint/build、Node170/UI39通过；两 Mac 原包默认命令路径首次注册失败，暂停发布。
arm64的73项集合通过，Intel72/73另有资料读取超时；Windows状态请求超时，后续原生/UAC未执行。不能以源码测试通过覆盖原包失败。
[执行报告](handoffs/v1.3.4-r1-execution.md) / [新产品缺陷与复现](handoffs/v1.3.4-r1-macos-missing-task-defect.md)。修复需另行明确批准，新产品SHA需三平台新构建和验收。
2026-10-05 14:19 UTC重新核对旧标签/Release/六资产/main未变，双份归档完整。未执行公开操作。

## v1.3.4 macOS basic-usability repair

Execution is complete on codex/v1.3.4-macos-basic, awaiting user acceptance. Product f1bacdc preserves version 1.3.4 and passes the limited basic-usability gate on both Mac architectures. Authorized branch pushes/builds/tests completed; no merge or publication occurred.
The user keeps product version 1.3.4 for internal validation; the existing public tag and assets remain immutable. Only the macOS disabled parser changes product behavior;
8/2/3, launchers, mailbox integration and the v1.4.0 boundary remain unchanged.
[Plan](plans/v1.3.4-macos-basic-internal.md) / [handoff](handoffs/v1.3.4-macos-basic-internal.md).


Last updated: 2026-10-04

## Published v1.3.4 macOS limited acceptance

2026-10-03: execution complete, awaiting user review; not Verified. Native macOS 15.7.9
arm64 and x64 each report 58 pass / 8 fail / 1 pending. The published scheduler misreads
native enabled/disabled output, affecting disabled status and loaded-disabled update recovery.
[Acceptance and remaining limits](handoffs/v1.3.4-macos-limited-acceptance.md) and
[unfixed defect handoff](handoffs/v1.3.4-macos-disabled-state-defect.md) supersede only the
historical lack of macOS evidence below, not the release warning or Windows pending items.
No product or release asset changed. The acceptance branch is intentionally retained unmerged;
final reports are local commits. Any product fix requires a separately approved task/version.

## Historical original release (2026-09-30)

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

## Stable baseline

- Current public product version: `v1.3.4`.
- Stable Git tag: `v1.3.4`; Windows x64, macOS arm64, and macOS x64 artifacts
  are built from that one immutable tag.
- Local data schema: version 8; v1.3.0 public packages used version 7.
- Local API-key and reminder settings schema: version 3; the main research data
  schema becomes version 8 in v1.3.1 while settings remain version 3.
- Version 5 and 6 data are migrated defensively: previously auto-merged author
  IDs are quarantined while subscriptions and user states are preserved.
- Current published distributions: Windows x64 plus unsigned macOS Apple
  Silicon arm64 and Intel x64 portable ZIPs in one
  [v1.3.4 Release](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/v1.3.4).
- macOS bootstrap tag: `macos-v1.1.1-beta.1` at the validated build commit
  `c2ec6d1`; its GitHub Pre-release is
  [published here](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/macos-v1.1.1-beta.1).
- The Windows package includes a bundled Node.js runtime and starts through
  `Anthropology Canteen.vbs`; `start-local.cmd` remains the diagnostic path.
- Source development requires Node.js 22.13 or newer and pnpm 11.9. The current
  Windows share package pins Node.js 24.14.0.

The `v1.1.1`, `macos-v1.1.1-beta.1`, `v1.2.0`, `v1.3.0`, `v1.3.1`,
`v1.3.2`, `v1.3.3`, and `v1.3.4` tags are immutable.

## v1.3.3 release baseline

- Slices A–E are included in one release candidate. Product metadata and
  provider User-Agent values are `1.3.3`; release date is 2026-09-26.
- Desktop sidebar scrolling, visible touch actions, plain-language update
  results, reminder-data preservation on upgrade, and recoverable Windows
  scheduler updates are documented in `CHANGELOG.md`.
- Main data remains format 8, reminder state 2, and settings 3. No account,
  cloud service, new platform, installer, or email-provider integration is added.
- The immutable tag points to `a853e712a84156b5cc5575a828d2295298b35beb`. Candidate run
  [#36212326375](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/36212326375)
  and formal tag run [#36212646270](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/36212646270)
  passed shared checks, Windows x64, both native macOS architectures and source privacy.
  All three public ZIPs were re-downloaded and matched their SHA-256 sidecars.
  macOS archives remain unsigned and unnotarized.

## v1.2.0 release baseline

- This release aligns Windows x64, macOS Apple Silicon arm64, and macOS Intel
  x64 on the same source commit and product version. It does not create separate
  platform products or branches.
- The only user-visible source change is removal of the Ruth Benedict quotation
  from the right rail. The application architecture and feature set are
  otherwise unchanged.
- Local data remains version 7 and the v1.2.0 API-key settings remain version 2.
- The unified portable workflow remains build-only. A normal version tag starts
  the build, and a manual dispatch can rerun an existing normal tag. Both paths may
  build, test, and retain candidate artifacts for all three targets, but the
  workflow does not create a tag, GitHub Release, signature, notarization, or
  public publication.
- The first `v1.2.0` tag run (`31301297604`) exposed a CI-shell false negative:
  the Windows package completed every smoke assertion and printed its pass marker,
  but an expected rejected-import probe left `$LASTEXITCODE=1` in the parent
  shell. The immutable tag was not moved. Its remediation is harness-only: a
  reviewed `main` workflow runs the tagged smoke in an independent PowerShell
  process while every application, packaging, and archive input remains locked
  to tag commit `aa8e3a25dcbe59cd57b83ecd94898efd343d36d0`.
- The remediation run
  [#31305111585](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/31305111585)
  completed successfully: tag validation, shared verification, Windows x64,
  native macOS arm64, native macOS x64, and the clean source archive all passed.
  The published ZIPs and sidecars were then downloaded from the public Release
  and rechecked against SHA-256.
- Published product SHA-256 values are Windows
  `779DA709836840745AF6829A4413D457FAA2E14EC51DC71E578107BE6F8B6BEA`,
  macOS arm64 `FA43E0E42BEEB611C74E62EF8DE52496FF9DFBF834935F0AEB297F842A01F539`,
  and macOS x64 `FC2B6C02714B3C2A9165B43848D8B542D3B6AC7413F770204D58ED2619DDD306`.
- Windows and macOS packages use the same transactional import implementation.
  It validates data/settings before changing files, refuses import while the
  local server is active, backs up replaced files, and rolls back a failed
  installation.
- Release verification covers lint, production build, all 31 deterministic
  tests, reproducible packaging, blank-data privacy inspection, native launcher
  startup, folder-local persistence, import, restart, and automatic shutdown.

## v1.3.0 release baseline

- v1.3.0 adds an opt-in local SMTP reminder worker. It runs once from the
  current-user Windows Task Scheduler or macOS LaunchAgent and exits after the
  check; no hosted service or account is required.
- Main research data remains version 7 and settings are version 3. Existing
  subscriptions, saved states, translations, caches, API keys, reminder
  baselines, and encrypted credentials migrate through the transactional
  importer without partial replacement.
- Windows DPAPI, macOS Keychain, scheduler registration, offline worker runs,
  native startup, persistence, import, automatic shutdown, and blank-archive
  privacy are part of the final-package smoke coverage.
- The three public platform ZIPs are built from the immutable `v1.3.0` tag;
  macOS artifacts remain unsigned and unnotarized.

## v1.3.1 release baseline

- Harden loopback APIs against DNS rebinding and cross-origin requests; all folder-local data and settings calls require the process session token.
- Replace whole-document browser saves with field-level patches and isolate data, settings, and reminder locks. JSON writes retain a last-known-good backup.
- Upgrade main data to version 8 and reminder state to version 2 without changing settings version 3. Version 2–7 research data and version 1 reminder state remain importable.
- Track reminder baselines by stable subscription ID or ISSN, retain late-indexed works, and do not advance failed subscription scopes.
- Treat total feed failure as an error so the UI and worker preserve prior cache and cursors.
- Permit automatic author consolidation only from ORCID, a shared provider ID, or a shared DOI. Institutional pages are saved as manual evidence links and are not fetched automatically.
- Update direct production dependencies and expand deterministic regression coverage. No account, cloud service, new provider, or hosted scheduler is added.
- The immutable tag points to `7695e3a2e2620aa28c78958f9547d9e06f63e6f4`.
  Formal run [#32341349020](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32341349020)
  passed tag validation, shared verification, Windows x64, native macOS arm64,
  native macOS x64, and the source archive. Public ZIP sizes and SHA-256 values
  are recorded in `CHANGELOG.md` and the GitHub Release.

## v1.3.2 release baseline

- The formal release date is 2026-08-24. Product metadata and every OpenAlex,
  Semantic Scholar, and Crossref product User-Agent are aligned at `1.3.2`.
- The UI-test prerequisite, Slice A, Slice B, Slice C, and the Windows
  reminder-registration correction are reviewed and merged. Version 8 research
  data, reminder state version 2, and settings version 3 remain compatible.
- The immutable tag points to
  `f89936b8e4854928142fb028de869794639fed3d`. Pre-tag candidate run
  [#32683536380](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32683536380)
  and formal tag run
  [#32687638516](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32687638516)
  passed shared verification, Windows x64, native macOS arm64, native macOS
  x64, and the source-archive job.
- Windows smoke covers Task Scheduler registration, VBS startup, persistence,
  migration, DPAPI, the reminder worker, and blank-archive privacy. The task
  remains current-user `RunLevel Limited`; only first registration or update
  migration may require one administrator-assisted `start-local.cmd` launch.
- Both macOS architectures passed native LaunchAgent, Keychain, startup,
  persistence, migration, worker, and privacy smoke. Their public archives are
  unsigned and unnotarized.
- The three platform ZIPs and sidecars are published in the
  [v1.3.2 Release](https://github.com/YZYanthrop/anthropology-canteen/releases/tag/v1.3.2).
  Post-publication downloads matched every sidecar: Windows x64
  `9F51687B1B750614FB3547A4F5C5626DAD263ED43DD6D200F980FCD4D9D08D95`,
  macOS arm64
  `0BF239A5871E5CFDE15B56546362F27D5110D94AB8AA24EFEAC6E3AFF87AC960`,
  and macOS x64
  `7E54A8EE4652A00F8E0A21C9A4175E645F90CC9CB36FCBA1628E3A670AE472A6`.

## Current product contract

- The app follows scholars first, journals second, and keyword families third.
- Keyword families highlight matches in titles, abstracts, and keywords; they
  are not an unrestricted global feed.
- Scholar search uses stable provider records and evidence-gated supplements.
  It must not merge people merely because their names match.
- Followed or opened scholar profiles and publication history are cached in the
  local data file. Historical works remain visible but unread counts start at
  the actual follow date.
- User data and optional API keys stay in the extracted program folder under
  `data/`; blank share archives contain no `data/` directory.
- The product remains local-only. Accounts, hosted databases, cloud
  synchronization, and hosted notification services remain out of scope.
  v1.3.0 adds an opt-in local SMTP reminder worker only; it uses current-user
  Windows Task Scheduler or macOS LaunchAgent and keeps delivery state in the
  extracted folder.

## Current architecture

- `app/`: shared React/Vinext interface and API routes.
- `app/lib/scholar-search.ts`: scholar discovery and profile aggregation.
- `portable-server.mjs`: shared local HTTP server, local-data/settings APIs,
  migration, static assets, browser-session tracking, and automatic shutdown.
- `tests/`: deterministic regression and portable-server tests.
- Windows-only launch helpers live at the repository root.
- `packaging/shared/import-data.mjs` is the transactional import implementation
  packaged behind both platform-specific import launchers.
- `packaging/windows/` provides reproducible Windows x64 runtime assembly,
  archive privacy checks, and a native startup/persistence/shutdown smoke test.
- `.github/workflows/ci.yml` continues to provide the ordinary source
  regression check.
- `packaging/macos/` contains the macOS packaging layer: a reliable
  Finder-double-clickable command launcher, diagnostics, native build/privacy
  checks, and native smoke tests. The unsigned
  beta intentionally has no `.app` wrapper because App Translocation can break
  access to sibling runtime files.
- The historical macOS beta workflow established native arm64 and x64 package
  validation. v1.2.0 extends that model into one build-only
  `.github/workflows/portable-release.yml` workflow for Windows x64 and both
  macOS architectures; publication remains a separate authorized operation.

GitHub Actions run
[#31290870084](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/31290870084)
completed successfully on 2026-08-09: the Windows regression and both native
Mac package/smoke jobs passed, and the two unsigned beta artifacts were
retained for 14 days. An Apple Silicon M2 user subsequently confirmed normal
launch and use. Intel has native CI coverage but no recorded human test.

See `docs/ARCHITECTURE.md` and `docs/PLATFORMS.md` for boundaries.

## Active milestone

[v1.3.3 普通中文与左栏可用性](plans/v1.3.3-language-and-sidebar-usability.md) A–D
已在本地合并；Slice D 实现同源提醒资料自动迁移、事务恢复和准确授权码状态。
[Slice E](plans/v1.3.3-windows-reminder-task-migration.md) 已在短期分支完成，只在 Windows
拒绝普通更新时提升任务小工具；同一身份重复更新保持一项，来源不明的旧任务不删除。
lint、构建、57 项离线、26 项界面、12 个 Edge 合成场景及完整 Windows v1.3.3 临时包
smoke 通过。主数据格式 8、提醒状态 2、设置 3 不变；标准用户使用另一管理员账户及 macOS
钥匙串仍需各自环境验收。目标版本为 v1.3.3，正式版本号仍待冻结；尚未合并、推送、打标签或发布。
[v1.4.0 路线图](plans/v1.4.0-roadmap.md) 保持 `Proposed`。
稳定公开版本仍是 v1.3.2；主数据格式 8、提醒状态 2、设置 3 及三平台支持均不变。

The v1.3.0 local-reminder, v1.3.1 stabilization, and v1.3.2 usability and
recoverability milestones are complete:

1. Security, persistence, provider-degradation, identity and reminder-ledger regressions are covered by deterministic tests.
2. All three v1.3.2 packages are built from one immutable tag and pass native package smoke tests.
3. Existing release tags and public artifacts remain immutable.
4. Signing and notarization remain optional and separately authorized; current macOS packages are unsigned and unnotarized.

The approved v1.3.2 usability and recoverability implementation is complete. Its
UI interaction-test prerequisite and Slice A are merged into the local `main`
baseline. Slice A provides reversible ignored-state recovery, uncapped
version-8 article snapshots, and explicit publication-date precision without
changing the schema number. Slice B adds one complete return-to-overview path,
scholar-scoped new-item actions, native card controls, and real subscription and
provider update health while preserving the last successful feed after total
failure. Slice C adds explicit saved-versus-edited reminder state, discard
confirmation, keyboard-safe dialogs and feedback semantics, a persistent
narrow-screen search row, and minimum text sizes for core metadata and controls.
All v1.3.2 implementation slices and the Windows reminder-registration follow-up
are merged and published from the frozen `f89936b8e4854928142fb028de869794639fed3d`
commit. Candidate and immutable-tag native runs passed, and the three public ZIP
downloads matched their SHA-256 sidecars.

A local Windows x64 v1.3.2 trial package has now been built without pushing,
tagging, or publishing. The package-level update smoke proves exact preservation
of subscriptions, the complete reminder settings file, the reminder delivery
ledger, and a real current-user DPAPI ciphertext that remains decryptable after
import into the new extracted folder. Its automated package probes passed except
temporary Task Scheduler registration, which this desktop session denied. The
user has since passed the administrator-assisted Windows registration trial;
the later native candidate and formal tag smoke also passed.

The Windows reminder-registration follow-up was reviewed without blockers and
merged into local `main` at `6718d6a`. It makes enablement transactional: Task
Scheduler registration precedes both `enabled=true` and the first worker run,
while a first-check failure restores the previous disabled config and ledger
and removes the new task. Windows permission errors are translated to a short
administrator-launch instruction without PowerShell stacks or personal paths.
The user confirmed on Windows that the one-time administrator launch registered
the task, turned step 3 green, and completed the immediate check email. The task
continues to use the current user and `RunLevel Limited`; schemas, DPAPI,
imports, and other v1.3.2 behavior are unchanged. Existing Windows ZIPs remain
local trial artifacts rather than final release packages.

Project continuation no longer depends on a permanent Codex conversation.
`docs/CURRENT.md` is the lightweight entry point, `docs/WORKFLOW.md` defines the
short planning/implementation/release task model, and `docs/handoffs/` records
completed implementation evidence.

The v1.3.0 release also treats the stable friendly localhost origin as an
upgrade boundary: launchers use a per-launch query, portable HTML responses are
not cacheable, and package smoke tests request the compiled CSS and JavaScript.
Neighboring-version migration is retried while the new local-data file remains
empty, including when an earlier first launch already created that blank file.

## v1.3.0 release status

- The shared 1.3.0 source, package metadata, launchers, packaging definitions,
  and tests use one product version. Lint, production build, and all 35
  deterministic tests pass locally.
- The user confirmed the corrected Windows test package works normally and has
  confirmed a real SMTP test message was received. No mailbox, provider,
  address, or credential is recorded here.
- The formal tag run rebuilds Windows x64, macOS arm64, and macOS x64 from the
  same immutable commit. Native smoke covers CSS/JavaScript, neighboring
  migration, persistence, transactional import, automatic close, DPAPI,
  Task Scheduler, Keychain, LaunchAgent, offline reminder worker, archive
  privacy, and package-root identity.
- The immutable tag points to `218d1d75f4f82eadbb991f637f562aec6cc57bb9`.
  Formal run [#32140570991](https://github.com/YZYanthrop/anthropology-canteen/actions/runs/32140570991)
  passed all six jobs. The public Release records the three ZIP sizes and
  SHA-256 values; its macOS packages remain unsigned and unnotarized.
- macOS packages remain unsigned and unnotarized; signing and notarization are
  separate, explicitly authorized work.

## Update discipline

- Update this file whenever the stable baseline, data schema, active milestone,
  supported platform, or major architectural constraint changes.
- Completed milestone details belong in `CHANGELOG.md`; repeatable release
  mechanics belong in `docs/RELEASING.md`.
